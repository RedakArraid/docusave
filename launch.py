"""Abonnements, délégations et dépôts institutionnels."""
import hashlib
import os
import re
import secrets
from decimal import Decimal, InvalidOperation
from urllib.parse import parse_qs, unquote, urlparse
from fastapi import Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from core import app, cipher, database, check, user, digest, now, log, clean, put, read, download, detect_format
from commercial import throttle, active
from markets import country, plan, payment_ready, phone, sms_ready, twilio
import providers
import security

DAY=86400
CP="https://api-checkout.cinetpay.com/v2/payment"


def privileged(db,u):
    verified=db.execute("SELECT 1 FROM verified JOIN factors USING(uid) WHERE uid=?",(u["id"],)).fetchone()
    admins={s.strip().lower() for s in os.getenv("ADMIN_EMAILS","").split(",") if s.strip()}
    partner=db.execute("SELECT 1 FROM partner_access WHERE uid=? AND enabled=1",(u["id"],)).fetchone()
    return bool(verified and u["email"] in admins),bool(verified and partner)


def features(db,u):
    admin,partner=privileged(db,u)
    return dict(admin=admin,partner=partner,subscription=plan(db,u["id"]),
                checkout=payment_ready(),jin=bool(os.getenv("JIN_URL","").startswith("https://")
                                                 and os.getenv("JIN_EXTRACT_TOKEN")))


@app.get("/api/country")
def settings():
    return dict(country=country,sms=sms_ready())


@app.post("/api/sms")
def sms(req:Request,data:dict):
    throttle("sms-ip/"+req.client.host,5)
    number=phone(str(data.get("phone","")))
    throttle("sms-number/"+digest(number),3)
    twilio(number)
    return True


def cinetpay(path,payload):
    check(payment_ready(),"Guichet non configuré",503)
    response=providers.request("POST",CP+path,json={
        "apikey":os.environ["CINETPAY_API_KEY"],"site_id":os.environ["CINETPAY_SITE_ID"],**payload})
    try:
        result=response.json()
        check(isinstance(result,dict) and isinstance(result.get("data"),dict),"Paiement indisponible",502)
        return result
    except ValueError as exc:
        raise HTTPException(502,"Réponse de paiement illisible") from exc


@app.get("/api/orders")
def orders(u=Depends(user)):
    with database(False) as db:
        return [dict(row) for row in db.execute("SELECT * FROM orders WHERE uid=? ORDER BY created DESC LIMIT 50",(u["id"],))]


@app.post("/api/checkout")
def checkout(data:dict,u=Depends(user)):
    uid=u["id"]
    throttle("checkout/"+str(uid),5)
    name=str(data.get("plan",""))
    check(name in country["plans"],"Offre inconnue")
    check(payment_ready(),"Guichet non configuré",503)
    ref=secrets.token_hex(16)
    amount=country["plans"][name][0]
    currency=country["currency"]
    with database() as db:
        current=plan(db,uid)
        check(current["plan"] in ("Gratuit",name),"Attendez la fin de votre offre avant de changer de formule",409)
        check(not db.execute("""SELECT 1 FROM orders WHERE uid=? AND plan<>? AND status='pending'
                            AND created>unixepoch()-86400""",(uid,name)).fetchone(),"Autre paiement en cours",409)
        db.execute("INSERT INTO orders VALUES(?,?,?,?,?,'pending',?,0)",(ref,uid,name,amount,currency,now()))
    base=os.environ["PUBLIC_URL"].rstrip("/")
    result=cinetpay("",dict(transaction_id=ref,amount=amount,currency=currency,
                          description="Docusave "+name,channels="MOBILE_MONEY",
                          notify_url=base+"/api/pay/notify",return_url=base+"/?payment="+ref))
    url=result["data"].get("payment_url","")
    parsed=urlparse(url)
    check(str(result.get("code"))=="201" and parsed.scheme=="https" and
          parsed.hostname in ("checkout.cinetpay.com","secure.cinetpay.com","api-checkout.cinetpay.com"),
          "Lien de paiement non reconnu",502)
    return dict(ref=ref,url=url)


