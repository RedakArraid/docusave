"""Fonctions du portail, accessibles uniquement via une session Docusave."""
import base64
import hashlib
import io
import json
import os
import re
import secrets
import zipfile
from pathlib import Path
from urllib.parse import urlparse

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import BackgroundTasks, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool

import providers
import security
from markets import capacity
from core import app, database, now, cipher, check, user, log, digest, password, owned, read, put, clean, root, quota

keyfile = root/"proof.key"
if not keyfile.exists():
    with os.fdopen(os.open(keyfile,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600),"wb") as stream:
        stream.write(Ed25519PrivateKey.generate().private_bytes_raw())
signer = Ed25519PrivateKey.from_private_bytes(keyfile.read_bytes())
public_key = signer.public_key().public_bytes_raw().hex()


def profile(db,u):
    uid = u["id"]
    def rows(sql):
        return [dict(row) for row in db.execute(sql,(uid,))]
    mfa = bool(rows("SELECT 1 FROM factors WHERE uid=?"))
    verified = bool(rows("SELECT 1 FROM verified WHERE uid=?"))
    identity = rows("SELECT status,live FROM checks WHERE uid=?")
    identity = identity[0] if identity else {"status":"none","live":False}
    allowed = u["email"] in {v.strip().lower() for v in os.getenv("EMPLOYERS","").split(",")}
    employer = bool(allowed and mfa and verified and identity["live"] and identity["status"]=="verified")
    return dict(retention=int(os.getenv("RETENTION_DAYS","365")),mfa=mfa,verified=verified,identity=identity,allowed=allowed,employer=employer,
                services=providers.services(),mail=security.mail_ready(),
                signatures=rows("""SELECT s.ref,s.status,s.signer,s.live,s.signed,d.name
                                FROM signatures s JOIN docs d ON d.id=s.doc WHERE s.uid=?"""),
                batches=rows("""SELECT campaign,label,receiver,name,sent,acknowledged FROM payroll
                              JOIN deliveries USING(ref) WHERE sender=? ORDER BY sent DESC"""),
                indexed=[r["id"] for r in rows("SELECT id FROM docs JOIN extracts ON id=doc WHERE uid=?")],
                archives=rows("SELECT doc,ref,expires FROM archives WHERE uid=? ORDER BY expires DESC"))


def throttle(key,maximum=10):
    with database() as db:
        db.execute("DELETE FROM attempts WHERE t<?",(now()-300,))
        n=db.execute("SELECT COUNT(*) FROM attempts WHERE ip=?",(key,)).fetchone()[0]
        check(n<maximum,"Réessayez dans cinq minutes",429)
        db.execute("INSERT INTO attempts VALUES(?,?)",(key,now()))


def reauth(u,data):
    throttle("reauth/"+str(u["id"]))
    check(secrets.compare_digest(password(str(data.get("current","")),u["salt"]),u["pwd"]),
          "Mot de passe incorrect",403)


@app.post("/api/factor/{action}")
def manage_factor(action:str,data:dict,req:Request,u=Depends(user)):
    uid=u["id"]
    reauth(u,data)
    with database() as db:
        check(db.execute("SELECT 1 FROM users WHERE id=? AND pwd=?",(uid,u["pwd"])).fetchone(),"Session obsolète",403)
        if action=="start":
            return {"key":security.start(db,cipher,uid)}
        if action=="finish":
            codes=security.finish(db,cipher,uid,str(data.get("otp","")))
            log(db,uid,"Double authentification activée")
        elif action=="disable":
            security.factor(db,cipher,uid,data.get("otp",""))
            for table in ("factors","backups","enroll"):
                db.execute(f"DELETE FROM {table} WHERE uid=?",(uid,))
            log(db,uid,"Double authentification désactivée")
            codes=[]
        else:
            raise HTTPException(404)
        db.execute("DELETE FROM sessions WHERE uid=? AND token<>?",(uid,digest(req.cookies["ds"])))
        db.execute("DELETE FROM challenges WHERE uid=?",(uid,))
        return {"codes":codes}


def mail_task(email,kind,token):
    try:
        security.send_mail(email,kind,token)
    except Exception:
        import logging
        logging.error("Échec SMTP Docusave, vérifier la configuration et la disponibilité du relais")


