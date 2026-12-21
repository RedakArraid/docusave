import os
import secrets
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient

from test_app import app, account, database, upload
from test_pro import enable, identify, pdf
from markets import market
from core import now


class LaunchTests(unittest.TestCase):
    def setUp(self):
        with database() as db:
            db.execute("DELETE FROM attempts")
        self.name=secrets.token_hex(5)+"@example.org"
        self.owner=account(self.name)

    def test_family(self):
        member=account("member@example.org")
        code=member.get("/api/mobile").json()["code"]
        i=self.owner.post("/api/family",json=dict(code=code,label="Proche")).json()
        f=upload(self.owner,pdf()).json()
        url=f"/api/family/{i}"
        file=f"/api/family/file/{f}"
        self.assertEqual(self.owner.post(url+"/grant",json={"doc":f}).status_code,403)
        self.assertTrue(member.post(url+"/accept",json={}).is_success)
        self.assertEqual(member.get(file).status_code,404)
        self.assertTrue(self.owner.post(url+"/grant",json={"doc":f}).is_success)
        self.assertEqual(member.get(file).content,pdf())
        self.assertEqual(member.get(f"/api/file/{f}").status_code,404)
        self.owner.post(f"/api/doc/{f}/trash",json={})
        self.owner.post(f"/api/doc/{f}/restore",json={})
        self.assertEqual(member.get(file).status_code,404)
        self.owner.post(url+"/grant",json={"doc":f})
        self.owner.post(url+"/remove",json={})
        self.assertEqual(member.get(file).status_code,404)

    @unittest.skipUnless(market=="CI","Profil ivoirien")
    @patch.dict(os.environ,TWILIO_ACCOUNT_SID="ACtest",TWILIO_AUTH_TOKEN="test",TWILIO_VERIFY_SID="VAtest")
    @patch("providers.request")
    def test_sms(self,service):
        phone="+2250700000000"
        self.assertEqual(self.owner.post("/api/sms",json={"phone":"+221770000000"}).status_code,400)
        service.return_value.json.return_value={"to":phone,"status":"pending"}
        self.assertEqual(self.owner.post("/api/sms",json={"phone":phone}).status_code,200)
        auth={"email":phone,"password":"long-test-passphrase","sms":"123456"}
        self.assertEqual(self.owner.post("/api/auth/register",json=auth).status_code,403)
        service.return_value.json.return_value={"to":phone,"status":"approved"}
        self.assertTrue(self.owner.post("/api/auth/register",json=auth).is_success)
        self.assertEqual(self.owner.get("/api/mobile").json()["email"],phone)
        self.assertEqual(self.owner.post("/api/email/request",json={}).status_code,400)

    @unittest.skipUnless(market=="CI","Profil ivoirien")
    @patch.dict(os.environ,CINETPAY_API_KEY="test",CINETPAY_SITE_ID="test",PUBLIC_URL="https://example.org")
    @patch("providers.request")
    def test_payment(self,service):
        service.return_value.json.return_value={"code":"201","data":{"payment_url":"https://checkout.cinetpay.com/?token=test"}}
        result=self.owner.post("/api/checkout",json={"plan":"Plus","amount":1})
        ref=result.json()["ref"]
        self.assertEqual(service.call_args.kwargs["json"]["amount"],500)
        url="/api/orders/"+ref
        result={"code":"00","data":{"transaction_id":ref,"status":"ACCEPTED","currency":"XOF","amount":"1"}}
        service.return_value.json.return_value=result
        self.assertEqual(self.owner.post(url,json={}).status_code,409)
        result["data"]["amount"]="500"
        result["data"]["currency"]="EUR"
        self.assertEqual(self.owner.post(url,json={}).status_code,409)
        result["data"]["currency"]="XOF"
        guest=TestClient(app)
        self.assertTrue(guest.post("/api/pay/notify",data={"cpm_trans_id":ref}).is_success)
        before=self.owner.get("/api/state").json()["launch"]["subscription"]
        self.assertEqual(before["plan"],"Plus")
        self.assertEqual(self.owner.post(url,json={}).json(),"paid")
        self.assertEqual(self.owner.get("/api/state").json()["launch"]["subscription"],before)
        self.assertEqual(self.owner.get("/api/mobile").json()["quota"],10240*1024**2)
        with database() as db:
            db.execute("UPDATE subscriptions SET expires=? WHERE uid=(SELECT id FROM users WHERE email=?)",(now()-1,self.name))
        self.assertEqual(self.owner.get("/api/state").json()["launch"]["subscription"]["plan"],"Gratuit")

    def test_admin_partner(self):
        admin=account("admin-test@example.org")
        issuer=account("issuer@example.org")
        with patch.dict(os.environ,ADMIN_EMAILS=identify(admin)):
            self.assertEqual(admin.get("/api/admin").status_code,403)
            codes=enable(admin)[1]
            identify(issuer)
            enable(issuer)
            users=admin.get("/api/admin").json()["accounts_list"]
            target=next(x["id"] for x in users if x["email"]=="issuer@example.org")
            url=f"/api/admin/{target}"
            self.assertEqual(self.owner.post(url,json={"action":"partner","enabled":True}).status_code,403)
            self.assertTrue(admin.post(url,json={"action":"partner","enabled":True,"otp":codes[0]}).is_success)
            self.assertTrue(admin.post(url,json={"action":"plan","plan":"Gratuit","otp":codes[1]}).is_success)
            mandate=self.owner.post("/api/partners",json={"consent":True,"cat":"Paie","partner":target}).json()
            base=f"/api/partners/{mandate}"
            def send(body):
                return issuer.post(base+"/deposit",content=body,headers={"X-Reference":"P001","X-Filename":"Test"})
            self.assertEqual(send(pdf()).status_code,403)
            self.assertTrue(issuer.post(base+"/accept",json={}).is_success)
            self.assertTrue(send(pdf()).is_success)
            self.assertTrue(send(pdf()).is_success)
            self.assertEqual(send(pdf(400)).status_code,409)
            self.assertEqual(len(self.owner.get("/api/mobile").json()["docs"]),1)
            self.assertEqual(issuer.get("/api/mobile").json()["docs"],[])
            self.assertTrue(self.owner.post(base+"/remove",json={}).is_success)
            self.assertEqual(send(pdf()).status_code,404)

    @patch.dict(os.environ,JIN_URL="https://jin.example.org",JIN_EXTRACT_TOKEN="test")
    @patch("providers.request")
    def test_jin(self,request):
        doc=upload(self.owner,pdf()).json()
        url=f"/api/jin/{doc}"
        self.assertEqual(self.owner.post(url,json={}).status_code,400)
        request.assert_not_called()
        request.return_value.json.return_value={"schema_version":"wrong"}
        self.assertEqual(self.owner.post(url,json={"consent":True}).status_code,502)
        request.return_value.json.return_value={"schema_version":"jin-clean-extraction-v3",
            "order":{"customer_order_number":{"value":"BC-21"},"totals":{"total":{"value":32000}}},
            "quality":{"decision":"review"}}
        self.assertEqual(self.owner.post(url,json={"consent":True}).json()["Commande"],"BC-21")
        self.assertEqual(request.call_args.kwargs["params"],{"view":"clean"})
        self.assertEqual(self.owner.get("/api/file/"+str(doc)).content,pdf())

    def test_country_isolation(self):
        import markets, sqlite3
        with sqlite3.connect(":memory:") as db:
            db.executescript("CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE docs(id INTEGER PRIMARY KEY,trash INT);")
            markets.migrate(db)
            with patch.object(markets,"market","SN" if market!="SN" else "CI"):
                with self.assertRaises(RuntimeError):
                    markets.migrate(db)
        settings=self.owner.get("/api/country").json()
        self.assertNotIn("TWILIO_AUTH_TOKEN",settings)
        self.assertFalse(settings["sms"])