def confirm(ref,uid=None):
    with database(False) as db:
        order=db.execute("SELECT * FROM orders WHERE ref=? AND uid IS NOT NULL",(ref,)).fetchone()
        check(order and (uid is None or uid==order["uid"]),"Transaction inconnue",404)
        if order["paid"]:
            return "paid"
    result=cinetpay("/check",{"transaction_id":ref})
    data=result["data"]
    if data.get("status")!="ACCEPTED":
        return "pending"
    try:
        correct=Decimal(str(data.get("amount")))==order["amount"]
    except InvalidOperation:
        correct=False
    check(str(result.get("code"))=="00" and correct and data.get("currency")==order["currency"]
          and data.get("transaction_id",ref)==ref and order["plan"] in country["plans"],
          "Paiement incohérent",409)
    with database() as db:
        uid=order["uid"]
        if db.execute("UPDATE orders SET status='paid',paid=? WHERE ref=? AND uid=? AND paid=0",
                      (now(),ref,uid)).rowcount:
            current=plan(db,uid)
            check(current["plan"] in ("Gratuit",order["plan"]),"Rapprochement manuel requis",409)
            expires=max(now(),current["expires"])+30*DAY
            db.execute("REPLACE INTO subscriptions VALUES(?,?,?)",(uid,order["plan"],expires))
            log(db,uid,"Paiement validé · "+ref)
    return "paid"


@app.post("/api/orders/{ref}")
def verify_order(ref:str,u=Depends(user)):
    throttle("verify/"+str(u["id"]),15)
    return confirm(ref,u["id"])


@app.get("/api/pay/notify")
def notify_check():
    return True


@app.post("/api/pay/notify")
async def notification(req:Request):
    # La notification sert uniquement de signal. Le serveur interroge le prestataire.
    values=parse_qs((await req.body()).decode("ascii","replace"),max_num_fields=100)
    ref=values.get("cpm_trans_id",[""])[0]
    check(re.fullmatch("[a-f0-9]{32}",ref),"Référence invalide")
    return await run_in_threadpool(confirm,ref)


@app.get("/api/admin")
def dashboard(u=Depends(user)):
    with database(False) as db:
        check(privileged(db,u)[0],"Administration réservée",403)
        stats=dict(db.execute("""SELECT (SELECT COUNT(*) FROM users) accounts,
            (SELECT COUNT(*) FROM subscriptions WHERE expires>unixepoch()) subscriptions,
            (SELECT count(*) FROM partner_access WHERE enabled=1) partners,
            (SELECT coalesce(sum(amount),0) FROM orders WHERE paid>0) revenue""").fetchone())
        stats["accounts_list"]=[dict(r) for r in db.execute("""SELECT id,email,plan,expires,enabled,
            EXISTS(SELECT 1 FROM verified WHERE uid=users.id) verified FROM users
            LEFT JOIN subscriptions ON subscriptions.uid=users.id
            LEFT JOIN partner_access ON partner_access.uid=users.id ORDER BY id DESC""")]
        stats["orders"]=[dict(r) for r in db.execute("SELECT * FROM orders ORDER BY created DESC LIMIT 100")]
        return stats


