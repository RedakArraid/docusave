import os
import io
import json
import tempfile
import unittest
import zipfile
from urllib.parse import quote

from fastapi.testclient import TestClient
from pypdf import PdfWriter

# Les tests ne doivent jamais utiliser les connecteurs réels de la machine.
for key in ("ADMIN_EMAILS","COUNTRY_CONFIG","JIN_EXTRACT_TOKEN","TWILIO_AUTH_TOKEN","CINETPAY_API_KEY","COLLECT_IMAP_HOST","COLLECT_DOMAIN","S3_BUCKET","ARCHIVE_BUCKET","DROPBOX_SIGN_KEY","SIGN_LIVE","STRIPE_SECRET_KEY","SMTP_HOST","EMPLOYERS","DOCUSAVE_HTTPS","QUOTA_MB","RETENTION_DAYS","OCR_LANG"):
    os.environ.pop(key,None)

tmp = tempfile.TemporaryDirectory(dir=".")
os.environ["DOCUSAVE_DATA"] = tmp.name
from app import app, database, now


def account(email):
    client = TestClient(app,headers={"X-Docusave":"1"})
    response = client.post("/api/auth/register",json=dict(email=email,password="long-test-passphrase"))
    assert response.status_code == 200, response.text
    return client


def upload(client,raw,name="Bulletin de décembre"):
    info = dict(name=name,cat="Paie",source="Entreprise",due="2026-12-31")
    return client.post("/api/upload",content=raw,headers={"X-Document":quote(json.dumps(info))})


class VaultTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.first = account("a@example.org")
        cls.other = account("b@example.org")
        cls.guest = TestClient(app,headers={"X-Docusave":"1"})
        pdf = PdfWriter()
        pdf.add_blank_page(width=200,height=300)
        out = io.BytesIO()
        pdf.write(out)
        cls.raw = out.getvalue()
        cls.i = upload(cls.first,cls.raw).json()
        cls.url = f"/api/doc/{cls.i}/"
        cls.file = f"/api/file/{cls.i}"

    def test_isolation(self):
        self.assertEqual(self.guest.get(self.file).status_code,401)
        self.assertEqual(self.other.get(self.file).status_code,404)
        self.assertEqual(self.other.post(self.url+"trash",json={}).status_code,404)
        self.assertEqual(TestClient(app).post("/api/rotate",json={}).status_code,403)
        self.assertEqual(self.first.get(self.file).content,self.raw)
        with database(False) as db:
            blob=db.execute("SELECT body FROM files WHERE id=?",(self.i,)).fetchone()[0]
            self.assertNotIn(self.raw,blob)

    def test_import(self):
        self.assertEqual(upload(self.first,self.raw).status_code,409)
        self.assertEqual(upload(self.first,b"<script></script>").status_code,400)
        self.assertEqual(upload(self.first,self.raw,"../a").status_code,400)
        self.assertEqual(upload(self.first,b"x"*(15*1024**2+1)).status_code,413)

    def test_export(self):
        with zipfile.ZipFile(io.BytesIO(self.first.get("/api/export").content)) as z:
            self.assertEqual(z.read(z.namelist()[0]),self.raw)

    def test_delivery(self):
        code=self.other.get("/api/state").json()["code"]
        self.assertTrue(self.first.post(self.url+"send",json={"code":code}).is_success)
        item=self.other.get("/api/state").json()["docs"][0]
        self.assertEqual(item["source"],"a@example.org")
        ack=f"/api/doc/{item['id']}/ack"
        self.assertTrue(self.other.post(ack,json={}).is_success)
        self.assertFalse(self.other.post(ack,json={}).is_success)
        self.assertTrue(self.first.get("/api/state").json()["sent"][0]["acknowledged"])
        self.other.post("/api/rotate",json={})
        self.assertEqual(self.first.post(self.url+"send",json={"code":code}).status_code,400)

    def test_links(self):
        def create():
            return self.first.post(self.url+"share",json={"days":1}).json()
        def redeem(token):
            return self.guest.post("/api/redeem",json={"token":token})
        token=create()
        self.assertEqual(redeem(token).content,self.raw)
        self.assertEqual(redeem(token).status_code,404)
        token=create()
        link=self.first.get("/api/state").json()["shares"][0]
        self.first.post(f"/api/revoke/{link['id']}",json={})
        self.assertEqual(redeem(token).status_code,404)
        token=create()
        with database() as db:
            db.execute("UPDATE shares SET expires=?",(now()-1,))
        self.assertEqual(redeem(token).status_code,404)

    def test_trash(self):
        token=self.first.post(self.url+"share",json={"days":1}).json()
        self.assertFalse(self.first.post(self.url+"delete",json={}).is_success)
        self.assertTrue(self.first.post(self.url+"trash",json={}).is_success)
        self.assertTrue(self.first.post(self.url+"restore",json={}).is_success)
        self.assertEqual(self.guest.post("/api/redeem",json={"token":token}).status_code,404)

    def test_login(self):
        c=account("test@example.org")
        c.post("/api/logout",json={})
        self.assertEqual(c.get("/api/state").status_code,401)
        self.assertEqual(c.post("/api/auth/login",json=dict(email="test@example.org",password="incorrect-pass")).status_code,403)
        self.assertTrue(c.post("/api/auth/login",json=dict(email="test@example.org",password="long-test-passphrase")).is_success)

    def test_account(self):
        email="private@example.org"
        c=account(email)
        ident=upload(c,self.raw).json()
        old="long-test-passphrase"
        new="another-test-password"
        self.assertTrue(c.post("/api/account/password",json={"current":old,"new":new}).is_success)
        self.assertEqual(c.get("/api/state").status_code,401)
        self.assertTrue(c.post("/api/auth/login",json=dict(email=email,password=new)).is_success)
        self.assertTrue(c.post("/api/account/remove",json={"current":new,"confirm":email}).is_success)
        self.assertEqual(c.get("/api/state").status_code,401)
        with database(False) as db:
            self.assertIsNone(db.execute("SELECT id FROM files WHERE id=?",(ident,)).fetchone())
