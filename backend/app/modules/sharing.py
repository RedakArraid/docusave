from __future__ import annotations

import uuid
from datetime import timedelta
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import record_audit
from app.crypto import generate_opaque_token, hash_password, sha256_hex, verify_password
from app.db import get_db
from app.deps import client_ip, get_current_user, get_keyring
from app.models import Delivery, Document, Share, User, utcnow
from app.modules.vault import decrypt_document_bytes, queue_document_ingest
from app.redis_client import rate_limit

router = APIRouter(prefix="/api/v1", tags=["sharing"])


class CreateShareRequest(BaseModel):
    document_id: uuid.UUID
    expires_days: int = Field(default=7, ge=1, le=30)
    max_downloads: int = Field(default=1, ge=1, le=20)
    pin: str | None = Field(default=None, min_length=4, max_length=12)


class PublicDownloadRequest(BaseModel):
    pin: str = Field(default="", max_length=12)


class CreateDeliveryRequest(BaseModel):
    document_id: uuid.UUID
    recipient_code: str = Field(min_length=8, max_length=64)


@router.get("/shares")
async def list_shares(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(
            select(Share, Document.name, Document.ext)
            .join(Document, Document.id == Share.document_id)
            .where(Share.owner_id == user.id, Share.revoked_at.is_(None), Share.expires_at > utcnow())
            .order_by(Share.created_at.desc())
        )
    ).all()
    return [
        {
            "id": str(s.id),
            "document_id": str(s.document_id),
            "document_name": name,
            "ext": ext,
            "pin_required": bool(s.pin_hash),
            "max_downloads": s.max_downloads,
            "download_count": s.download_count,
            "expires_at": s.expires_at.isoformat(),
            "created_at": s.created_at.isoformat(),
        }
        for s, name, ext in rows
    ]


