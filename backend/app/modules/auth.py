from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import record_audit
from app.config import get_settings
from app.crypto import (
    create_access_token,
    generate_backup_codes,
    generate_opaque_token,
    hash_password,
    sha256_hex,
    totp_generate_secret,
    totp_uri,
    totp_verify,
    verify_password,
)
from app.db import get_db
from app.deps import client_ip, get_current_session_and_user, get_current_user, get_jwt_secret, get_keyring
from app.mailer import send_verification_email
from app.markets import get_market, quota_bytes_for_plan, validate_phone
from app.models import (
    BackupCode,
    Delivery,
    Document,
    EmailToken,
    Folder,
    Organization,
    OrgMember,
    Subscription,
    User,
    UserSession,
    utcnow,
)
from app.redis_client import mark_session_revoked, rate_limit

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=12, max_length=256)
    full_name: str = Field(default="", max_length=120)
    phone: str | None = None
    market_code: str = Field(default="CI", max_length=2)
    account_type: str = Field(default="employee", pattern="^(employee|hr)$")
    organization_name: str = Field(default="", max_length=140)
    client_kind: str = Field(default="web", pattern="^(web|mobile)$")


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)
    otp: str = Field(default="", max_length=16)
    client_kind: str = Field(default="web", pattern="^(web|mobile)$")


class RefreshRequest(BaseModel):
    refresh_token: str | None = None


class VerifyEmailRequest(BaseModel):
    token: str = Field(min_length=10, max_length=256)


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=12, max_length=256)
    otp: str = ""


class TotpEnableRequest(BaseModel):
    code: str = Field(min_length=6, max_length=8)


class TotpDisableRequest(BaseModel):
    password: str
    code: str


def _set_auth_cookies(response: Response, access_token: str, refresh_token: str) -> None:
    s = get_settings()
    response.set_cookie(
        "ds_access",
        access_token,
        httponly=True,
        secure=s.cookie_secure,
        samesite="lax",
        max_age=s.access_token_ttl_seconds,
        path="/",
    )
    response.set_cookie(
        "ds_refresh",
        refresh_token,
        httponly=True,
        secure=s.cookie_secure,
        samesite="strict",
        max_age=s.refresh_token_ttl_seconds,
        path="/api/v1/auth",
    )


def _clear_auth_cookies(response: Response) -> None:
    response.delete_cookie("ds_access", path="/")
    response.delete_cookie("ds_refresh", path="/api/v1/auth")


async def _issue_session_tokens(
    db: AsyncSession,
    user: User,
    req: Request,
    response: Response,
    client_kind: str,
) -> dict:
    s = get_settings()
    refresh_token = generate_opaque_token(32)
    sess = UserSession(
        user_id=user.id,
        refresh_token_hash=sha256_hex(refresh_token),
        client_kind=client_kind,
        user_agent=req.headers.get("user-agent", "")[:255],
        ip_address=client_ip(req),
        expires_at=utcnow() + timedelta(seconds=s.refresh_token_ttl_seconds),
    )
    db.add(sess)
    await db.flush()
    access_token = create_access_token(
        get_jwt_secret(),
        user.id,
        sess.id,
        user.email,
        user.market_code,
        ttl_seconds=s.access_token_ttl_seconds,
    )
    _set_auth_cookies(response, access_token, refresh_token)
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "expires_in": s.access_token_ttl_seconds,
        "session_id": str(sess.id),
    }


