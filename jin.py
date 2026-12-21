"""Projection minimale du contrat jin-clean-extraction-v3, sans feedback."""
import os
from fastapi import Depends, HTTPException
from core import app, database, check, user, read, log
from commercial import active, throttle
import providers


def project(result,expected):
    check(isinstance(result,dict) and result.get("schema_version")=="jin-clean-extraction-v3",
          "Contrat JIN non reconnu",502)
    doc=result.get("document") or {}
    check(isinstance(doc,dict) and (not doc.get("sha256") or doc["sha256"]==expected),
          "Empreinte JIN différente du fichier",502)
    fields={}
    def add(label,value):
        if isinstance(value,dict):
            value=value.get("value")
        if type(value) in (str,int,float) and str(value).strip():
            fields[label]=str(value)[:180]
    add("Type",doc.get("type"))
    for name,pairs in [
        ("order",{"customer_order_number":"Commande","contract_number":"Contrat","order_date":"Date de commande",
                  "currency":"Devise","requested_delivery_date":"Livraison demandée"}),
        ("quotation",{"number":"Devis","date":"Date du devis","valid_until":"Validité du devis"})]:
        obj=result.get(name)
        if not isinstance(obj,dict):
            continue
        for key,label in pairs.items():
            add(label,obj.get(key))
        totals=obj.get("totals")
        if isinstance(totals,dict):
            for key,value in list(totals.items())[:8]:
                add(("Commande" if name=="order" else "Devis")+" · "+str(key)[:40],value)
    quality=result.get("quality")
    if isinstance(quality,dict):
        add("Décision JIN",quality.get("decision"))
    return fields


@app.post("/api/jin/{i}")
def extract(i:int,data:dict,u=Depends(user)):
    throttle("jin/"+str(u["id"]))
    check(data.get("consent") is True,"Accord requis")
    url=os.getenv("JIN_URL","").rstrip("/")
    token=os.getenv("JIN_EXTRACT_TOKEN","")
    check(url.startswith("https://") and token,"JIN non configuré",503)
    with database(False) as db:
        doc=active(db,u,i)
        check(doc["ext"]=="pdf","PDF requis")
        raw=read(db,doc)
    response=providers.request("POST",url+"/api/extract",params={"view":"clean"},
        headers={"Authorization":"Bearer "+token},files={"file":("document.pdf",raw,"application/pdf")})
    try:
        fields=project(response.json(),doc["hash"])
    except ValueError as exc:
        raise HTTPException(502,"Réponse JIN illisible") from exc
    with database() as db:
        log(db,u["id"],"Analyse JIN demandée · "+str(i))
    return fields