@app.post("/api/admin/{target}")
def administer(target:int,data:dict,u=Depends(user)):
    throttle("admin/"+str(u["id"]))
    with database() as db:
        check(privileged(db,u)[0],"Administration réservée",403)
        check(target!=u["id"] and db.execute("SELECT 1 FROM users WHERE id=?",(target,)).fetchone(),
              "Compte cible invalide")
        security.factor(db,cipher,u["id"],data.get("otp",""))
        if data.get("action")=="partner":
            enabled=data.get("enabled")
            check(type(enabled) is bool,"Statut invalide")
            if enabled:
                check(db.execute("SELECT 1 FROM verified JOIN factors USING(uid) WHERE uid=?",(target,)).fetchone(),
                      "L’organisme doit confirmer son e-mail et activer le TOTP")
            db.execute("REPLACE INTO partner_access VALUES(?,?)",(target,enabled))
            if not enabled:
                db.execute("DELETE FROM mandates WHERE partner=?",(target,))
            action="Partenaire habilité" if enabled else "Habilitation retirée"
        else:
            name=str(data.get("plan",""))
            check(data.get("action")=="plan" and name in [*country["plans"],"Gratuit"],"Offre invalide")
            if name=="Gratuit":
                db.execute("DELETE FROM subscriptions WHERE uid=?",(target,))
            else:
                db.execute("REPLACE INTO subscriptions VALUES(?,?,?)",(target,name,now()+30*DAY))
            action="Offre manuelle · "+name
        log(db,target,action)
        log(db,u["id"],action+" · compte "+str(target))
    return True


@app.get("/api/family")
def family(u=Depends(user)):
    uid=u["id"]
    with database(False) as db:
        mine=[dict(r) for r in db.execute("SELECT id,label,accepted FROM relatives WHERE owner=?",(uid,))]
        for r in mine:
            r["docs"]=[d[0] for d in db.execute("SELECT doc FROM permissions WHERE relative=?",(r["id"],))]
        incoming=[dict(r) for r in db.execute("""SELECT relatives.id,email,accepted FROM relatives
            JOIN users ON owner=users.id WHERE member=?""",(uid,))]
        for r in incoming:
            r["docs"]=[dict(d) for d in db.execute("""SELECT d.id,d.name,d.ext FROM docs d
                JOIN permissions p ON d.id=p.doc JOIN relatives r ON r.id=p.relative
                WHERE r.id=? AND d.uid=r.owner AND r.accepted AND d.trash=0""",(r["id"],))]
        return dict(mine=mine,incoming=incoming)


@app.post("/api/family")
def invite(data:dict,u=Depends(user)):
    uid=u["id"]
    with database() as db:
        target=db.execute("SELECT id FROM users WHERE code=?",(str(data.get("code")),)).fetchone()
        check(target and target[0]!=uid,"Code du bénéficiaire incorrect")
        check(db.execute("SELECT count(*) FROM relatives WHERE owner=?",(uid,)).fetchone()[0]<10,"Limite de 10 bénéficiaires")
        cur=db.execute("INSERT OR IGNORE INTO relatives(owner,member,label) VALUES(?,?,?)",
                       (uid,target[0],clean(data.get("label"))))
        check(cur.rowcount,"Invitation déjà envoyée",409)
        log(db,uid,"Invitation familiale envoyée")
        return cur.lastrowid


@app.post("/api/family/{i}/{action}")
def manage_family(i:int,action:str,data:dict,u=Depends(user)):
    uid=u["id"]
    with database() as db:
        r=db.execute("SELECT * FROM relatives WHERE id=? AND (owner=? OR member=?)",(i,uid,uid)).fetchone()
        check(r,"Lien familial inconnu",404)
        if action=="accept":
            check(uid==r["member"],"Seul le bénéficiaire peut accepter",403)
            db.execute("UPDATE relatives SET accepted=1 WHERE id=?",(i,))
        elif action=="remove":
            db.execute("DELETE FROM relatives WHERE id=?",(i,))
        else:
            check(uid==r["owner"] and r["accepted"] and action in ("grant","revoke"),"Non autorisé",403)
            doc=active(db,u,data.get("doc"))
            if action=="grant":
                db.execute("INSERT OR IGNORE INTO permissions VALUES(?,?)",(i,doc["id"]))
            else:
                db.execute("DELETE FROM permissions WHERE relative=? AND doc=?",(i,doc["id"]))
        log(db,r["owner"],"Famille · "+action+" · "+r["label"])
    return True