@app.post("/api/email/{action}")
def verify(action:str,data:dict,tasks:BackgroundTasks,u=Depends(user)):
    uid=u["id"]
    check("@" in u["email"],"Ce compte utilise le téléphone")
    throttle("email/"+str(uid),6)
    with database() as db:
        if action=="request":
            check(security.mail_ready(),"Relais SMTP non configuré",503)
            tasks.add_task(mail_task,u["email"],"verify",security.issue(db,uid,"verify"))
        elif action=="confirm":
            security.consume(db,uid,"verify",data.get("token"))
            db.execute("REPLACE INTO verified VALUES(?,?)",(uid,now()))
            log(db,uid,"Adresse e-mail vérifiée")
        else:
            raise HTTPException(404)
    return True


@app.post("/api/recovery/{action}")
def recover(action:str,data:dict,req:Request,tasks:BackgroundTasks):
    throttle("reset/"+req.client.host,8)
    email=str(data.get("email","")).strip().lower()
    check(security.mail_ready(),"Récupération par e-mail non configurée",503)
    with database() as db:
        u=db.execute("SELECT id FROM users JOIN verified ON uid=id WHERE email=?",(email,)).fetchone()
        if action=="request":
            if u:
                tasks.add_task(mail_task,email,"reset",security.issue(db,u[0],"reset"))
            return True
        check(action=="confirm" and u,"Code invalide ou expiré")
        uid=u[0]
        new=str(data.get("new",""))
        check(12<=len(new)<=256,"Mot de passe de 12 à 256 caractères requis")
        security.consume(db,uid,"reset",data.get("token"))
        security.factor(db,cipher,uid,data.get("otp",""))
        salt=os.urandom(16)
        db.execute("UPDATE users SET salt=?,pwd=? WHERE id=?",(salt,password(new,salt),uid))
        db.execute("DELETE FROM sessions WHERE uid=?",(uid,))
        db.execute("DELETE FROM enroll WHERE uid=?",(uid,))
        log(db,uid,"Mot de passe réinitialisé")
    return True


@app.post("/api/identity/{action}")
def identity(action:str,u=Depends(user)):
    uid=u["id"]
    throttle("identity/"+str(uid))
    with database(False) as db:
        check(profile(db,u)["verified"],"Vérifiez votre adresse e-mail",403)
        existing=db.execute("SELECT * FROM checks WHERE uid=?",(uid,)).fetchone()
    check(action=="start" or (action=="status" and existing),"Session inconnue")
    result=providers.identity(uid,existing["ref"] if action=="status" else None)
    with database() as db:
        db.execute("REPLACE INTO checks VALUES(?,?,?,?)",
                   (uid,result["id"],result["status"],int(result.get("livemode") is True)))
        log(db,uid,"Contrôle d’identité · "+result["status"])
    url=result.get("url")
    if url:
        check(urlparse(url).scheme=="https" and urlparse(url).hostname=="verify.stripe.com","URL Stripe invalide",502)
    return {"url":url}


def active(db,u,i):
    d=owned(db,u["id"],i)
    check(not d["trash"],"Document dans la corbeille")
    return d


