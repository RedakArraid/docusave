"""Contrôles techniques, vérification hors ligne et maintenance S3."""
import argparse
import base64
import hashlib
import json
import os
import stat
import zipfile
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey


def verify(path,key):
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as archive:
            envelope=json.loads(archive.read("manifest.json"))
            payload=envelope["payload"]
            entry=archive.getinfo("document."+payload["format"])
            if entry.file_size>15*1024**2 or entry.file_size!=payload["size"]:
                raise ValueError("Taille incorrecte")
            if hashlib.sha256(archive.read(entry)).hexdigest()!=payload["sha256"]:
                raise ValueError("Contenu modifié")
    else:
        envelope=json.loads(Path(path).read_bytes())
    message=json.dumps(envelope["payload"],sort_keys=True,separators=(",",":")).encode()
    if envelope["public_key"]!=key:
        raise ValueError("Clé inattendue")
    Ed25519PublicKey.from_public_bytes(bytes.fromhex(key)).verify(
        base64.b64decode(envelope["signature"],validate=True),message)
    print("Signature et contenu vérifiés")


def inspect():
    from core import database, root, secure
    from commercial import public_key
    import providers
    import security
    with database(False) as db:
        def count(sql):
            return db.execute(sql).fetchone()[0]
        controls={
            "integrite_sqlite":count("PRAGMA quick_check")=="ok",
            "cookies_https":secure,
            "permissions_cles":all(not stat.S_IMODE((root/key).stat().st_mode)&0o077
                                   for key in ("master.key","proof.key")),
            "smtp_configure":security.mail_ready(),
            "aucune_purge_en_attente":count("SELECT count(*) FROM garbage")==0,
            "documents_avec_stockage":count("SELECT count(*) FROM docs LEFT JOIN files USING(id) WHERE files.id IS NULL")==0,
            "mfa_tous_comptes":count("SELECT count(*) FROM users WHERE id NOT IN (SELECT uid FROM factors)")==0,
            "emails_verifies":count("SELECT count(*) FROM users WHERE id NOT IN (SELECT uid FROM verified)")==0,
            "retention_configuree":providers.services()["lock"],
        }
    print(json.dumps({"cle_publique":public_key,"controles":controls},indent=2))
    return 0 if all(controls.values()) else 1


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("action",choices=["check","verify","purge","migrate"])
    parser.add_argument("--file")
    parser.add_argument("--key")
    args=parser.parse_args()
    if args.action=="verify":
        if not args.file or not args.key:
            parser.error("--file et --key requis")
        verify(args.file,args.key)
        return 0
    if args.action=="check":
        return inspect()
    from core import database, read
    import providers
    if args.action=="purge":
        providers.purge(database)
        with database(False) as db:
            remaining=db.execute("SELECT count(*) FROM garbage").fetchone()[0]
        print("Objets restant à supprimer",remaining)
        return int(remaining>0)
    bucket=os.environ["S3_BUCKET"]
    if not bucket:
        parser.error("S3_BUCKET requis")
    import secrets
    migrated=0
    while True:
        with database() as db:
            row=db.execute("SELECT id,body FROM files WHERE body IS NOT NULL LIMIT 1").fetchone()
            if not row:
                break
            doc=db.execute("SELECT * FROM docs WHERE id=?",(row["id"],)).fetchone()
            if hashlib.sha256(read(db,doc)).hexdigest()!=doc["hash"]:
                raise ValueError("Empreinte invalide")
            path="vault/"+secrets.token_hex(24)
            version=providers.store(bucket,path,row["body"])
            if providers.fetch(bucket,path,version)!=row["body"]:
                raise ValueError("Copie S3 invalide")
            db.execute("UPDATE files SET body=NULL,bucket=?,path=?,version=? WHERE id=?",
                       (bucket,path,version,row["id"]))
            migrated+=1
    print("Documents migrés",migrated)
    return 0


if __name__=="__main__":
    raise SystemExit(main())
