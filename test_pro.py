import base64
import hashlib
import io
import json
import os
import secrets
import time
import tempfile
from audit import verify
import unittest
import zipfile
from unittest.mock import patch, MagicMock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfWriter

from test_app import account, upload, database
from commercial import canonical, public_key
import security
import providers

PWD="long-test-passphrase"


def pdf(width=200):
    writer=PdfWriter()
    writer.add_blank_page(width=width,height=300)
    out=io.BytesIO()
    writer.write(out)
    return out.getvalue()


def identify(client,live=True):
    email=client.get("/api/state").json()["email"]
    with database() as db:
        uid=db.execute("SELECT id FROM users WHERE email=?",(email,)).fetchone()[0]
        db.execute("INSERT INTO verified VALUES(?,unixepoch())",(uid,))
        db.execute("INSERT INTO checks VALUES(?,?,?,?)",(uid,"vs_demo","verified",live))
    return email


def enable(client):
    result=client.post("/api/factor/start",json={"current":PWD})
    secret=base64.b32decode(result.json()["key"])
    code=security.step_code(secret,int(time.time())//30)
    r=client.post("/api/factor/finish",json={"current":PWD,"otp":code})
    return code,r.json()["codes"]


class Features(unittest.TestCase):
    def setUp(self):
        with database() as db:
            db.execute("DELETE FROM attempts")
        self.email=secrets.token_hex(4)+"@example.org"
        self.c=account(self.email)

    def test_factor(self):
        code,codes=enable(self.c)
        self.assertEqual(len(codes),8)
        self.c.post("/api/logout",json={})
        for otp,expected in [("",403),(code,403),(codes[0],200),(codes[0],403)]:
            r=self.c.post("/api/auth/login",json=dict(email=self.email,password=PWD,otp=otp))
            self.assertEqual(r.status_code,expected)
        self.assertTrue(self.c.post("/api/factor/disable",json={"current":PWD,"otp":codes[1]}).is_success)
        self.assertFalse(self.c.get("/api/state").json()["pro"]["mfa"])

    @patch.dict(os.environ,SMTP_HOST="smtp.example.org",SMTP_FROM="test@example.org")
    @patch("security.send_mail")
    def test_recovery(self,mail):
        self.c.post("/api/recovery/request",json={"email":self.email})
        mail.assert_not_called()
        self.c.post("/api/email/request",json={})
        token=mail.call_args.args[-1]
        self.assertTrue(self.c.post("/api/email/confirm",json={"token":token}).is_success)
        _,codes=enable(self.c)
        self.c.post("/api/recovery/request",json={"email":self.email})
        data=dict(email=self.email,token=mail.call_args.args[-1],new="another-passphrase")
        self.assertEqual(self.c.post("/api/recovery/confirm",json=data).status_code,403)
        data["otp"]=codes[0]
        self.assertTrue(self.c.post("/api/recovery/confirm",json=data).is_success)
        self.assertEqual(self.c.get("/api/state").status_code,401)
        self.assertEqual(self.c.post("/api/recovery/confirm",json=data).status_code,400)

    def test_payroll(self):
        recipient=account("recipient@example.org")
        other=account("other@example.org")
        ids=[upload(self.c,pdf(n)).json() for n in (260,270)]
        items=[dict(doc=i,email=identify(c),code=c.get("/api/state").json()["code"]) for i,c in zip(ids,[recipient,other])]
        data=dict(items=items,label="Décembre")
        self.assertEqual(self.c.post("/api/payroll",json=data).status_code,403)
        identify(self.c,False)
        data["otp"]=enable(self.c)[1][0]
        with patch.dict(os.environ,EMPLOYERS=self.email):
            self.assertEqual(self.c.post("/api/payroll",json=data).status_code,403)
            with database() as db:
                db.execute("UPDATE checks SET live=1 WHERE uid=(SELECT id FROM users WHERE email=?)",(self.email,))
            items[1]["email"]="invalid@example.org"
            self.assertEqual(self.c.post("/api/payroll",json=data).status_code,400)
            self.assertEqual(recipient.get("/api/state").json()["docs"],[])
            items[1]["email"]="other@example.org"
            self.assertEqual(self.c.post("/api/payroll",json=data).json()["count"],2)
            for index,c in enumerate([recipient,other]):
                docs=c.get("/api/state").json()["docs"]
                self.assertEqual(len(docs),1)
                self.assertTrue(docs[0]["payroll"])
                self.assertEqual(c.get("/api/file/"+str(docs[0]["id"])).content,pdf(260+10*index))
            self.assertEqual(len(self.c.get("/api/state").json()["pro"]["batches"]),2)

    @patch.dict(os.environ,S3_BUCKET="objects",ARCHIVE_BUCKET="retained",RETENTION_DAYS="365")
    @patch("providers.s3")
    def test_storage_and_archive(self,mock):
        objects={}
        def store(**kw):
            objects[kw["Key"]]=kw["Body"]
            return {"VersionId":"v1"}
        s3=mock.return_value
        s3.put_object.side_effect=store
        s3.get_object.side_effect=lambda **kw:{"Body":io.BytesIO(objects[kw["Key"]])}
        identify(self.c)
        codes=enable(self.c)[1]
        raw=pdf()
        i=upload(self.c,raw).json()
        self.assertNotIn(raw,list(objects.values())[0])
        self.assertEqual(self.c.get(f"/api/file/{i}").content,raw)
        ref=self.c.post(f"/api/archive/{i}",json={"days":365,"otp":codes[1]}).json()
        self.assertEqual(s3.put_object.call_args.kwargs["ObjectLockMode"],"COMPLIANCE")
        self.c.post(f"/api/doc/{i}/trash",json={})
        self.c.post(f"/api/doc/{i}/delete",json={})
        s3.delete_object.assert_called_once()
        bundle=self.c.get("/api/archive/"+ref)
        with tempfile.NamedTemporaryFile(dir=".") as f:
            f.write(bundle.content)
            f.flush()
            verify(f.name,public_key)
            with self.assertRaises(ValueError):
                verify(f.name,"00"*32)
        with zipfile.ZipFile(io.BytesIO(bundle.content)) as z:
            self.assertEqual(z.read("document.pdf"),raw)
            manifest=json.loads(z.read("manifest.json"))
            self.assertEqual(manifest["payload"]["sha256"],hashlib.sha256(raw).hexdigest())
        for data in [manifest,self.c.get("/api/audit").json()]:
            Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key)).verify(
                base64.b64decode(data["signature"]),canonical(data["payload"]))
        self.assertEqual(account("outsider@example.org").get("/api/archive/"+ref).status_code,404)

    @patch.dict(os.environ,STRIPE_SECRET_KEY="test",PUBLIC_URL="https://example.org",DROPBOX_SIGN_KEY="test")
    @patch("providers.request")
    def test_providers(self,request):
        identify(self.c)
        enable(self.c)
        with database(False) as db:
            uid=db.execute("SELECT id FROM users WHERE email=?",(self.email,)).fetchone()[0]
        result=request.return_value
        result.json.return_value=dict(id="vs_demo",metadata={"account":str(uid)},status="verified",livemode=False)
        self.assertTrue(self.c.post("/api/identity/status",json={}).is_success)
        self.assertFalse(self.c.get("/api/state").json()["pro"]["identity"]["live"])
        result.json.return_value["metadata"]["account"]="0"
        self.assertEqual(self.c.post("/api/identity/status",json={}).status_code,502)
        i=upload(self.c,pdf()).json()
        result.json.return_value={"signature_request":{"signature_request_id":"abc","test_mode":True}}
        self.assertTrue(self.c.post(f"/api/sign/{i}",json={"name":"Test","email":"a@example.org"}).is_success)
        self.assertEqual(request.call_args.kwargs["data"]["test_mode"],"1")
        result.json.return_value["signature_request"]["is_complete"]=True
        result.content=pdf(345)
        signed=self.c.post("/api/signature/abc",json={}).json()
        self.assertEqual(self.c.get(f"/api/file/{signed}").content,result.content)
        self.assertEqual(self.c.post("/api/signature/abc",json={}).json(),signed)

    @unittest.skipUnless(providers.services()["ocr"],"Tesseract et Poppler requis")
    def test_ocr(self):
        img=Image.new("RGB",(800,170),"white")
        ImageDraw.Draw(img).text((40,30),"Docusave 2026",font=ImageFont.truetype("DejaVuSans.ttf",72),fill="black")
        for fmt in ("PNG","PDF"):
            out=io.BytesIO()
            img.save(out,fmt)
            i=upload(self.c,out.getvalue()).json()
            r=self.c.post(f"/api/ocr/{i}",json={})
            self.assertIn("2026",r.text)
            self.assertIn(i,self.c.post("/api/search",json={"query":"2026"}).json())
            with database(False) as db:
                body=db.execute("SELECT body FROM extracts WHERE doc=?",(i,)).fetchone()[0]
                self.assertNotIn(b"2026",body)
        self.assertEqual(account("reader@example.org").post("/api/search",json={"query":"2026"}).json(),[])
