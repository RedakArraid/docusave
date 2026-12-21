from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.crypto import GENESIS_HASH, compute_audit_hash
from app.models import AuditLog, utcnow

_ADVISORY_LOCK_KEY = 741852963


async def record_audit(
    db: AsyncSession,
    *,
    user_id: uuid.UUID | None,
    actor_email: str,
    action: str,
    resource_type: str = "",
    resource_id: str = "",
    ip_address: str = "",
    metadata: dict[str, Any] | None = None,
) -> AuditLog:
    """Append a hash-chained audit entry serialized via Postgres advisory lock."""
    await db.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _ADVISORY_LOCK_KEY})
    last = (await db.execute(select(AuditLog).order_by(AuditLog.id.desc()).limit(1))).scalar_one_or_none()
    prev_hash = last.entry_hash if last else GENESIS_HASH
    ts = utcnow()
    meta = metadata or {}
    payload = {
        "user_id": str(user_id) if user_id else "",
        "actor_email": actor_email,
        "action": action,
        "resource_type": resource_type,
        "resource_id": resource_id,
        "ip_address": ip_address,
        "metadata": meta,
        "created_at": ts.isoformat(),
    }
    entry_hash = compute_audit_hash(prev_hash, payload)
    entry = AuditLog(
        user_id=user_id,
        actor_email=actor_email,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        ip_address=ip_address,
        metadata_json=meta,
        prev_hash=prev_hash,
        entry_hash=entry_hash,
        created_at=ts,
    )
    db.add(entry)
    await db.flush()
    return entry


async def verify_audit_chain(db: AsyncSession) -> dict[str, Any]:
    rows = (await db.execute(select(AuditLog).order_by(AuditLog.id.asc()))).scalars().all()
    prev = GENESIS_HASH
    for row in rows:
        if row.prev_hash != prev:
            return {
                "valid": False,
                "total_entries": len(rows),
                "head_hash": prev,
                "broken_at_id": row.id,
            }
        payload = {
            "user_id": str(row.user_id) if row.user_id else "",
            "actor_email": row.actor_email,
            "action": row.action,
            "resource_type": row.resource_type,
            "resource_id": row.resource_id,
            "ip_address": row.ip_address,
            "metadata": row.metadata_json,
            "created_at": row.created_at.isoformat(),
        }
        recomputed = compute_audit_hash(prev, payload)
        if recomputed != row.entry_hash:
            return {
                "valid": False,
                "total_entries": len(rows),
                "head_hash": prev,
                "broken_at_id": row.id,
            }
        prev = row.entry_hash
    return {
        "valid": True,
        "total_entries": len(rows),
        "head_hash": prev,
        "broken_at_id": None,
    }