@app.get("/api/family/file/{i}")
def family_file(i:int,u=Depends(user)):
    with database() as db:
        doc=db.execute("""SELECT d.* FROM docs d JOIN permissions p ON p.doc=d.id
             JOIN relatives r ON p.relative=r.id WHERE d.id=? AND d.uid=r.owner
             AND r.member=? AND r.accepted=1 AND d.trash=0""",(i,u["id"])).fetchone()
        check(doc,"Fichier indisponible",404)
        log(db,doc["uid"],"Accès familial · "+doc["name"])
        return download(db,doc)


@app.get("/api/partners")
def partners(u=Depends(user)):
    with database(False) as db:
        enabled=privileged(db,u)[1]
        directory=[dict(r) for r in db.execute("""SELECT id,email FROM users JOIN partner_access p ON p.uid=id
                  JOIN verified v ON v.uid=id JOIN factors f ON f.uid=id WHERE enabled AND id<>?""",(u["id"],))]
        mine=[dict(r) for r in db.execute("""SELECT m.id,email,cat,accepted FROM mandates m
                  JOIN users ON users.id=m.partner WHERE owner=?""",(u["id"],))]
        requests=[dict(r) for r in db.execute("""SELECT m.id,email,cat,accepted FROM mandates m
                  JOIN users ON users.id=m.owner WHERE partner=?""",(u["id"],))] if enabled else []
        history=[dict(r) for r in db.execute("""SELECT t.ref,t.name,t.sent,t.mandate FROM transmissions t
                  JOIN mandates m ON m.id=t.mandate WHERE partner=? ORDER BY sent DESC LIMIT 100""",
                  (u["id"],))] if enabled else []
        return dict(directory=directory,mine=mine,requests=requests,history=history)


@app.post("/api/partners")
def mandate(data:dict,u=Depends(user)):
    from core import categories
    target=data.get("partner")
    check(data.get("consent") is True and data.get("cat") in categories,"Consentement et catégorie requis")
    with database() as db:
        partner=db.execute("SELECT * FROM users WHERE id=?",(target,)).fetchone()
        check(partner and partner["id"]!=u["id"] and privileged(db,partner)[1],"Organisme indisponible")
        cur=db.execute("INSERT OR IGNORE INTO mandates(owner,partner,cat) VALUES(?,?,?)",
                       (u["id"],partner["id"],data["cat"]))
        check(cur.rowcount,"Mandat déjà existant",409)
        log(db,u["id"],"Autorisation de dépôt · "+partner["email"])
        return cur.lastrowid


@app.post("/api/partners/{i}/{action}")
async def handle_mandate(i:int,action:str,req:Request,u=Depends(user)):
    raw=await req.body() if action=="deposit" else None
    def execute():
        with database() as db:
            row=db.execute("SELECT * FROM mandates WHERE id=?",(i,)).fetchone()
            check(row and u["id"] in (row["partner"],row["owner"]),"Mandat inconnu",404)
            if action=="remove":
                db.execute("DELETE FROM mandates WHERE id=?",(i,))
            else:
                check(u["id"]==row["partner"] and privileged(db,u)[1],"Accès partenaire requis",403)
                if action=="accept":
                    db.execute("UPDATE mandates SET accepted=1 WHERE id=?",(i,))
                elif action=="deposit":
                    check(row["accepted"],"Mandat non accepté",403)
                    ref=clean(unquote(req.headers.get("x-reference","")))
                    name=clean(unquote(req.headers.get("x-filename","")))
                    fingerprint=hashlib.sha256(raw).hexdigest()
                    old=db.execute("SELECT digest FROM transmissions WHERE mandate=? AND ref=?",(i,ref)).fetchone()
                    if old:
                        check(old[0]==fingerprint,"Référence déjà utilisée pour une autre pièce",409)
                        return True
                    put(db,row["owner"],name,(row["cat"],u["email"],""),detect_format(raw),raw)
                    db.execute("INSERT INTO transmissions VALUES(?,?,?,?,?)",(i,ref,name,now(),fingerprint))
                else:
                    raise HTTPException(404)
            log(db,row["owner"],"Mandat partenaire · "+action)
            log(db,row["partner"],"Mandat "+str(i)+" · "+action)
        return True
    return await run_in_threadpool(execute)