@router.post("/shares", status_code=201)
async def create_share(body: CreateShareRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    doc = (
        await db.execute(
            select(Document).where(Document.id == body.document_id, Document.user_id == user.id, Document.trashed.is_(False))
        )
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    if doc.status != "ready":
        raise HTTPException(status_code=409, detail="Document pas encore disponible pour le partage")

    token = generate_opaque_token(28)
    share = Share(
        document_id=doc.id,
        owner_id=user.id,
        token_hash=sha256_hex(token),
        pin_hash=hash_password(body.pin) if body.pin else None,
        max_downloads=body.max_downloads,
        expires_at=utcnow() + timedelta(days=body.expires_days),
    )
    db.add(share)
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="share.created",
        resource_type="document",
        resource_id=str(doc.id),
        metadata={"max_downloads": body.max_downloads, "pin_protected": bool(body.pin)},
    )
    await db.commit()
    return {
        "id": str(share.id),
        "token": token,
        "url_path": f"/share/{token}",
        "pin_required": bool(share.pin_hash),
        "max_downloads": share.max_downloads,
        "expires_at": share.expires_at.isoformat(),
    }


@router.delete("/shares/{share_id}")
async def revoke_share(share_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    share = (
        await db.execute(select(Share).where(Share.id == share_id, Share.owner_id == user.id))
    ).scalar_one_or_none()
    if not share:
        raise HTTPException(status_code=404, detail="Lien introuvable")
    share.revoked_at = utcnow()
    await record_audit(db, user_id=user.id, actor_email=user.email, action="share.revoked", resource_type="share", resource_id=str(share.id))
    await db.commit()
    return {"ok": True}


@router.get("/public/shares/{token}")
async def preview_public_share(token: str, db: AsyncSession = Depends(get_db)):
    """Safe preview metadata — NEVER consumes download quota (protects against preview bots)."""
    row = (
        await db.execute(
            select(Share, Document)
            .join(Document, Document.id == Share.document_id)
            .where(
                Share.token_hash == sha256_hex(token),
                Share.revoked_at.is_(None),
                Share.expires_at > utcnow(),
                Document.trashed.is_(False),
                Document.status == "ready",
            )
        )
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Lien expiré, révoqué ou introuvable")
    share, doc = row
    remaining = max(0, share.max_downloads - share.download_count)
    if remaining <= 0:
        raise HTTPException(status_code=410, detail="Ce lien a atteint sa limite de téléchargements")
    return {
        "document_name": doc.name,
        "ext": doc.ext,
        "size_bytes": doc.size_bytes,
        "pin_required": bool(share.pin_hash),
        "remaining_downloads": remaining,
        "expires_at": share.expires_at.isoformat(),
    }


@router.post("/public/shares/{token}/download")
async def download_public_share(
    token: str,
    body: PublicDownloadRequest,
    req: Request,
    db: AsyncSession = Depends(get_db),
):
    ip = client_ip(req)
    if not await rate_limit(f"share-dl:{ip}", 30, 300):
        raise HTTPException(status_code=429, detail="Trop de tentatives. Réessayez plus tard.")

    row = (
        await db.execute(
            select(Share, Document)
            .join(Document, Document.id == Share.document_id)
            .where(
                Share.token_hash == sha256_hex(token),
                Share.revoked_at.is_(None),
                Share.expires_at > utcnow(),
                Document.trashed.is_(False),
                Document.status == "ready",
            )
        )
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Lien expiré, révoqué ou introuvable")
    share, doc = row

    if share.pin_hash:
        if not body.pin or not verify_password(body.pin, share.pin_hash):
            raise HTTPException(status_code=403, detail="Code PIN incorrect")

    res = await db.execute(
        update(Share)
        .where(Share.id == share.id, Share.download_count < Share.max_downloads)
        .values(download_count=Share.download_count + 1)
    )
    if res.rowcount == 0:
        raise HTTPException(status_code=410, detail="Ce lien a atteint sa limite de téléchargements")

    raw = await decrypt_document_bytes(doc)
    await record_audit(
        db,
        user_id=doc.user_id,
        actor_email="public-share",
        action="share.downloaded",
        resource_type="document",
        resource_id=str(doc.id),
        ip_address=ip,
    )
    await db.commit()
    safe_name = quote(f"{doc.name}.{doc.ext}")
    return Response(
        content=raw,
        media_type=doc.mime_type,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{safe_name}"},
    )


@router.get("/deliveries")
async def list_deliveries(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    sent = (
        await db.execute(select(Delivery).where(Delivery.sender_user_id == user.id).order_by(Delivery.created_at.desc()).limit(50))
    ).scalars().all()
    received = (
        await db.execute(select(Delivery).where(Delivery.recipient_user_id == user.id).order_by(Delivery.created_at.desc()).limit(50))
    ).scalars().all()

    def ser(d: Delivery) -> dict:
        return {
            "id": str(d.id),
            "sender_label": d.sender_label,
            "document_name": d.document_name,
            "recipient_document_id": str(d.recipient_document_id) if d.recipient_document_id else None,
            "sha256": d.sha256,
            "acknowledged_at": d.acknowledged_at.isoformat() if d.acknowledged_at else None,
            "created_at": d.created_at.isoformat(),
        }

    return {"sent": [ser(d) for d in sent], "received": [ser(d) for d in received]}


@router.post("/deliveries", status_code=201)
async def send_delivery(
    body: CreateDeliveryRequest,
    req: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    doc = (
        await db.execute(select(Document).where(Document.id == body.document_id, Document.user_id == user.id))
    ).scalar_one_or_none()
    if not doc or doc.status != "ready":
        raise HTTPException(status_code=404, detail="Document source introuvable ou indisponible")
    recipient = (
        await db.execute(select(User).where(User.reception_code == body.recipient_code.strip()))
    ).scalar_one_or_none()
    if not recipient or recipient.id == user.id:
        raise HTTPException(status_code=404, detail="Code de réception invalide")

    raw = await decrypt_document_bytes(doc)
    copied = await queue_document_ingest(
        db,
        user=recipient,
        raw=raw,
        filename=f"{doc.name}.{doc.ext}",
        folder_id=None,
        source=f"Envoyé par {user.email}",
        due_date=doc.due_date,
        ip_address=client_ip(req),
    )
    delivery = Delivery(
        sender_user_id=user.id,
        sender_label=user.email,
        recipient_user_id=recipient.id,
        recipient_document_id=copied.id,
        document_name=doc.name,
        sha256=doc.sha256,
    )
    db.add(delivery)
    copied.delivery_id = delivery.id
    await record_audit(db, user_id=user.id, actor_email=user.email, action="delivery.sent", resource_type="delivery", resource_id=str(delivery.id))
    await db.commit()
    return {"id": str(delivery.id), "status": "delivered"}


@router.post("/deliveries/{delivery_id}/ack")
async def ack_delivery(delivery_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    delivery = (
        await db.execute(
            select(Delivery).where(Delivery.id == delivery_id, Delivery.recipient_user_id == user.id)
        )
    ).scalar_one_or_none()
    if not delivery:
        raise HTTPException(status_code=404, detail="Réception introuvable")
    if not delivery.acknowledged_at:
        delivery.acknowledged_at = utcnow()
        await record_audit(db, user_id=user.id, actor_email=user.email, action="delivery.acknowledged", resource_type="delivery", resource_id=str(delivery.id))
        await db.commit()
    return {"ok": True, "acknowledged_at": delivery.acknowledged_at.isoformat()}
