import io
import os
import secrets
import unittest
from email.message import EmailMessage
from unittest.mock import patch

from PIL import Image

from test_app import account, database
import collection


def picture(color="teal"):
    out=io.BytesIO()
    Image.new("RGB",(32,32),color).save(out,"PNG")
    return out.getvalue()


def email_bytes(alias):
    msg=EmailMessage()
    msg["From"]="source@example.org"
    msg["To"]=alias
    msg["Delivered-To"]=alias
    msg.set_content("Test")
    msg.add_attachment(picture(),maintype="image",subtype="png",filename="Électricité.png")
    return msg


class CollectTests(unittest.TestCase):
    def setUp(self):
        with database() as db:
            db.execute("DELETE FROM attempts")
        self.c=account(secrets.token_hex(5)+"@example.org")
        self.other=account(secrets.token_hex(5)+"@example.org")
        self.params={"label":"Électricité","cat":"Administratif","consent":True,"kind":"api"}

    def create(self):
        return self.c.post("/api/collectors",json=self.params).json()

    def deposit(self,key,raw):
        return self.other.post("/api/deposit",headers={"Authorization":"Bearer "+key,
            "X-Filename":"Facture%20ao%C3%BBt.png","Content-Type":"application/octet-stream"},content=raw)

    def test_mobile(self):
        data=self.c.get("/api/mobile").json()
        self.assertIn("Personnel",data["categories"])
        self.assertNotIn("events",data)
        self.assertNotIn("pro",data)
        self.assertEqual(data["docs"],[])
        self.c.post("/api/logout",json={})
        self.assertEqual(self.c.get("/api/mobile").status_code,401)

    def test_api(self):
        item=self.create()
        key=item["value"]
        route=f"/api/collectors/{item['id']}"
        self.assertNotIn(key,self.c.get("/api/collectors").text)
        self.assertEqual(self.other.post(route+"/rotate",json={}).status_code,404)
        self.assertEqual(self.deposit(key,b"junk").status_code,400)
        for _ in range(2):
            self.assertEqual(self.deposit(key,picture()).status_code,202)
        self.assertEqual(self.other.get("/api/mobile").json()["docs"],[])
        result=self.c.get("/api/mobile").json()
        self.assertEqual(result["collectors"][0]["count"],1)
        self.assertEqual(len(result["docs"]),1)
        doc=result["docs"][0]
        self.assertEqual(doc["name"],"Facture août")
        self.assertEqual(doc["source"],"Électricité")
        for action in ("trash","delete"):
            self.c.post(f"/api/doc/{doc['id']}/{action}",json={})
        self.deposit(key,picture())
        self.assertEqual(self.c.get("/api/mobile").json()["docs"],[])
        self.c.post(route+"/toggle",json={"enabled":False})
        self.assertEqual(self.deposit(key,picture("red")).status_code,403)
        self.c.post(route+"/toggle",json={"enabled":True})
        new=self.c.post(route+"/rotate",json={}).json()["value"]
        self.assertEqual(self.deposit(key,picture("red")).status_code,403)
        self.assertEqual(self.deposit(new,picture("red")).status_code,202)
        self.c.post(route+"/remove",json={})
        self.assertEqual(self.deposit(new,picture()).status_code,403)
        self.assertEqual(len(self.c.get("/api/mobile").json()["docs"]),1)

    def test_consent(self):
        self.params["consent"]=False
        self.assertEqual(self.c.post("/api/collectors",json=self.params).status_code,400)
        self.params.update(kind="email",consent=True)
        self.assertEqual(self.c.post("/api/collectors",json=self.params).status_code,503)

    @patch.dict(os.environ,COLLECT_DOMAIN="in.example.org",COLLECT_IMAP_HOST="mail.example.org",
                COLLECT_IMAP_USER="test",COLLECT_IMAP_PASSWORD="fake")
    @patch("collection.imaplib.IMAP4_SSL")
    def test_mail(self,ssl):
        self.params["kind"]="email"
        alias=self.create()["value"]
        msg=email_bytes(alias)
        del msg["Delivered-To"]
        collection.incoming(msg.as_bytes())
        msg["Delivered-To"]=alias
        msg["Delivered-To"]=alias
        collection.incoming(msg.as_bytes())
        self.assertEqual(self.c.get("/api/mobile").json()["docs"],[])
        raw=email_bytes(alias).as_bytes()
        box=ssl.return_value.__enter__.return_value
        box.select.return_value=("OK",[b"1"])
        box.response.return_value=("UIDVALIDITY",[secrets.token_hex(4).encode()])
        box.uid.side_effect=[("OK",[b"7"]),("OK",[b"7 (RFC822.SIZE 256)"]),
                             ("OK",[(b"7 (BODY[])",raw)]),("OK",[b"7"])]
        collection.poll()
        collection.poll()
        box.select.assert_called_with("INBOX",readonly=True)
        self.assertEqual(box.uid.call_count,4)
        self.assertEqual(self.c.get("/api/mobile").json()["docs"][0]["name"],"Électricité")
        self.assertEqual(self.other.get("/api/mobile").json()["docs"],[])

    def test_delete_user(self):
        key=self.create()["value"]
        email=self.c.get("/api/mobile").json()["email"]
        self.c.post("/api/account/remove",json={"current":"long-test-passphrase","confirm":email})
        self.assertEqual(self.deposit(key,picture()).status_code,403)

    def test_profile(self):
        state=self.c.get("/api/state").json()
        mobile=self.c.get("/api/mobile").json()
        self.assertEqual(state["categories"],mobile["categories"])
        if os.environ.get("DOCUSAVE_MARKET")=="CI":
            self.assertEqual(mobile["market"],"CI")
            self.assertIn("Scolarité",mobile["categories"])
            self.params["cat"]="Scolarité"
            self.deposit(self.create()["value"],picture())
            self.assertEqual(self.c.get("/api/mobile").json()["docs"][0]["cat"],"Scolarité")
        else:
            self.assertIn("Paie",mobile["categories"])
