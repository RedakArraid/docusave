"""Un profil et une base par pays. Les secrets ne figurent jamais dans le catalogue."""
import json
import os
import re
from pathlib import Path
from zoneinfo import ZoneInfo
from fastapi import HTTPException
import providers

catalog=json.loads(Path(os.getenv("COUNTRY_CONFIG","countries.json")).read_text(encoding="utf-8"))
market=os.getenv("DOCUSAVE_MARKET","").strip().upper()
country=catalog[market or "DEFAULT"]
ZoneInfo(country["timezone"])
if market and (not re.fullmatch(r"[A-Z]{2}",market) or not re.fullmatch(r"[+][0-9]{1,3}",country["prefix"])):
    raise ValueError("Profil pays ou indicatif invalide")
re.compile(country["mobile"])
if country["sms"] not in (None,"twilio") or country["checkout"] not in (None,"cinetpay"):
    raise ValueError("Adaptateur inconnu")
if any(not isinstance(c,str) or not c or len(c)>60 or "/" in c or "\\" in c or c in (".","..") for c in country["categories"]):
    raise ValueError("Catégorie invalide")

for plan,(price,mb) in country["plans"].items():
    if not re.fullmatch(r"[a-zA-Z0-9_-]+",plan) or type(price)!=int or price<=0 or type(mb)!=int or mb<=0:
        raise ValueError("Offre invalide")


def phone(value):
    value=re.sub(r"[\s().-]","",value)
    prefix=country["prefix"]
    if not prefix or not value.startswith(prefix) or not re.fullmatch(country["mobile"],value[len(prefix):]):
        raise HTTPException(400,"Numéro de téléphone invalide pour ce pays")
    return value


def sms_ready():
    return country["sms"]=="twilio" and all(os.getenv(k) for k in (
        "TWILIO_ACCOUNT_SID","TWILIO_AUTH_TOKEN","TWILIO_VERIFY_SID"))


def twilio(number,code=None):
    if not sms_ready():
        raise HTTPException(503,"SMS non configurés")
    url="https://verify.twilio.com/v2/Services/"+os.environ["TWILIO_VERIFY_SID"]
    auth=(os.environ["TWILIO_ACCOUNT_SID"],os.environ["TWILIO_AUTH_TOKEN"])
    if code is None:
        payload={"To":number,"Channel":"sms"}
        path="/Verifications"
    else:
        if not re.fullmatch("[0-9]{4,10}",str(code)):
            raise HTTPException(400,"Code SMS requis")
        payload={"To":number,"Code":str(code)}
        path="/VerificationCheck"
    try:
        result=providers.request("POST",url+path,data=payload,auth=auth).json()
    except HTTPException as error:
        if code is not None:
            raise HTTPException(403,"Code expiré ou non vérifiable") from error
        raise
    if result.get("to")!=number or result.get("status")!=("pending" if code is None else "approved"):
        raise HTTPException(403,"Vérification SMS refusée")


def payment_ready():
    return (country["checkout"]=="cinetpay" and bool(os.getenv("CINETPAY_API_KEY")
            and os.getenv("CINETPAY_SITE_ID")) and os.getenv("PUBLIC_URL","").startswith("https://"))


def plan(db,uid):
    row=db.execute("SELECT plan,expires FROM subscriptions WHERE uid=? AND expires>unixepoch()",(uid,)).fetchone()
    return dict(row) if row else {"plan":"Gratuit","expires":0}


def capacity(db,uid):
    free=int(os.getenv("QUOTA_MB","200"))
    current=plan(db,uid)["plan"]
    return max(free,country["plans"].get(current,[0,0])[1])*1024**2


def migrate(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS instance_country(code TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS subscriptions(uid INTEGER PRIMARY KEY,plan TEXT,expires INT);
    CREATE TABLE IF NOT EXISTS orders(ref TEXT PRIMARY KEY,uid INT,plan TEXT,amount INT,
        currency TEXT,status TEXT,created INT,paid INT DEFAULT 0);
    CREATE TABLE IF NOT EXISTS relatives(id INTEGER PRIMARY KEY AUTOINCREMENT,owner INT,
        member INT,label TEXT,accepted INT DEFAULT 0,UNIQUE(owner,member));
    CREATE TABLE IF NOT EXISTS permissions(relative INT,doc INT,PRIMARY KEY(relative,doc));
    CREATE TABLE IF NOT EXISTS partner_access(uid INTEGER PRIMARY KEY,enabled INT);
    CREATE TABLE IF NOT EXISTS mandates(id INTEGER PRIMARY KEY AUTOINCREMENT,owner INT,
        partner INT,cat TEXT,accepted INT DEFAULT 0,UNIQUE(owner,partner,cat));
    CREATE TABLE IF NOT EXISTS transmissions(mandate INT,ref TEXT,name TEXT,sent INT,
        digest TEXT,PRIMARY KEY(mandate,ref));
    CREATE TRIGGER IF NOT EXISTS clean_grants AFTER DELETE ON relatives BEGIN
        DELETE FROM permissions WHERE relative=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS clean_doc_grants AFTER DELETE ON docs BEGIN
        DELETE FROM permissions WHERE doc=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trash_grants AFTER UPDATE OF trash ON docs WHEN NEW.trash=1 BEGIN
        DELETE FROM permissions WHERE doc=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS clean_mandate AFTER DELETE ON mandates BEGIN
        DELETE FROM transmissions WHERE mandate=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS drop_launch_data BEFORE DELETE ON users BEGIN
        DELETE FROM relatives WHERE owner=OLD.id OR member=OLD.id;
        DELETE FROM mandates WHERE owner=OLD.id OR partner=OLD.id;
        DELETE FROM partner_access WHERE uid=OLD.id;
        DELETE FROM subscriptions WHERE uid=OLD.id;
        UPDATE orders SET uid=NULL WHERE uid=OLD.id;
    END;
    """)
    previous=db.execute("SELECT code FROM instance_country").fetchone()
    if previous and previous[0]!=market:
        raise RuntimeError("Profil pays différent de la base initiale. Utiliser un volume distinct.")
    db.execute("INSERT OR IGNORE INTO instance_country VALUES(?)",(market,))