@app.post("/api/sign/{i}")
def send_signature(i:int,data:dict,u=Depends(user)):
    uid=u["id"]
    throttle("sign/"+str(uid))
    name=clean(data.get("name"))
    email=str(data.get("email","")).strip()
    check(re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+",email),"Adresse invalide")
    with database(False) as db:
        info=profile(db,u)
        check(info["verified"] and info["mfa"],"E-mail vérifié et double authentification requis",403)
        d=active(db,u,i)
        check(d["ext"]=="pdf","PDF requis")
        raw=read(db,d)
    ref,live=providers.submit_signature(d["name"],raw,name,email)
    with database() as db:
        active(db,u,i)
        db.execute("INSERT INTO signatures VALUES(?,?,?,?,?,?,NULL)",(uid,i,ref,"En attente",email,int(live)))
        log(db,uid,"Demande de signature · "+d["name"])
    return True


@app.post("/api/signature/{ref}")
def sync_signature(ref:str,u=Depends(user)):
    uid=u["id"]
    with database(False) as db:
        item=db.execute("SELECT * FROM signatures WHERE ref=? AND uid=?",(ref,uid)).fetchone()
        check(item,"Demande inconnue",404)
        if item["signed"]:
            return item["signed"]
    status,raw=providers.signature_result(ref)
    with database() as db:
        d=active(db,u,item["doc"])
        signed=None
        if raw:
            existing=db.execute("SELECT id FROM docs WHERE uid=? AND hash=?",(uid,hashlib.sha256(raw).hexdigest())).fetchone()
            suffix=" · signé" if item["live"] else " · test de signature"
            signed=existing[0] if existing else put(db,uid,d["name"][:95]+suffix,
                    (d["cat"],"Dropbox Sign",""),"pdf",raw)
        db.execute("UPDATE signatures SET status=?,signed=? WHERE ref=?",(status,signed,ref))
        log(db,uid,"Signature · "+status)
    return signed


@app.post("/api/payroll")
def batch(data:dict,u=Depends(user)):
    throttle("batch/"+str(u["id"]))
    label=clean(data.get("label"))
    items=data.get("items")
    uid=u["id"]
    check(isinstance(items,list) and 1<=len(items)<=100,"De 1 à 100 bulletins par lot")
    campaign=secrets.token_hex(12)
    with database() as db:
        check(profile(db,u)["employer"],"Accès employeur requis",403)
        security.factor(db,cipher,uid,data.get("otp",""))
        plan=[]
        docs=set()
        targets=set()
        for index,row in enumerate(items,1):
            check(isinstance(row,dict) and type(row.get("doc")) is int,"Ligne invalide")
            d=active(db,u,row["doc"])
            check(d["cat"]=="Paie" and d["ext"]=="pdf" and not d["delivery"] and d["id"] not in docs,
                  f"Ligne {index} : bulletin PDF personnel unique requis")
            target=db.execute("""SELECT id,email FROM users JOIN verified ON uid=id
                              WHERE code=? AND email=?""",(str(row.get("code")),str(row.get("email")).lower())).fetchone()
            check(target and target["id"]!=uid and target["id"] not in targets,
                  f"Ligne {index} : destinataire non vérifié, incompatible ou répété")
            used,duplicate=db.execute("SELECT coalesce(sum(size),0),max(hash=?) FROM docs WHERE uid=?",
                                      (d["hash"],target["id"])).fetchone()
            check(not duplicate and used+d["size"]<=capacity(db,target["id"]),f"Ligne {index} : doublon ou espace insuffisant",409)
            docs.add(d["id"])
            targets.add(target["id"])
            plan.append((d,target))
        for d,target in plan:
            ref=secrets.token_hex(16)
            db.execute("INSERT INTO deliveries(ref,sender,recipient,name,digest,sent) VALUES(?,?,?,?,?,?)",
                       (ref,uid,target["id"],d["name"],d["hash"],now()))
            db.execute("INSERT INTO payroll VALUES(?,?,?,?)",(ref,campaign,label,target["email"]))
            put(db,target["id"],d["name"],("Paie",u["email"],""),"pdf",read(db,d),ref)
        log(db,uid,f"Lot {label} · {len(plan)} bulletins")
    return {"campaign":campaign,"count":len(plan)}


@app.post("/api/ocr/{i}")
def ocr(i:int,u=Depends(user)):
    uid=u["id"]
    with database(False) as db:
        d=active(db,u,i)
        existing=db.execute("SELECT body FROM extracts WHERE doc=?",(i,)).fetchone()
        context=f"ocr/{uid}/{i}"
        if existing:
            return security.unseal(cipher,existing[0],context).decode()
        raw=read(db,d)
    text=providers.recognize(raw,d["ext"])
    with database() as db:
        active(db,u,i)
        db.execute("REPLACE INTO extracts VALUES(?,?)",(i,security.seal(cipher,text.encode(),context)))
        log(db,uid,"Texte reconnu · "+d["name"])
    return text


@app.post("/api/search")
def search(data:dict,u=Depends(user)):
    query=str(data.get("query","")).strip().casefold()
    check(len(query)>=2,"Deux caractères minimum")
    with database(False) as db:
        rows=db.execute("SELECT doc,body FROM extracts JOIN docs ON id=doc WHERE uid=? AND trash=0",(u["id"],))
        return [i for i,body in rows if query in security.unseal(cipher,body,f"ocr/{u['id']}/{i}").decode().casefold()]

def canonical(data):
    return json.dumps(data,sort_keys=True,separators=(",",":")).encode()


def attest(payload):
    return {"payload":payload,"public_key":public_key,
            "signature":base64.b64encode(signer.sign(canonical(payload))).decode()}


def package(manifest,raw):
    out=io.BytesIO()
    with zipfile.ZipFile(out,"w") as archive:
        archive.writestr("manifest.json",canonical(manifest))
        archive.writestr("document."+manifest["payload"]["format"],raw)
    return out.getvalue()


@app.post("/api/archive/{i}")
def archive(i:int,data:dict,u=Depends(user)):
    bucket=os.getenv("ARCHIVE_BUCKET")
    check(bucket,"Compartiment Object Lock non configuré",503)
    days=int(os.getenv("RETENTION_DAYS","365"))
    check(1<=days<=3650 and data.get("days")==days,"Durée de conservation à confirmer")
    uid=u["id"]
    throttle("archive/"+str(uid))
    with database() as db:
        info=profile(db,u)
        check(info["mfa"] and info["verified"],"Double authentification et e-mail vérifié requis",403)
        security.factor(db,cipher,uid,data.get("otp",""))
        d=active(db,u,i)
        check(not db.execute("SELECT 1 FROM archives WHERE doc=? AND expires>unixepoch()",(i,)).fetchone(),
              "Archive déjà protégée",409)
        ref=secrets.token_hex(20)
        expires=now()+days*86400
        manifest=attest(dict(ref=ref,doc=i,format=d["ext"],sha256=d["hash"],size=d["size"],
                             created=now(),expires=expires))
        body=security.seal(cipher,package(manifest,read(db,d)),"archive/"+ref)
        version=providers.store(bucket,"archives/"+ref,body,expires)
        db.execute("INSERT INTO archives VALUES(?,?,?,?,?,?,?)",
                   (uid,i,ref,canonical(manifest).decode(),bucket,version,expires))
        log(db,uid,"Archivage avec rétention · "+ref)
    return ref


@app.get("/api/archive/{ref}")
def retrieve(ref:str,u=Depends(user)):
    with database(False) as db:
        entry=db.execute("SELECT * FROM archives WHERE ref=? AND uid=?",(ref,u["id"])).fetchone()
        check(entry,"Archive inconnue",404)
    body=providers.fetch(entry["bucket"],"archives/"+ref,entry["version"])
    raw=security.unseal(cipher,body,"archive/"+ref)
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        manifest=json.loads(z.read("manifest.json"))
        meta=manifest["payload"]
        signer.public_key().verify(base64.b64decode(manifest["signature"]),canonical(meta))
        check(meta["ref"]==ref and manifest==json.loads(entry["manifest"]) and
              hashlib.sha256(z.read("document."+meta["format"])).hexdigest()==meta["sha256"],
              "Archive non conforme",409)
    with database() as db:
        log(db,u["id"],"Archive contrôlée et exportée · "+ref)
    return Response(raw,media_type="application/zip",headers={"Content-Disposition":f"attachment; filename=archive-{ref}.zip"})


@app.get("/api/audit")
def audit(u=Depends(user)):
    with database(False) as db:
        info=profile(db,u)
        uid=u["id"]
        payload=dict(generated=now(),account=u["email"],mfa=info["mfa"],verified=info["verified"],
                     identity=info["identity"],archives=info["archives"],services=info["services"],
                     controls={"cookie_secure":os.getenv("DOCUSAVE_HTTPS")=="1","smtp":info["mail"]},
                     documents=[dict(r) for r in db.execute("SELECT id,hash,size,created,trash FROM docs WHERE uid=?",(uid,))],
                     events=[dict(r) for r in db.execute("SELECT action,t FROM events WHERE uid=? ORDER BY rowid",(uid,))])
    return Response(canonical(attest(payload)),media_type="application/json",
                    headers={"Content-Disposition":"attachment; filename=audit-docusave.json"})
