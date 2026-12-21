from __future__ import annotations

import uuid
from urllib.parse import unquote

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import record_audit
from app.crypto import generate_opaque_token, sha256_hex
from app.db import get_db
from app.deps import client_ip, get_current_user
from app.models import Collector, Folder, User, utcnow
from app.modules.vault import queue_document_ingest

router = APIRouter(prefix="/api/v1", tags=["collection"])


class CollectorCreateRequest(BaseModel):
    label: str = Field(min_length=2, max_length=120)
    folder_id: uuid.UUID | None = None


class CollectorPatchRequest(BaseModel):
    enabled: bool


@router.get("/collectors")
async def list_collectors(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(
            select(Collector, Folder.name)
            .outerjoin(Folder, Folder.id == Collector.folder_id)
            .where(Collector.user_id == user.id)
            .order_by(Collector.created_at.desc())
        )
    ).all()
    return [
        {
            "id": str(c.id),
            "label": c.label,
            "folder_id": str(c.folder_id) if c.folder_id else None,
            "folder_name": fname or "",
            "enabled": c.enabled,
            "received_count": c.received_count,
            "last_received_at": c.last_received_at.isoformat() if c.last_received_at else None,
            "created_at": c.created_at.isoformat(),
        }
        for c, fname in rows
    ]


@router.post("/collectors", status_code=201)
async def create_collector(body: CollectorCreateRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    raw_token = f"dsk_{generate_opaque_token(24)}"
    col = Collector(
        user_id=user.id,
        folder_id=body.folder_id,
        label=body.label.strip(),
        token_hash=sha256_hex(raw_token),
    )
    db.add(col)
    await record_audit(db, user_id=user.id, actor_email=user.email, action="collector.created", resource_type="collector", metadata={"label": col.label})
    await db.commit()
    return {"id": str(col.id), "label": col.label, "token": raw_token, "enabled": True}


@router.patch("/collectors/{collector_id}")
async def patch_collector(
    collector_id: uuid.UUID,
    body: CollectorPatchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    col = (
        await db.execute(select(Collector).where(Collector.id == collector_id, Collector.user_id == user.id))
    ).scalar_one_or_none()
    if not col:
        raise HTTPException(status_code=404, detail="Source introuvable")
    col.enabled = body.enabled
    await db.commit()
    return {"id": str(col.id), "enabled": col.enabled}


@router.post("/collectors/{collector_id}/rotate")
async def rotate_collector(collector_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    col = (
        await db.execute(select(Collector).where(Collector.id == collector_id, Collector.user_id == user.id))
    ).scalar_one_or_none()
    if not col:
        raise HTTPException(status_code=404, detail="Source introuvable")
    raw_token = f"dsk_{generate_opaque_token(24)}"
    col.token_hash = sha256_hex(raw_token)
    await record_audit(db, user_id=user.id, actor_email=user.email, action="collector.rotated", resource_type="collector", resource_id=str(col.id))
    await db.commit()
    return {"id": str(col.id), "token": raw_token}


@router.delete("/collectors/{collector_id}")
async def delete_collector(collector_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    col = (
        await db.execute(select(Collector).where(Collector.id == collector_id, Collector.user_id == user.id))
    ).scalar_one_or_none()
    if not col:
        raise HTTPException(status_code=404, detail="Source introuvable")
    await db.delete(col)
    await record_audit(db, user_id=user.id, actor_email=user.email, action="collector.deleted", resource_type="collector", resource_id=str(collector_id))
    await db.commit()
    return {"ok": True}


@router.post("/deposit", status_code=202)
async def partner_deposit(req: Request, db: AsyncSession = Depends(get_db)):
    auth = req.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        raise HTTPException(status_code=403, detail="Jeton partenaire requis")
    token = auth[7:].strip()
    col = (
        await db.execute(select(Collector).where(Collector.token_hash == sha256_hex(token), Collector.enabled.is_(True)))
    ).scalar_one_or_none()
    if not col:
        raise HTTPException(status_code=403, detail="Jeton invalide ou source suspendue")
    owner = (await db.execute(select(User).where(User.id == col.user_id))).scalar_one_or_none()
    if not owner:
        raise HTTPException(status_code=403, detail="Compte introuvable")

    filename = unquote(req.headers.get("x-filename", "depot.pdf"))
    raw = await req.body()
    doc = await queue_document_ingest(
        db,
        user=owner,
        raw=raw,
        filename=filename,
        folder_id=col.folder_id,
        source=f"Collecte · {col.label}",
        due_date="",
        ip_address=client_ip(req),
    )
    col.received_count += 1
    col.last_received_at = utcnow()
    await db.commit()
    return {"accepted": True, "document_id": str(doc.id), "status": doc.status}
