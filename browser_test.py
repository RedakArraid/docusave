from playwright.sync_api import sync_playwright
import secrets,io
import base64,time,security
from PIL import Image
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True)
    p=browser.new_page()
    p.set_default_timeout(12000)
    errors=[]
    p.on('pageerror',lambda e: errors.append(str(e)))
    p.on('console',lambda msg: print(msg.text[:160]))
    p.goto('http://127.0.0.1:8765')
    def click(text):
        p.get_by_text(text,exact=True).first.click()
    click('Créer un compte')
    email=secrets.token_hex(4)+'@example.org'
    pw_value=secrets.token_hex(14)
    p.fill('[name=email]',email)
    p.fill('[name=password]',pw_value)
    click('Créer mon compte')
    click('Ajouter un document')
    f=io.BytesIO()
    Image.new('RGB',(30,30),'blue').save(f,'PNG')
    p.set_input_files('[name=files]',dict(name='Été.png',mimeType='image/png',buffer=f.getvalue()))
    click('Importer')
    p.locator('.title').first.click()
    click('Créer un lien')
    click('Générer le lien')
    url=p.locator('#link').input_value()
    p.locator('dialog button').first.click()
    p.set_viewport_size(dict(width=375,height=810))
    assert p.evaluate('document.documentElement.scrollWidth')<=375
    p.locator('header .mobile').click()
    click('Mes documents')
    p.fill('#search','été')
    assert p.locator('.title').count()==1
    guest=browser.new_page()
    guest.goto(url)
    with guest.expect_download(timeout=5000) as item:
        guest.get_by_text('Télécharger').click()
    assert item.value.suggested_filename=='Été.png'
    assert item.value.path().read_bytes()==f.getvalue()
    p.set_viewport_size(dict(width=1280,height=900))
    click('Famille')
    click('Inviter une personne')
    p.locator('dialog [name=label]').wait_for()
    p.locator('dialog button').first.click()
    click('Organismes')
    p.get_by_text('Mes autorisations',exact=True).wait_for()
    click('Abonnements')
    p.get_by_text('Mon abonnement',exact=True).wait_for()
    click('Collecte automatique')
    click('Ajouter une source')
    p.fill('dialog [name=label]','Factures test')
    p.check('dialog [name=consent]')
    click('Activer la collecte')
    p.get_by_text('Clé de dépôt',exact=True).wait_for()
    assert len(p.locator('#link').input_value())==48
    p.locator('dialog button').first.click()
    click('Suspendre')
    click('Reprendre')
    p.get_by_text('Suspendre',exact=True).wait_for()
    click('Mon compte')
    click('Activer')
    p.fill('dialog [name=current]',pw_value)
    click('Configurer')
    key=base64.b32decode(p.locator('dialog code').inner_text())
    p.fill('dialog [name=current]',pw_value)
    p.fill('dialog [name=otp]',security.step_code(key,int(time.time())//30))
    click('Activer la protection')
    codes=p.locator('dialog pre').inner_text().splitlines()
    assert len(codes)==8
    click('J’ai enregistré mes codes')
    click('Déconnexion')
    p.fill('[name=email]',email)
    p.fill('[name=password]',pw_value)
    p.fill('[name=otp]',codes[0])
    click('Se connecter')
    click('Signatures et archives')
    with p.expect_download() as report:
        click('Exporter mon rapport signé')
    assert report.value.suggested_filename=='audit-docusave.json'
    assert not errors, errors
    print('Browser OK')
    browser.close()