async def _verify_second_factor(db: AsyncSession, user: User, otp: str) -> None:
    if not user.totp_enabled:
        return
    if not otp:
        raise HTTPException(status_code=403, detail="Code de double authentification requis")
    secret = get_keyring().decrypt_secret(user.totp_secret_enc or "", f"totp:{user.id}".encode())
    step = totp_verify(secret, otp, last_step=user.totp_last_step)
    if step is not None:
        user.totp_last_step = step
        return
    code_hash = sha256_hex(otp.strip().upper())
    backup = (
        await db.execute(
            select(BackupCode).where(
                BackupCode.user_id == user.id,
                BackupCode.code_hash == code_hash,
                BackupCode.used_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if backup:
        backup.used_at = utcnow()
        return
    raise HTTPException(status_code=403, detail="Code TOTP ou de secours invalide")


async def _create_and_send_email_token(db: AsyncSession, user: User, tasks: BackgroundTasks) -> str:
    raw = generate_opaque_token(24)
    await db.execute(
        delete(EmailToken).where(EmailToken.user_id == user.id, EmailToken.purpose == "verify_email")
    )
    db.add(
        EmailToken(
            user_id=user.id,
            token_hash=sha256_hex(raw),
            purpose="verify_email",
            expires_at=utcnow() + timedelta(hours=24),
        )
    )
    tasks.add_task(send_verification_email, user.email, raw)
    return raw


async def _build_user_payload(db: AsyncSession, user: User) -> dict:
    s = get_settings()
    sub = (await db.execute(select(Subscription).where(Subscription.user_id == user.id))).scalar_one_or_none()
    active_plan = "Gratuit"
    plan_expires = None
    if sub and (sub.expires_at is None or sub.expires_at > utcnow()):
        active_plan = sub.plan_name
        plan_expires = sub.expires_at.isoformat() if sub.expires_at else None

    quota_bytes = quota_bytes_for_plan(user.market_code, active_plan, s.default_quota_mb)
    used_bytes = (
        await db.execute(
            select(func.coalesce(func.sum(Document.size_bytes), 0)).where(Document.user_id == user.id)
        )
    ).scalar_one()

    orgs_rows = (
        await db.execute(
            select(Organization.id, Organization.name, Organization.market_code, OrgMember.role)
            .join(OrgMember, OrgMember.org_id == Organization.id)
            .where(OrgMember.user_id == user.id)
        )
    ).all()

    pending_acks = (
        await db.execute(
            select(func.count(Delivery.id)).where(
                Delivery.recipient_user_id == user.id,
                Delivery.acknowledged_at.is_(None),
            )
        )
    ).scalar_one()

    return {
        "id": str(user.id),
        "email": user.email,
        "full_name": user.full_name,
        "phone": user.phone,
        "market_code": user.market_code,
        "market": get_market(user.market_code),
        "reception_code": user.reception_code,
        "email_verified": user.email_verified,
        "totp_enabled": user.totp_enabled,
        "account_type": user.account_type,
        "pending_acks": int(pending_acks),
        "is_admin": user.is_admin,
        "plan": active_plan,
        "plan_expires_at": plan_expires,
        "quota_bytes": quota_bytes,
        "used_bytes": int(used_bytes),
        "organizations": [
            {"id": str(r.id), "name": r.name, "market_code": r.market_code, "role": r.role}
            for r in orgs_rows
        ],
        "created_at": user.created_at.isoformat(),
    }


@router.post("/register", status_code=201)
async def register(
    body: RegisterRequest,
    req: Request,
    response: Response,
    tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    ip = client_ip(req)
    if not await rate_limit(f"reg:{ip}", 20, 300):
        raise HTTPException(status_code=429, detail="Trop de tentatives. Réessayez dans 5 minutes.")

    market_code = body.market_code.strip().upper()
    try:
        market = get_market(market_code)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    phone_norm = None
    if body.phone and body.phone.strip():
        try:
            phone_norm = validate_phone(market_code, body.phone)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    email = body.email.lower().strip()
    existing = (await db.execute(select(User.id).where(User.email == email))).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail="Cette adresse e-mail est déjà utilisée.")

    admin_list = {e.strip().lower() for e in get_settings().admin_emails.split(",") if e.strip()}
    user = User(
        email=email,
        password_hash=hash_password(body.password),
        full_name=body.full_name.strip(),
        phone=phone_norm,
        market_code=market_code,
        account_type=body.account_type,
        is_admin=email in admin_list,
        reception_code=generate_opaque_token(16),
    )
    db.add(user)
    await db.flush()

    if body.account_type == "hr" and body.organization_name.strip():
        org = Organization(
            name=body.organization_name.strip(),
            market_code=market_code,
        )
        db.add(org)
        await db.flush()
        db.add(OrgMember(org_id=org.id, user_id=user.id, role="owner"))

    for cat in market["categories"]:
        db.add(Folder(user_id=user.id, name=cat, is_system=True))
    db.add(Subscription(user_id=user.id, market_code=market_code, plan_name="Gratuit"))

    await _create_and_send_email_token(db, user, tasks)
    tokens = await _issue_session_tokens(db, user, req, response, body.client_kind)
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="auth.register",
        resource_type="user",
        resource_id=str(user.id),
        ip_address=ip,
        metadata={"market": market_code, "account_type": body.account_type},
    )
    await db.commit()
    return {**tokens, "user": await _build_user_payload(db, user)}


@router.post("/login")
async def login(
    body: LoginRequest,
    req: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    ip = client_ip(req)
    email = body.email.lower().strip()
    if not await rate_limit(f"login:{ip}", 30, 300) or not await rate_limit(f"login-email:{sha256_hex(email)}", 15, 300):
        raise HTTPException(status_code=429, detail="Trop de tentatives. Réessayez dans 5 minutes.")

    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=403, detail="Identifiants incorrects")

    await _verify_second_factor(db, user, body.otp)
    tokens = await _issue_session_tokens(db, user, req, response, body.client_kind)
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="auth.login",
        resource_type="user",
        resource_id=str(user.id),
        ip_address=ip,
        metadata={"client_kind": body.client_kind},
    )
    await db.commit()
    return {**tokens, "user": await _build_user_payload(db, user)}


@router.post("/refresh")
async def refresh(
    body: RefreshRequest,
    req: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    raw_refresh = body.refresh_token or req.cookies.get("ds_refresh", "")
    if not raw_refresh:
        raise HTTPException(status_code=401, detail="Refresh token manquant")

    token_hash = sha256_hex(raw_refresh)
    sess = (
        await db.execute(select(UserSession).where(UserSession.refresh_token_hash == token_hash))
    ).scalar_one_or_none()

    if not sess:
        # Reuse detection: if an already-rotated refresh token is replayed, revoke all user sessions
        reused = (
            await db.execute(select(UserSession).where(UserSession.previous_refresh_hash == token_hash))
        ).scalar_one_or_none()
        if reused:
            active_sessions = (
                await db.execute(
                    select(UserSession).where(UserSession.user_id == reused.user_id, UserSession.revoked_at.is_(None))
                )
            ).scalars().all()
            now_ts = utcnow()
            for s_row in active_sessions:
                s_row.revoked_at = now_ts
                await mark_session_revoked(str(s_row.id))
            await record_audit(
                db,
                user_id=reused.user_id,
                actor_email="",
                action="auth.refresh_reuse_detected",
                resource_type="session",
                resource_id=str(reused.id),
                ip_address=client_ip(req),
            )
            await db.commit()
            _clear_auth_cookies(response)
        raise HTTPException(status_code=401, detail="Refresh token invalide ou réutilisé")

    if sess.revoked_at is not None or sess.expires_at <= utcnow():
        _clear_auth_cookies(response)
        raise HTTPException(status_code=401, detail="Session expirée ou révoquée")

    user = (await db.execute(select(User).where(User.id == sess.user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=401, detail="Compte introuvable")

    s = get_settings()
    new_refresh = generate_opaque_token(32)
    sess.previous_refresh_hash = sess.refresh_token_hash
    sess.refresh_token_hash = sha256_hex(new_refresh)
    sess.last_used_at = utcnow()
    sess.expires_at = utcnow() + timedelta(seconds=s.refresh_token_ttl_seconds)
    access_token = create_access_token(
        get_jwt_secret(),
        user.id,
        sess.id,
        user.email,
        user.market_code,
        ttl_seconds=s.access_token_ttl_seconds,
    )
    await db.commit()
    _set_auth_cookies(response, access_token, new_refresh)
    return {
        "access_token": access_token,
        "refresh_token": new_refresh,
        "token_type": "bearer",
        "expires_in": s.access_token_ttl_seconds,
        "session_id": str(sess.id),
    }


@router.post("/logout")
async def logout(
    response: Response,
    pair: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: AsyncSession = Depends(get_db),
):
    sess, user = pair
    sess.revoked_at = utcnow()
    await mark_session_revoked(str(sess.id))
    await record_audit(db, user_id=user.id, actor_email=user.email, action="auth.logout", resource_type="session", resource_id=str(sess.id))
    await db.commit()
    _clear_auth_cookies(response)
    return {"ok": True}


@router.post("/logout-all")
async def logout_all(
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    sessions = (
        await db.execute(select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None)))
    ).scalars().all()
    now_ts = utcnow()
    for sess in sessions:
        sess.revoked_at = now_ts
        await mark_session_revoked(str(sess.id))
    await record_audit(db, user_id=user.id, actor_email=user.email, action="auth.logout_all")
    await db.commit()
    _clear_auth_cookies(response)
    return {"ok": True, "revoked": len(sessions)}


@router.get("/me")
async def me(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await _build_user_payload(db, user)


@router.post("/request-verify")
async def request_verify(
    tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if user.email_verified:
        return {"ok": True, "already_verified": True}
    await _create_and_send_email_token(db, user, tasks)
    await db.commit()
    return {"ok": True}


@router.post("/verify-email")
async def verify_email(body: VerifyEmailRequest, db: AsyncSession = Depends(get_db)):
    tok = (
        await db.execute(
            select(EmailToken).where(
                EmailToken.token_hash == sha256_hex(body.token.strip()),
                EmailToken.purpose == "verify_email",
                EmailToken.used_at.is_(None),
                EmailToken.expires_at > utcnow(),
            )
        )
    ).scalar_one_or_none()
    if not tok:
        raise HTTPException(status_code=400, detail="Jeton de vérification invalide ou expiré")
    user = (await db.execute(select(User).where(User.id == tok.user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="Compte introuvable")
    tok.used_at = utcnow()
    user.email_verified = True
    await record_audit(db, user_id=user.id, actor_email=user.email, action="auth.email_verified")
    await db.commit()
    return {"ok": True, "email": user.email}


@router.post("/change-password")
async def change_password(
    body: ChangePasswordRequest,
    pair: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: AsyncSession = Depends(get_db),
):
    current_sess, user = pair
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=403, detail="Mot de passe actuel incorrect")
    await _verify_second_factor(db, user, body.otp)
    user.password_hash = hash_password(body.new_password)
    others = (
        await db.execute(
            select(UserSession).where(
                UserSession.user_id == user.id,
                UserSession.id != current_sess.id,
                UserSession.revoked_at.is_(None),
            )
        )
    ).scalars().all()
    for sess in others:
        sess.revoked_at = utcnow()
        await mark_session_revoked(str(sess.id))
    await record_audit(db, user_id=user.id, actor_email=user.email, action="auth.password_changed")
    await db.commit()
    return {"ok": True}


@router.get("/sessions")
async def list_sessions(
    pair: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: AsyncSession = Depends(get_db),
):
    current_sess, user = pair
    rows = (
        await db.execute(
            select(UserSession)
            .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
            .order_by(UserSession.last_used_at.desc())
        )
    ).scalars().all()
    return [
        {
            "id": str(r.id),
            "client_kind": r.client_kind,
            "user_agent": r.user_agent,
            "ip_address": r.ip_address,
            "created_at": r.created_at.isoformat(),
            "last_used_at": r.last_used_at.isoformat(),
            "current": r.id == current_sess.id,
        }
        for r in rows
    ]


@router.delete("/sessions/{session_id}")
async def revoke_session(
    session_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    sess = (
        await db.execute(
            select(UserSession).where(UserSession.id == session_id, UserSession.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not sess:
        raise HTTPException(status_code=404, detail="Session introuvable")
    sess.revoked_at = utcnow()
    await mark_session_revoked(str(sess.id))
    await record_audit(db, user_id=user.id, actor_email=user.email, action="auth.session_revoked", resource_id=str(sess.id))
    await db.commit()
    return {"ok": True}


@router.post("/totp/setup")
async def totp_setup(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if user.totp_enabled:
        raise HTTPException(status_code=409, detail="La double authentification est déjà activée")
    secret = totp_generate_secret()
    user.totp_secret_enc = get_keyring().encrypt_secret(secret, f"totp:{user.id}".encode())
    await db.commit()
    return {"secret": secret, "otpauth_uri": totp_uri(secret, user.email)}


@router.post("/totp/enable")
async def totp_enable(body: TotpEnableRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if not user.totp_secret_enc:
        raise HTTPException(status_code=400, detail="Lancez d'abord la configuration TOTP")
    secret = get_keyring().decrypt_secret(user.totp_secret_enc, f"totp:{user.id}".encode())
    step = totp_verify(secret, body.code)
    if step is None:
        raise HTTPException(status_code=400, detail="Code TOTP invalide")
    user.totp_enabled = True
    user.totp_last_step = step
    await db.execute(delete(BackupCode).where(BackupCode.user_id == user.id))
    codes = generate_backup_codes(8)
    for c in codes:
        db.add(BackupCode(user_id=user.id, code_hash=sha256_hex(c)))
    await record_audit(db, user_id=user.id, actor_email=user.email, action="auth.totp_enabled")
    await db.commit()
    return {"ok": True, "backup_codes": codes}


@router.post("/totp/disable")
async def totp_disable(body: TotpDisableRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=403, detail="Mot de passe incorrect")
    await _verify_second_factor(db, user, body.code)
    user.totp_enabled = False
    user.totp_secret_enc = None
    user.totp_last_step = None
    await db.execute(delete(BackupCode).where(BackupCode.user_id == user.id))
    await record_audit(db, user_id=user.id, actor_email=user.email, action="auth.totp_disabled")
    await db.commit()
    return {"ok": True}


@router.post("/rotate-code")
async def rotate_code(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    user.reception_code = generate_opaque_token(16)
    await record_audit(db, user_id=user.id, actor_email=user.email, action="auth.reception_code_rotated")
    await db.commit()
    return {"reception_code": user.reception_code}
