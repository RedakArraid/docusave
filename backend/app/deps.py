from __future__ import annotations

import uuid
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.crypto import Ed25519Signer, KeyRing, decode_access_token
from app.db import get_db
from app.models import User, UserSession
from app.redis_client import is_session_revoked


@lru_cache(maxsize=1)
def get_jwt_secret() -> str:
    return get_settings().resolve_jwt_secret()


@lru_cache(maxsize=1)
def get_keyring() -> KeyRing:
    active_ver, keys = get_settings().resolve_kek_ring()
    return KeyRing(active_ver, keys)


@lru_cache(maxsize=1)
def get_signer() -> Ed25519Signer:
    return Ed25519Signer(get_settings().resolve_ed25519_seed())


def client_ip(req: Request) -> str:
    forwarded = req.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return (req.client.host if req.client else "")[:64]


async def get_current_session_and_user(
    req: Request,
    db: AsyncSession = Depends(get_db),
) -> tuple[UserSession, User]:
    auth_header = req.headers.get("authorization", "")
    token = ""
    used_cookie = False
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
    else:
        token = req.cookies.get("ds_access", "")
        used_cookie = bool(token)

    if not token:
        raise HTTPException(status_code=401, detail="Connexion requise")

    # CSRF protection for cookie-authenticated mutating requests
    if used_cookie and req.method not in ("GET", "HEAD", "OPTIONS"):
        if req.headers.get("x-secupapper") != "1":
            raise HTTPException(status_code=403, detail="En-tête CSRF manquant")

    try:
        payload = decode_access_token(get_jwt_secret(), token)
        user_id = uuid.UUID(payload["sub"])
        session_id = uuid.UUID(payload["sid"])
    except (jwt.PyJWTError, ValueError, KeyError):
        raise HTTPException(status_code=401, detail="Session expirée ou invalide")

    if await is_session_revoked(str(session_id)):
        raise HTTPException(status_code=401, detail="Session révoquée")

    sess = (
        await db.execute(
            select(UserSession).where(
                UserSession.id == session_id,
                UserSession.user_id == user_id,
                UserSession.revoked_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if not sess:
        raise HTTPException(status_code=401, detail="Session invalide")

    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=401, detail="Compte introuvable")

    return sess, user


async def get_current_user(
    pair: tuple[UserSession, User] = Depends(get_current_session_and_user),
) -> User:
    return pair[1]
