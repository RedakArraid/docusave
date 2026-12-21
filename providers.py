"""Accès aux prestataires. Aucun secret ni document dans les journaux applicatifs."""

import io
import os
import re
import shutil
import subprocess
import threading
from datetime import datetime, timezone

import httpx
from fastapi import HTTPException
from PIL import Image

ocr_slots = threading.BoundedSemaphore(2)


def services():
    return dict(ocr=bool(shutil.which("pdftoppm") and shutil.which("tesseract")),
                stripe=bool(os.getenv("STRIPE_SECRET_KEY") and os.getenv("PUBLIC_URL")),
                sign=bool(os.getenv("DROPBOX_SIGN_KEY")), live=os.getenv("SIGN_LIVE")=="1",
                cloud=bool(os.getenv("S3_BUCKET")), lock=bool(os.getenv("ARCHIVE_BUCKET")))


def s3():
    import boto3
    from botocore.config import Config
    return boto3.client("s3",config=Config(connect_timeout=4,read_timeout=25,retries={"max_attempts":2}))


def store(bucket,path,body,until=None):
    args = dict(Bucket=bucket,Key=path,Body=body,ChecksumAlgorithm="SHA256")
    if until:
        args.update(ObjectLockMode="COMPLIANCE",
                    ObjectLockRetainUntilDate=datetime.fromtimestamp(until,timezone.utc))
    try:
        version = s3().put_object(**args).get("VersionId")
        if until and (not version or version=="null"):
            raise ValueError()
        return version
    except Exception as exc:
        raise HTTPException(503,"Échec de l’écriture S3. Vérifiez le compartiment et les autorisations.") from exc


def address(bucket,path,version):
    return dict(Bucket=bucket,Key=path,**({"VersionId":version} if version else {}))


def fetch(bucket,path,version):
    try:
        return s3().get_object(**address(bucket,path,version))["Body"].read()
    except Exception as exc:
        raise HTTPException(503,"Objet S3 inaccessible") from exc


def purge(database):
    with database(False) as db:
        tasks = db.execute("SELECT rowid,* FROM garbage LIMIT 100").fetchall()
    for task in tasks:
        try:
            s3().delete_object(**address(task["bucket"],task["path"],task["version"]))
        except Exception:
            continue
        with database() as db:
            db.execute("DELETE FROM garbage WHERE rowid=?",(task["rowid"],))


def request(method,url,**kwargs):
    try:
        r = httpx.request(method,url,timeout=35,follow_redirects=False,**kwargs)
        r.raise_for_status()
        return r
    except httpx.HTTPError as exc:
        raise HTTPException(502,"Service externe indisponible ou demande refusée") from exc


def identity(uid,ref=None):
    if not services()["stripe"]:
        raise HTTPException(503,"Stripe Identity non configuré")
    url="https://api.stripe.com/v1/identity/verification_sessions"
    auth=(os.environ["STRIPE_SECRET_KEY"],"")
    if ref:
        result=request("GET",url+"/"+ref,auth=auth).json()
    else:
        origin=os.environ["PUBLIC_URL"].rstrip("/")
        if not origin.startswith("https://"):
            raise HTTPException(503,"Adresse HTTPS publique requise")
        result=request("POST",url,auth=auth,data={"type":"document","metadata[account]":str(uid),
                      "return_url":origin+"/?identity=return"}).json()
    if (result.get("metadata",{}).get("account")!=str(uid)
            or (ref and result.get("id")!=ref)
            or not re.fullmatch(r"vs_[a-zA-Z0-9_]+",result.get("id",""))):
        raise HTTPException(502,"Session non reconnue")
    return result


sign_url="https://api.hellosign.com/v3/signature_request"


def sign(method,path,**kwargs):
    if not services()["sign"]:
        raise HTTPException(503,"Dropbox Sign non configuré")
    return request(method,sign_url+path,auth=(os.environ["DROPBOX_SIGN_KEY"],""),**kwargs)


def submit_signature(title,raw,name,email):
    fields={"title":title,"signers[0][email_address]":email,"signers[0][name]":name,
            "test_mode":"0" if services()["live"] else "1"}
    result=sign("POST","/send",data=fields,files={"files[0]":("document.pdf",raw,"application/pdf")})
    data=result.json()["signature_request"]
    return data["signature_request_id"],not bool(data.get("test_mode",True))


def signature_result(ref):
    data=sign("GET","/"+ref).json()["signature_request"]
    if data["signature_request_id"]!=ref:
        raise HTTPException(502,"Demande inconnue")
    if data.get("is_declined") or data.get("has_error"):
        return "Refus ou erreur",None
    if not data.get("is_complete"):
        return "En attente",None
    raw=sign("GET","/files/"+ref,params={"file_type":"pdf"}).content
    if not raw.startswith(b"%PDF-") or len(raw)>15*1024**2:
        raise HTTPException(502,"PDF signé invalide ou trop volumineux")
    return "Terminé",raw


def recognize(raw,ext):
    if not services()["ocr"]:
        raise HTTPException(503,"Tesseract ou Poppler indisponible")
    def run(args,data):
        return subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                              check=True,timeout=18,env={"PATH":os.environ["PATH"],"OMP_THREAD_LIMIT":"1"}).stdout
    with ocr_slots:
        try:
            if ext=="pdf":
                images = run(["pdftoppm","-scale-to","2100","-f","1","-l","5","-gray","-"],raw)
                # PGM concatenés par Poppler, une image par page.
                pages=[]
                while images and len(pages)<5:
                    header=re.match(rb"P5\s+(\d+)\s+(\d+)\s+255\s",images)
                    if not header:
                        raise ValueError()
                    end=header.end()+int(header[1])*int(header[2])
                    pages.append(images[:end])
                    images=images[end:]
            else:
                with Image.open(io.BytesIO(raw)) as img:
                    if img.width*img.height>25000000:
                        raise ValueError()
                    img.thumbnail((2500,2500))
                    out=io.BytesIO()
                    img.convert("L").save(out,"PNG")
                    pages=[out.getvalue()]
            language=os.getenv("OCR_LANG","eng")
            text="\n".join(run(["tesseract","stdin","stdout","-l",language],page).decode()
                           for page in pages).strip()[:50000]
            if not text:
                raise HTTPException(422,"Aucun texte reconnu")
            return text
        except (ValueError,OSError,subprocess.SubprocessError) as exc:
            raise HTTPException(422,"Lecture impossible ou délai OCR dépassé") from exc
