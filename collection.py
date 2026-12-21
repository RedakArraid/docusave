"""Collecte consentie par dépôt HTTPS ou boîte IMAP réservée au service."""
import asyncio
import hashlib
import imaplib
import logging
import os
import re
import secrets
import ssl
from contextlib import asynccontextmanager
from email import policy
from email.parser import BytesParser
from urllib.parse import unquote

from fastapi import Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from core import (app, categories, check, clean, database, detect_format, digest, limit,
                  log, market, capacity, now, put, quota, user)

with database() as db:
    db.executescript("""
    CREATE TABLE IF NOT EXISTS collectors(
        id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL,
        label TEXT, cat TEXT, kind TEXT, secret TEXT UNIQUE, enabled INTEGER DEFAULT 1,
        count INTEGER DEFAULT 0, last_at INTEGER, status TEXT, created INTEGER);
    CREATE INDEX IF NOT EXISTS collector_owner ON collectors(uid);
    CREATE TABLE IF NOT EXISTS collected(
        collector INTEGER, hash TEXT, doc INTEGER, PRIMARY KEY(collector,hash));
    CREATE TABLE IF NOT EXISTS mail_cursor(mailbox TEXT PRIMARY KEY, last_uid INTEGER);
    CREATE TRIGGER IF NOT EXISTS drop_collectors AFTER DELETE ON users BEGIN
        DELETE FROM collectors WHERE uid=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS drop_receipts BEFORE DELETE ON collectors BEGIN
        DELETE FROM collected WHERE collector=OLD.id;
    END;
    """)


def domain():
    return os.getenv("COLLECT_DOMAIN","").lower().strip()


def mail_enabled():
    return bool(re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}",domain()) and all(
        os.getenv("COLLECT_IMAP_"+k) for k in ("HOST","USER","PASSWORD")))


def sources(db,uid):
    return [dict(row) for row in db.execute("""SELECT id,label,cat,kind,enabled,count,last_at,status,created
        FROM collectors WHERE uid=? ORDER BY id DESC""",(uid,))]


@app.get("/api/mobile")
def mobile(u=Depends(user)):
    uid=u["id"]
    with database(False) as db:
        docs=[dict(row) for row in db.execute("""SELECT id,docs.name,cat,source,size,ext,favorite,
            due,created,delivery,coalesce(acknowledged,0) ack FROM docs
            LEFT JOIN deliveries ON ref=delivery WHERE uid=? AND trash=0 ORDER BY id DESC""",(uid,))]
        used=db.execute("SELECT coalesce(sum(size),0) FROM docs WHERE uid=?",(uid,)).fetchone()[0]
        return dict(market=market,email=u["email"],code=u["code"],categories=categories,
                    docs=docs,used=used,quota=capacity(db,uid),collectors=sources(db,uid))


@app.get("/api/collectors")
def listing(u=Depends(user)):
    with database(False) as db:
        return dict(mail=mail_enabled(),sources=sources(db,u["id"]))


def issuance(kind,token):
    return {"value":f"ds-{token}@{domain()}" if kind=="email" else token}


@app.post("/api/collectors")
def create(data:dict,u=Depends(user)):
    uid=u["id"]
    cat=data.get("cat")
    kind=data.get("kind")
    label=clean(data.get("label"))
    check(data.get("consent") is True,"Accord requis avant l’activation")
    check(cat in categories and kind in ("email","api"),"Source invalide")
    check(kind!="email" or mail_enabled(),"Boîte de collecte indisponible",503)
    token=secrets.token_hex(24)
    with database() as db:
        check(len(sources(db,uid))<25,"Maximum de 25 sources")
        i=db.execute("""INSERT INTO collectors(uid,label,cat,kind,secret,created)
                       VALUES(?,?,?,?,?,?)""",(uid,label,cat,kind,digest(token),now())).lastrowid
        log(db,uid,"Collecte autorisée · "+label)
    return dict(id=i,**issuance(kind,token))


@app.post("/api/collectors/{i}/{action}")
def manage(i:int,action:str,data:dict,u=Depends(user)):
    uid=u["id"]
    with database() as db:
        row=db.execute("SELECT * FROM collectors WHERE id=? AND uid=?",(i,uid)).fetchone()
        check(row,"Source inconnue",404)
        if action=="toggle":
            enabled=data.get("enabled")
            check(type(enabled) is bool,"État invalide")
            db.execute("UPDATE collectors SET enabled=? WHERE id=?",(enabled,i))
            label="Collecte réactivée" if enabled else "Collecte suspendue"
        elif action=="rotate":
            check(row["kind"]!="email" or mail_enabled(),"Collecte e-mail indisponible",503)
            token=secrets.token_hex(24)
            db.execute("UPDATE collectors SET secret=? WHERE id=?",(digest(token),i))
            log(db,uid,"Accès de collecte renouvelé · "+row["label"])
            return issuance(row["kind"],token)
        elif action=="remove":
            db.execute("DELETE FROM collectors WHERE id=?",(i,))
            label="Collecte révoquée"
        else:
            raise HTTPException(404)
        log(db,uid,label+" · "+row["label"])
    return True


def resolve(db,kind,key):
    row=db.execute("SELECT * FROM collectors WHERE kind=? AND secret=? AND enabled=1",
                   (kind,key)).fetchone()
    check(row,"Source inaccessible",403)
    return row


def record_failure(kind,key):
    with database() as db:
        db.execute("""UPDATE collectors SET status='Échec de collecte',last_at=?
                    WHERE kind=? AND secret=? AND enabled=1""",(now(),kind,key))


