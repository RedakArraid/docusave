"""Second facteur, récupération et contrôle de la boîte de réception."""
import base64
import hashlib
import hmac
import os
import secrets
import smtplib
import ssl
import time
from email.message import EmailMessage

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.twofactor.hotp import HOTP
from fastapi import HTTPException


def migrate(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS factors(uid INTEGER PRIMARY KEY, secret BLOB, last_step INTEGER);
    CREATE TABLE IF NOT EXISTS backups(uid INTEGER, digest TEXT, PRIMARY KEY(uid,digest));
    CREATE TABLE IF NOT EXISTS challenges(uid INTEGER, kind TEXT, digest TEXT, expires INTEGER,
        PRIMARY KEY(uid,kind));
    CREATE TABLE IF NOT EXISTS enroll(uid INTEGER PRIMARY KEY, secret BLOB, expires INTEGER);
    CREATE TABLE IF NOT EXISTS verified(uid INTEGER PRIMARY KEY, at INTEGER);
    CREATE TABLE IF NOT EXISTS checks(uid INTEGER PRIMARY KEY, ref TEXT, status TEXT, live INTEGER);
    CREATE TABLE IF NOT EXISTS signatures(uid INTEGER, doc INTEGER, ref TEXT PRIMARY KEY, status TEXT,
        signer TEXT, live INTEGER, signed INTEGER);
    CREATE TABLE IF NOT EXISTS extracts(doc INTEGER PRIMARY KEY, body BLOB);
    CREATE TABLE IF NOT EXISTS payroll(ref TEXT PRIMARY KEY, campaign TEXT, label TEXT, receiver TEXT);
    CREATE TABLE IF NOT EXISTS archives(uid INTEGER, doc INTEGER, ref TEXT PRIMARY KEY, manifest TEXT,
        bucket TEXT, version TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS garbage(bucket TEXT, path TEXT, version TEXT);
    CREATE TRIGGER IF NOT EXISTS clean_extract AFTER DELETE ON docs BEGIN
        DELETE FROM extracts WHERE doc=OLD.id;
        DELETE FROM signatures WHERE doc=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS clean_payroll AFTER UPDATE OF sender ON deliveries
        WHEN NEW.sender IS NULL BEGIN DELETE FROM payroll WHERE ref=OLD.ref; END;
    """)
    names = {r[1] for r in db.execute("PRAGMA table_info(files)")}
    for name in ("bucket","path","version"):
        if name not in names:
            db.execute(f"ALTER TABLE files ADD COLUMN {name} TEXT")
    db.executescript("""
    CREATE TRIGGER IF NOT EXISTS schedule_cleanup AFTER DELETE ON files
        WHEN OLD.path IS NOT NULL BEGIN
        INSERT INTO garbage VALUES(OLD.bucket,OLD.path,OLD.version);
    END;
    """)


def seal(cipher, raw, context):
    nonce = os.urandom(12)
    return nonce + cipher.encrypt(nonce, raw, context.encode())


def unseal(cipher, body, context):
    return cipher.decrypt(body[:12],body[12:],context.encode())


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def step_code(secret, step):
    return HOTP(secret,6,hashes.SHA1()).generate(step).decode()


def matching_step(secret, value, previous=-1):
    current = int(time.time())//30
    for step in (current,current-1,current+1):
        if step>previous and hmac.compare_digest(step_code(secret,step).encode(),value.encode()):
            return step
    raise HTTPException(403,"Code invalide ou déjà utilisé. Attendez le prochain code.")


def factor(db,cipher,uid,value):
    row = db.execute("SELECT * FROM factors WHERE uid=?",(uid,)).fetchone()
    if not row:
        return
    value = str(value).strip()
    if db.execute("DELETE FROM backups WHERE uid=? AND digest=?",(uid,token_hash(value))).rowcount:
        return
    key = unseal(cipher,row["secret"],f"mfa/{uid}")
    step = matching_step(key,value,row["last_step"])
    db.execute("UPDATE factors SET last_step=? WHERE uid=?",(step,uid))


def start(db,cipher,uid):
    if db.execute("SELECT 1 FROM factors WHERE uid=?",(uid,)).fetchone():
        raise HTTPException(409,"Double authentification déjà active")
    key = secrets.token_bytes(20)
    db.execute("REPLACE INTO enroll VALUES(?,?,unixepoch()+600)",(uid,seal(cipher,key,f"mfa/{uid}")))
    return base64.b32encode(key).decode()


def finish(db,cipher,uid,value):
    row = db.execute("SELECT secret FROM enroll WHERE uid=? AND expires>unixepoch()",(uid,)).fetchone()
    if not row:
        raise HTTPException(400,"Activation expirée")
    step = matching_step(unseal(cipher,row[0],f"mfa/{uid}"),value)
    db.execute("INSERT INTO factors VALUES(?,?,?)",(uid,row[0],step))
    db.execute("DELETE FROM enroll WHERE uid=?",(uid,))
    codes = [secrets.token_hex(10) for _ in range(8)]
    db.executemany("INSERT INTO backups VALUES(?,?)",[(uid,token_hash(c)) for c in codes])
    return codes


def mail_ready():
    return bool(os.getenv("SMTP_HOST") and os.getenv("SMTP_FROM"))


def send_mail(email,kind,token):
    msg = EmailMessage()
    msg["From"] = os.environ["SMTP_FROM"]
    msg["To"] = email
    purpose = "Vérification de votre adresse" if kind=="verify" else "Réinitialisation du mot de passe"
    msg["Subject"] = f"Docusave · {purpose}"
    msg.set_content(f"{purpose}\n\nCode à saisir dans Docusave sous 15 minutes :\n{token}\n\n"
                    "Ne communiquez ce code à personne. Ignorez ce message si vous n’êtes pas à l’origine de la demande.")
    with smtplib.SMTP(os.environ["SMTP_HOST"],int(os.getenv("SMTP_PORT","587")),timeout=10) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        if os.getenv("SMTP_USER"):
            smtp.login(os.environ["SMTP_USER"],os.environ["SMTP_PASSWORD"])
        smtp.send_message(msg)


def issue(db,uid,kind):
    token = secrets.token_urlsafe(24)
    db.execute("REPLACE INTO challenges VALUES(?,?,?,unixepoch()+900)",(uid,kind,token_hash(token)))
    return token


def consume(db,uid,kind,value):
    ok = db.execute("DELETE FROM challenges WHERE uid=? AND kind=? AND digest=? AND expires>unixepoch()",
                    (uid,kind,token_hash(str(value).strip()))).rowcount
    if not ok:
        raise HTTPException(400,"Code invalide ou expiré")


def clear(db,uid):
    for table in ("factors","backups","challenges","enroll","verified","checks","signatures","archives"):
        db.execute(f"DELETE FROM {table} WHERE uid=?",(uid,))
