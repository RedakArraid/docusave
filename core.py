"""Docusave — serveur mono-instance, stockage local ou S3."""
import json
import security
import providers
import markets
from markets import market, country, capacity
import tempfile
from starlette.background import BackgroundTask
from starlette.responses import FileResponse
from threading import BoundedSemaphore
import hashlib
import hmac
import io
import os
import re
import secrets
import sqlite3
import time
import zipfile
from contextlib import contextmanager
from datetime import date
from pathlib import Path
from urllib.parse import quote, unquote

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import FastAPI, Request, Response, HTTPException, Depends

from fastapi.concurrency import run_in_threadpool
from PIL import Image
from pypdf import PdfReader

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
root = Path(os.getenv("DOCUSAVE_DATA", "data"))
root.mkdir(mode=0o700, parents=True, exist_ok=True)
dbfile = root / "vault.sqlite"
keyfile = root / "master.key"
if not keyfile.exists() and not dbfile.exists():
    with os.fdopen(os.open(keyfile, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
        f.write(AESGCM.generate_key(256))
cipher = AESGCM(keyfile.read_bytes())
secure = os.getenv("DOCUSAVE_HTTPS") == "1"
quota = int(os.getenv("QUOTA_MB","200")) * 1024**2
limit = 15 * 1024**2
categories = ["Paie", "Contrats", "Administratif", "Personnel", "Autres"]
categories.extend(country["categories"])
mime = {"pdf":"application/pdf", "jpg":"image/jpeg", "png":"image/png"}


@contextmanager
def database(write=True):
    db = sqlite3.connect(dbfile, timeout=15)
    db.row_factory = sqlite3.Row
    try:
        if write:
            db.execute("BEGIN IMMEDIATE")
        yield db
        db.commit()
    finally:
        db.close()


with database() as db:
    db.executescript("""
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE, salt BLOB,
        pwd BLOB, code TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, uid INTEGER, expires INT);
    CREATE TABLE IF NOT EXISTS attempts(ip TEXT, t INT);
    CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INT,
        name TEXT, cat TEXT, source TEXT, due TEXT, created INT, size INT, ext TEXT,
        hash TEXT, favorite INT DEFAULT 0, trash INT DEFAULT 0, delivery TEXT,
        UNIQUE(uid,hash));
    CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, body BLOB);
    CREATE TABLE IF NOT EXISTS shares(id INTEGER PRIMARY KEY AUTOINCREMENT, doc INT,
        token TEXT UNIQUE, expires INT, remaining INT);
    CREATE TABLE IF NOT EXISTS deliveries(ref TEXT PRIMARY KEY, sender INT, recipient INT,
        name TEXT, digest TEXT, sent INT, acknowledged INT DEFAULT 0);
    CREATE TABLE IF NOT EXISTS events(uid INT, action TEXT, t INT);
    CREATE INDEX IF NOT EXISTS timeline ON events(uid,t);
    """)


    security.migrate(db)
    markets.migrate(db)

def now():
    return int(time.time())


def check(ok, msg="Accès refusé", status=400):
    if not ok:
        raise HTTPException(status, msg)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


password_slots = BoundedSemaphore(2)


def password(value, salt):
    with password_slots:
        return hashlib.scrypt(value.encode(), salt=salt, n=2**17, r=8, p=1, maxmem=256*1024**2)


def log(db, uid, action):
    db.execute("INSERT INTO events VALUES(?,?,?)", (uid, action, now()))


@app.middleware("http")
async def protect(req: Request, call_next):
    if req.method not in ("GET", "HEAD") and req.url.path!="/api/pay/notify" and req.headers.get("x-docusave") != "1":
        return Response(status_code=403)
    if req.url.path.startswith("/api/") and req.method == "POST":
        cap = limit if req.url.path in ("/api/upload","/api/deposit") or re.fullmatch(r"/api/partners/[0-9]+/deposit",req.url.path) else (65536 if req.url.path=="/api/payroll" else 8192)
        length = req.headers.get("content-length", "")
        if not length.isdigit() or int(length) > cap or "transfer-encoding" in req.headers:
            return Response(status_code=413)
    res = await call_next(req)
    res.headers.update({
        "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff",
        "Referrer-Policy":"no-referrer", "X-Frame-Options":"SAMEORIGIN",
        "Content-Security-Policy":"default-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'; img-src 'self' blob:; frame-src 'self' blob:"
    })
    if req.method=="POST" and res.status_code<300 and req.url.path.endswith(("/delete","/remove")):
        res.background=BackgroundTask(providers.purge,database)
    return res


def user(req: Request):
    with database(False) as db:
        row = db.execute("SELECT users.* FROM users JOIN sessions ON uid=id WHERE token=? AND expires>?",
                         (digest(req.cookies.get("ds","")), now())).fetchone()
        check(row, "Connexion requise", 401)
        return row


@app.post("/api/auth/{mode}")
def auth(mode: str, data: dict, req: Request, response: Response):
    email = str(data.get("email","")).lower().strip()
    pwd = str(data.get("password",""))
    is_phone="@" not in email
    if is_phone:
        email=markets.phone(email)
    check(mode in ("login","register") and len(email)<=254 and (is_phone or re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+",email)), "Adresse invalide")
    check(12<=len(pwd)<=256, "Utilisez entre 12 et 256 caractères")
    ip = req.client.host
    with database() as db:
        db.execute("DELETE FROM attempts WHERE t<?",(now()-300,))
        check(db.execute("SELECT count(*) FROM attempts WHERE ip=?",(ip,)).fetchone()[0]<15,"Réessayez dans 5 minutes",429)
        db.execute("INSERT INTO attempts VALUES(?,?)",(ip,now()))
        row = db.execute("SELECT * FROM users WHERE email=?",(email,)).fetchone()
    if mode=="register" and is_phone:
        from commercial import throttle
        throttle("sms-check/"+digest(email),5)
        markets.twilio(email,str(data.get("sms","")))
    salt = row["salt"] if row else os.urandom(16)
    derived = password(pwd,salt)
    with database() as db:
        if mode=="register":
            cur = db.execute("INSERT OR IGNORE INTO users(email,salt,pwd,code) VALUES(?,?,?,?)",
                             (email,salt,derived,secrets.token_urlsafe(18)))
            check(cur.rowcount,"Adresse déjà utilisée",409)
            uid = cur.lastrowid
        else:
            check(row and hmac.compare_digest(row["pwd"], derived) and db.execute("SELECT 1 FROM users WHERE id=? AND pwd=?",(row["id"],derived)).fetchone(),"Identifiants incorrects",403)
            uid = row["id"]
            security.factor(db,cipher,uid,data.get("otp",""))
        token = secrets.token_urlsafe(32)
        db.execute("DELETE FROM sessions WHERE expires<=? OR token=?", (now(),digest(req.cookies.get("ds",""))))
        db.execute("INSERT INTO sessions VALUES(?,?,?)",(digest(token),uid,now()+28800))
        log(db,uid,"Connexion")
    response.set_cookie("ds",token,httponly=True,secure=secure,samesite="strict",max_age=28800)
    return True


@app.post("/api/logout")
def logout(req: Request,response: Response):
    with database() as db:
        db.execute("DELETE FROM sessions WHERE token=?",(digest(req.cookies.get("ds","")),))
    response.delete_cookie("ds")
    return True


@app.post("/api/account/{action}")
def account(action: str, data: dict, response: Response, u=Depends(user)):
    check(action in ("password","remove"),"Action invalide")
    from commercial import throttle
    throttle("reauth/"+str(u["id"]))
    current = str(data.get("current",""))
    check(hmac.compare_digest(password(current,u["salt"]),u["pwd"]),"Mot de passe incorrect",403)
    if action=="password":
        new = str(data.get("new",""))
        check(12<=len(new)<=256 and new!=current,"Choisissez un nouveau mot de passe de 12 à 256 caractères")
        salt = os.urandom(16)
        derived = password(new,salt)
    else:
        check(data.get("confirm")==u["email"],"Adresse de confirmation incorrecte")
    uid=u["id"]
    with database() as db:
        check(db.execute("SELECT id FROM users WHERE id=? AND pwd=?",(uid,u["pwd"])).fetchone(),"Session obsolète",403)
        security.factor(db,cipher,uid,data.get("otp",""))
        db.execute("DELETE FROM enroll WHERE uid=?",(uid,))
        db.execute("DELETE FROM challenges WHERE uid=?",(uid,))
        db.execute("DELETE FROM sessions WHERE uid=?",(uid,))
        if action=="password":
            db.execute("UPDATE users SET salt=?,pwd=? WHERE id=?",(salt,derived,uid))
            log(db,uid,"Mot de passe modifié")
        else:
            db.execute("DELETE FROM shares WHERE doc IN (SELECT id FROM docs WHERE uid=?)",(uid,))
            db.execute("DELETE FROM files WHERE id IN (SELECT id FROM docs WHERE uid=?)",(uid,))
            db.execute("DELETE FROM docs WHERE uid=?",(uid,))
            db.execute("DELETE FROM events WHERE uid=?",(uid,))
            db.execute("UPDATE deliveries SET recipient=NULL WHERE recipient=?",(uid,))
            db.execute("UPDATE deliveries SET sender=NULL WHERE sender=?",(uid,))
            db.execute("DELETE FROM deliveries WHERE recipient IS NULL AND sender IS NULL")
            security.clear(db,uid)
            db.execute("DELETE FROM users WHERE id=?",(uid,))
    response.delete_cookie("ds")
    return True


@app.get("/api/state")
def state(u=Depends(user)):
    with database(False) as db:
        def rows(sql):
            return [dict(r) for r in db.execute(sql,(u["id"],))]
        from commercial import profile
        from launch import features
        return dict(launch=features(db,u),market=market,pro=profile(db,u),email=u["email"],code=u["code"],quota=capacity(db,u["id"]),country=country,categories=categories,
            docs=rows("""SELECT d.*,coalesce(acknowledged,0) ack, EXISTS(SELECT 1 FROM payroll WHERE payroll.ref=d.delivery) payroll FROM docs d
                       LEFT JOIN deliveries ON ref=delivery WHERE d.uid=? ORDER BY d.id DESC"""),
            shares=rows("""SELECT s.id,name,expires,remaining FROM shares s JOIN docs d ON d.id=doc
                         WHERE uid=? AND remaining>0 AND expires>unixepoch()"""),
            sent=rows("SELECT name,digest,sent,acknowledged FROM deliveries WHERE sender=? ORDER BY sent DESC"),
            events=rows("SELECT action,t FROM events WHERE uid=? ORDER BY t DESC,rowid DESC LIMIT 100"))


def clean(s):
    check(isinstance(s,str) and 0<len(s.strip())<=120 and not re.search(r'[\\/\x00-\x1f:*?"<>|]',s),"Nom invalide")
    return s.strip()


def metadata(cat,source,due):
    check(cat in categories,"Catégorie invalide")
    try:
        check(isinstance(due,str),"Date invalide")
        if due:
            date.fromisoformat(due)
    except (ValueError,TypeError):
        raise HTTPException(400,"Date invalide")
    return cat,clean(source),due


def put(db,uid,name,meta,ext,raw,delivery=None):
    check(db.execute("SELECT 1 FROM users WHERE id=?",(uid,)).fetchone(),"Compte introuvable",404)
    used = db.execute("SELECT coalesce(sum(size),0) FROM docs WHERE uid=?",(uid,)).fetchone()[0]
    check(used+len(raw)<=capacity(db,uid),"Espace insuffisant")
    cur = db.execute("""INSERT OR IGNORE INTO docs(uid,name,cat,source,due,created,size,ext,hash,delivery)
                      VALUES(?,?,?,?,?,?,?,?,?,?)""",
                     (uid,clean(name),*meta,now(),len(raw),ext,hashlib.sha256(raw).hexdigest(),delivery))
    check(cur.rowcount,"Document déjà présent (corbeille comprise)",409)
    ident = cur.lastrowid
    nonce = os.urandom(12)
    body = nonce+cipher.encrypt(nonce,raw,f"{uid}/{ident}".encode())
    bucket=os.getenv("S3_BUCKET")
    if bucket:
        path="vault/"+secrets.token_hex(24)
        version=providers.store(bucket,path,body)
        db.execute("INSERT INTO files(id,bucket,path,version) VALUES(?,?,?,?)",(ident,bucket,path,version))
    else:
        db.execute("INSERT INTO files(id,body) VALUES(?,?)",(ident,body))
    log(db,uid,("Réception de " if delivery else "Import de ")+name)
    return ident


def detect_format(raw):
    check(0<len(raw)<=limit,"Fichier vide ou trop volumineux")
    try:
        if raw.startswith(b"%PDF-"):
            reader = PdfReader(io.BytesIO(raw))
            if reader.is_encrypted or not reader.trailer["/Root"].get("/Pages"):
                raise ValueError()
            ext="pdf"
        else:
            with Image.open(io.BytesIO(raw),formats=["JPEG","PNG"]) as img:
                ext = {"PNG":"png","JPEG":"jpg"}[img.format]
                img.verify()
    except Exception:
        raise HTTPException(400,"PDF non protégé, JPEG ou PNG valide requis")
    return ext


def upload_file(raw,u,name,cat,source,due):
    ext=detect_format(raw)
    with database() as db:
        return put(db,u["id"],name,metadata(cat,source,due),ext,raw)


@app.post("/api/upload")
async def upload(req: Request,u=Depends(user)):
    try:
        info = json.loads(unquote(req.headers.get("x-document","")))
    except ValueError:
        raise HTTPException(400,"Informations manquantes")
    check(isinstance(info,dict) and all(isinstance(info.get(k),str) for k in ("name","cat","source","due")), "Informations invalides")
    return await run_in_threadpool(upload_file,await req.body(),u,info["name"],info["cat"],info["source"],info["due"])


def owned(db,uid,i):
    row=db.execute("SELECT * FROM docs WHERE id=? AND uid=?",(i,uid)).fetchone()
    check(row,"Document introuvable",404)
    return row


def read(db,d):
    row=db.execute("SELECT * FROM files WHERE id=?",(d["id"],)).fetchone()
    body=providers.fetch(row["bucket"],row["path"],row["version"]) if row["path"] else row["body"]
    return cipher.decrypt(body[:12],body[12:],f"{d['uid']}/{d['id']}".encode())


def download(db,d,preview=False):
    mode="inline" if preview else "attachment"
    name=quote(d["name"]+"."+d["ext"])
    log(db,d["uid"],("Aperçu de " if preview else "Téléchargement de ")+d["name"])
    return Response(read(db,d),media_type=mime[d["ext"]],headers={"Content-Disposition":f"{mode}; filename*=UTF-8''{name}"})


@app.get("/api/file/{i}")
def file(i:int,preview:bool=False,u=Depends(user)):
    with database() as db:
        return download(db,owned(db,u["id"],i),preview)


@app.get("/api/export")
def export(u=Depends(user)):
    fd,path=tempfile.mkstemp(suffix=".zip",dir=root)
    os.close(fd)
    try:
        with database(False) as db, zipfile.ZipFile(path,"w") as archive:
            for d in db.execute("SELECT * FROM docs WHERE uid=? AND trash=0",(u["id"],)):
                archive.writestr(f"{d['cat']}/{d['id']}-{d['name']}.{d['ext']}",read(db,d))
        with database() as db:
            log(db,u["id"],"Export ZIP")
        return FileResponse(path,media_type="application/zip",filename="docusave.zip",
                            background=BackgroundTask(os.unlink,path))
    except BaseException:
        os.unlink(path)
        raise


@app.post("/api/doc/{i}/{action}")
def change(i:int,action:str,data:dict,u=Depends(user)):
    uid=u["id"]
    with database() as db:
        d=owned(db,uid,i)
        check(bool(d["trash"])==(action in ("restore","delete")),"État incompatible")
        if action=="edit":
            meta=metadata(data.get("cat"),d["source"] if d["delivery"] else data.get("source"),data.get("due",""))
            db.execute("UPDATE docs SET name=?,cat=?,source=?,due=? WHERE id=?",(clean(data.get("name")),*meta,i))
        elif action=="favorite":
            db.execute("UPDATE docs SET favorite=1-favorite WHERE id=?",(i,))
        elif action in ("trash","restore"):
            db.execute("DELETE FROM shares WHERE doc=?",(i,))
            db.execute("UPDATE docs SET trash=? WHERE id=?",(int(action=="trash"),i))
        elif action=="delete":
            db.execute("DELETE FROM files WHERE id=?",(i,))
            db.execute("DELETE FROM docs WHERE id=?",(i,))
        elif action=="share":
            days=data.get("days")
            check(days in (1,7,30),"Durée invalide")
            token=secrets.token_urlsafe(32)
            db.execute("INSERT INTO shares(doc,token,expires,remaining) VALUES(?,?,?,1)",(i,digest(token),now()+days*86400))
            log(db,uid,"Lien créé pour "+d["name"])
            return token
        elif action=="send":
            target=db.execute("SELECT id FROM users WHERE code=?",(str(data.get("code")),)).fetchone()
            check(target and target["id"]!=uid,"Code destinataire invalide")
            ref=secrets.token_hex(16)
            db.execute("INSERT INTO deliveries(ref,sender,recipient,name,digest,sent) VALUES(?,?,?,?,?,?)",
                       (ref,uid,target["id"],d["name"],d["hash"],now()))
            put(db,target["id"],d["name"],(d["cat"],u["email"],d["due"]),d["ext"],read(db,d),ref)
        elif action=="ack":
            cur=db.execute("UPDATE deliveries SET acknowledged=? WHERE ref=? AND recipient=? AND acknowledged=0",(now(),d["delivery"],uid))
            check(cur.rowcount,"Aucune réception à confirmer")
        else:
            raise HTTPException(404)
        label=dict(edit="Modification",favorite="Favori modifié",trash="Mise à la corbeille",restore="Restauration",
                   delete="Suppression",send="Envoi",ack="Réception confirmée")[action]
        log(db,uid,label+" · "+d["name"])
    return True


@app.post("/api/revoke/{i}")
def revoke(i:int,u=Depends(user)):
    with database() as db:
        db.execute("DELETE FROM shares WHERE id=? AND doc IN (SELECT id FROM docs WHERE uid=?)",(i,u["id"]))
        log(db,u["id"],"Lien révoqué")
    return True


@app.post("/api/redeem")
def redeem(data:dict):
    with database() as db:
        d=db.execute("""SELECT d.* FROM docs d JOIN shares s ON doc=d.id WHERE token=?
                     AND remaining>0 AND expires>? AND trash=0""",(digest(str(data.get("token"))),now())).fetchone()
        check(d,"Lien expiré, révoqué ou déjà utilisé",404)
        db.execute("UPDATE shares SET remaining=0 WHERE token=?",(digest(data["token"]),))
        log(db,d["uid"],"Lien utilisé pour "+d["name"])
        return download(db,d)


@app.post("/api/rotate")
def rotate(u=Depends(user)):
    with database() as db:
        db.execute("UPDATE users SET code=? WHERE id=?",(secrets.token_urlsafe(18),u["id"]))
        log(db,u["id"],"Code de réception renouvelé")
    return True