def collect(kind,key,name,raw):
    with database(False) as db:
        resolve(db,kind,key)
    try:
        name=clean(re.sub(r"\.(pdf|jpg|jpeg|png)$","",name,flags=re.I))
        ext=detect_format(raw)
        fingerprint=hashlib.sha256(raw).hexdigest()
        with database() as db:
            row=resolve(db,kind,key)
            i,uid=row["id"],row["uid"]
            known=db.execute("SELECT 1 FROM collected WHERE collector=? AND hash=?",(i,fingerprint)).fetchone()
            existing=db.execute("SELECT id FROM docs WHERE uid=? AND hash=?",(uid,fingerprint)).fetchone()
            if known or existing:
                if existing:
                    db.execute("INSERT OR IGNORE INTO collected VALUES(?,?,?)",(i,fingerprint,existing[0]))
                db.execute("UPDATE collectors SET status='Doublon ignoré',last_at=? WHERE id=?",(now(),i))
            else:
                doc=put(db,uid,name,(row["cat"],row["label"],""),ext,raw)
                db.execute("INSERT INTO collected VALUES(?,?,?)",(i,fingerprint,doc))
                db.execute("UPDATE collectors SET count=count+1,last_at=?,status='Importé' WHERE id=?",(now(),i))
                log(db,uid,"Collecte automatique · "+row["label"])
        # Un déposant ne peut pas savoir si ce fichier existait déjà dans le coffre.
        return {"accepted":True}
    except HTTPException:
        record_failure(kind,key)
        raise


@app.post("/api/deposit",status_code=202)
async def deposit(req:Request):
    auth=req.headers.get("authorization","")
    check(re.fullmatch("Bearer [a-f0-9]{48}",auth),"Source inaccessible",403)
    key=digest(auth[7:])
    with database(False) as db:
        resolve(db,"api",key)
    return await run_in_threadpool(collect,"api",key,unquote(req.headers.get("x-filename","")),await req.body())


def incoming(raw):
    """Le relais doit remplacer tout Delivered-To entrant par le destinataire d’enveloppe."""
    msg=BytesParser(policy=policy.default).parsebytes(raw)
    to=msg.get_all("Delivered-To",[])
    if len(to)!=1:
        return
    match=re.fullmatch(r"ds-([a-f0-9]{48})@"+re.escape(domain()),str(to[0]).strip().lower())
    if not match:
        return
    key=digest(match[1])
    with database(False) as db:
        if not db.execute("SELECT 1 FROM collectors WHERE secret=? AND kind='email' AND enabled=1",(key,)).fetchone():
            return
    count=0
    failed=False
    for part in msg.iter_attachments():
        if part.get_content_disposition()!="attachment" or part.is_multipart():
            continue
        count+=1
        if count>10:
            failed=True
            break
        try:
            collect("email",key,part.get_filename() or "Justificatif",part.get_payload(decode=True) or b"")
        except HTTPException as exc:
            if exc.status_code>=500:
                raise
            failed=True
    if failed or not count:
        record_failure("email",key)


def poll():
    host=os.environ["COLLECT_IMAP_HOST"]
    login=os.environ["COLLECT_IMAP_USER"]
    with imaplib.IMAP4_SSL(host,int(os.getenv("COLLECT_IMAP_PORT","993")),
                           ssl_context=ssl.create_default_context(),timeout=30) as box:
        box.login(login,os.environ["COLLECT_IMAP_PASSWORD"])
        if box.select("INBOX",readonly=True)[0]!="OK":
            raise RuntimeError("Boîte indisponible")
        validity=box.response("UIDVALIDITY")[1][0]
        if not validity:
            raise RuntimeError("UIDVALIDITY absent")
        mailbox=digest(f"{host}/{login}/{validity}")
        with database(False) as db:
            row=db.execute("SELECT last_uid FROM mail_cursor WHERE mailbox=?",(mailbox,)).fetchone()
        last=row[0] if row else 0
        status,result=box.uid("search",None,"UID",f"{last+1}:*")
        if status!="OK":
            raise RuntimeError("Recherche IMAP impossible")
        ids=sorted(int(v) for v in result[0].split() if int(v)>last)
        for msg_id in ids[:50]:
            status,meta=box.uid("fetch",str(msg_id),"(RFC822.SIZE)")
            if status!="OK":
                raise RuntimeError("Lecture de la taille impossible")
            size=re.search(rb"RFC822.SIZE (\d+)",meta[0] or b"")
            if size and int(size[1])<=22*1024**2:
                status,content=box.uid("fetch",str(msg_id),"(BODY.PEEK[])")
                if status!="OK" or not isinstance(content[0],tuple):
                    raise RuntimeError("Lecture IMAP impossible")
                try:
                    incoming(content[0][1])
                except (ValueError,TypeError,RecursionError):
                    logging.warning("Message de collecte illisible")
            with database() as db:
                db.execute("REPLACE INTO mail_cursor VALUES(?,?)",(mailbox,msg_id))


async def worker():
    while True:
        try:
            await run_in_threadpool(poll)
        except Exception:
            logging.error("Collecte IMAP interrompue, nouvel essai au prochain cycle")
        await asyncio.sleep(max(60,int(os.getenv("COLLECT_INTERVAL","300"))))


@asynccontextmanager
async def lifespan(application):
    task=asyncio.create_task(worker()) if mail_enabled() else None
    try:
        yield
    finally:
        if task:
            task.cancel()
            await asyncio.gather(task,return_exceptions=True)


app.router.lifespan_context=lifespan
