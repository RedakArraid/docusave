from __future__ import annotations

import logging
from email.message import EmailMessage

import aiosmtplib

from app.config import get_settings

logger = logging.getLogger("secupapper.mailer")


def _email_brand_header() -> str:
    svg = (
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' width='28' height='28' fill='none' style='display:block'>"
        "<polygon points='32.55,16.08 50,6 67.45,16.08 67.45,36.23' fill='#4338CA' transform='rotate(0 50 50)'/>"
        "<polygon points='32.55,16.08 50,6 67.45,16.08 67.45,36.23' fill='#0F766E' transform='rotate(60 50 50)'/>"
        "<polygon points='32.55,16.08 50,6 67.45,16.08 67.45,36.23' fill='#4338CA' transform='rotate(120 50 50)'/>"
        "<polygon points='32.55,16.08 50,6 67.45,16.08 67.45,36.23' fill='#0F766E' transform='rotate(180 50 50)'/>"
        "<polygon points='32.55,16.08 50,6 67.45,16.08 67.45,36.23' fill='#4338CA' transform='rotate(240 50 50)'/>"
        "<polygon points='32.55,16.08 50,6 67.45,16.08 67.45,36.23' fill='#0F766E' transform='rotate(300 50 50)'/>"
        "</svg>"
    )
    return (
        "<div style='display:flex;align-items:center;gap:10px;margin-bottom:20px;padding-bottom:16px;border-bottom:1px solid #e2e8f0'>"
        f"{svg}"
        "<span style='color:#0f172a;font-size:18px;font-weight:700;letter-spacing:-0.02em'>Secupapper</span>"
        "</div>"
    )


async def send_email(to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    s = get_settings()
    if not s.smtp_host:
        logger.warning("SMTP_HOST not configured; skipping email to %s", to_email)
        return False
    msg = EmailMessage()
    msg["From"] = s.smtp_from
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")
    try:
        kwargs = dict(hostname=s.smtp_host, port=s.smtp_port, start_tls=s.smtp_tls, timeout=15)
        if s.smtp_user and s.smtp_password:
            kwargs["username"] = s.smtp_user
            kwargs["password"] = s.smtp_password
        await aiosmtplib.send(msg, **kwargs)
        return True
    except Exception as exc:
        logger.error("Failed to send email to %s: %s", to_email, exc)
        return False


async def send_verification_email(to_email: str, token: str) -> bool:
    url = f"{get_settings().public_url.rstrip('/')}/?verify={token}"
    subject = "Vérifiez votre adresse e-mail — Secupapper"
    text = (
        f"Bonjour,\n\n"
        f"Confirmez votre adresse e-mail sur Secupapper avec ce jeton ou ce lien :\n"
        f"{url}\n\n"
        f"Jeton : {token}\n\n"
        f"Si vous n'êtes pas à l'origine de cette demande, ignorez ce message."
    )
    html = (
        f"<div style='font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px'>"
        f"{_email_brand_header()}"
        f"<h2 style='color:#0f172a'>Bienvenue sur Secupapper</h2>"
        f"<p style='color:#334155'>Confirmez votre adresse e-mail pour activer toutes les fonctions de votre coffre-fort.</p>"
        f"<p style='margin:24px 0'><a href='{url}' style='background:#0f766e;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600'>Confirmer mon e-mail</a></p>"
        f"<p style='color:#64748b;font-size:13px'>Jeton de vérification : <code>{token}</code></p>"
        f"</div>"
    )
    return await send_email(to_email, subject, html, text)


async def send_delivery_notification(to_email: str, doc_name: str, org_name: str) -> bool:
    url = get_settings().public_url.rstrip("/")
    subject = f"Nouveau document reçu de {org_name} — Secupapper"
    text = (
        f"Bonjour,\n\n"
        f"Un nouveau document « {doc_name} » a été déposé dans votre coffre-fort Secupapper par {org_name}.\n"
        f"Consultez-le sur : {url}\n"
    )
    html = (
        f"<div style='font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px'>"
        f"{_email_brand_header()}"
        f"<h2 style='color:#0f172a'>Nouveau document reçu</h2>"
        f"<p style='color:#334155'><strong>{org_name}</strong> a déposé <strong>{doc_name}</strong> dans votre coffre-fort chiffré.</p>"
        f"<p style='margin:24px 0'><a href='{url}' style='background:#0f766e;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600'>Ouvrir mon coffre</a></p>"
        f"</div>"
    )
    return await send_email(to_email, subject, html, text)


async def send_org_invite_email(
    to_email: str,
    org_name: str,
    employee_name: str,
    invite_code: str,
    invite_token: str,
) -> bool:
    url = f"{get_settings().public_url.rstrip('/')}/invite/{invite_token}"
    greeting = f"Bonjour {employee_name}," if employee_name.strip() else "Bonjour,"
    subject = f"{org_name} vous invite sur Secupapper (code {invite_code})"
    text = (
        f"{greeting}\n\n"
        f"{org_name} vous invite à relier votre coffre-fort Secupapper pour recevoir automatiquement "
        f"vos bulletins de paie et documents RH.\n\n"
        f"Lien direct d'invitation :\n{url}\n\n"
        f"Code d'invitation : {invite_code}\n\n"
        f"Si vous avez déjà un compte Secupapper, vous pouvez aussi saisir ce code dans l'onglet Réceptions.\n"
    )
    html = (
        f"<div style='font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px'>"
        f"{_email_brand_header()}"
        f"<h2 style='color:#0f172a'>{org_name} vous invite sur Secupapper</h2>"
        f"<p style='color:#334155'>{greeting}</p>"
        f"<p style='color:#334155'>Reliez votre espace personnel à <strong>{org_name}</strong> pour recevoir automatiquement vos bulletins de paie et documents RH.</p>"
        f"<p style='margin:24px 0'><a href='{url}' style='background:#4338ca;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600'>Accepter et relier mon compte</a></p>"
        f"<p style='color:#475569;font-size:14px'>Code d’invitation : <strong style='font-family:monospace;background:#f1f5f9;padding:4px 8px;border-radius:6px'>{invite_code}</strong></p>"
        f"<p style='color:#64748b;font-size:12px'>Vous avez déjà un compte ? Saisissez ce code dans l’onglet <strong>Réceptions</strong>.</p>"
        f"</div>"
    )
    return await send_email(to_email, subject, html, text)
