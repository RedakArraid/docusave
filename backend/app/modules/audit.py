from __future__ import annotations

import math

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import verify_audit_chain
from app.db import get_db
from app.deps import get_current_user, get_signer
from app.models import AuditLog, Document, User, utcnow
from app.providers.adapters import provider_statuses

router = APIRouter(prefix="/api/v1/audit", tags=["audit"])


@router.get("/events")
async def list_events(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    total = (
        await db.execute(select(func.count(AuditLog.id)).where(AuditLog.user_id == user.id))
    ).scalar_one()
    rows = (
        await db.execute(
            select(AuditLog)
            .where(AuditLog.user_id == user.id)
            .order_by(AuditLog.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars().all()
    return {
        "items": [
            {
                "id": r.id,
                "action": r.action,
                "resource_type": r.resource_type,
                "resource_id": r.resource_id,
                "ip_address": r.ip_address,
                "metadata": r.metadata_json,
                "prev_hash": r.prev_hash,
                "entry_hash": r.entry_hash,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ],
        "total": int(total),
        "page": page,
        "pages": max(1, math.ceil(int(total) / page_size)),
    }


@router.get("/verify-chain")
async def verify_chain(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await verify_audit_chain(db)


@router.get("/signed-report")
async def signed_report(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    chain = await verify_audit_chain(db)
    doc_count = (
        await db.execute(select(func.count(Document.id)).where(Document.user_id == user.id, Document.trashed.is_(False)))
    ).scalar_one()
    payload = {
        "generated_at": utcnow().isoformat(),
        "account": user.email,
        "market_code": user.market_code,
        "document_count": int(doc_count),
        "audit_chain": chain,
        "providers": provider_statuses(),
    }
    return get_signer().sign_json(payload)
