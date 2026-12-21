from playwright.sync_api import sync_playwright
import secrets,io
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
    p.fill('[name=email]',secrets.token_hex(4)+'@example.org')
    p.fill('[name=password]',secrets.token_hex(14))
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
    assert not errors, errors
    print('Browser OK')
    browser.close()
