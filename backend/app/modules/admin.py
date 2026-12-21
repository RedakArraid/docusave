from __future__ import annotations

import math
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import record_audit, verify_audit_chain
from app.db import get_db
from app.deps import get_current_user
from app.markets import get_market
from app.models import (
    AuditLog,
    Delivery,
    Document,
    Organization,
    OrgMember,
    OutboxEvent,
    PayrollBatch,
    Subscription,
    User,
    utcnow,
)
from app.providers.adapters import provider_statuses
from app.redis_client import enqueue_job

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


def _require_admin(user: User) -> None:
    if not user.is_admin:
        raise HTTPException(status_code=403, detail="Accès réservé aux administrateurs")


class AdminUserPatchRequest(BaseModel):
    account_type: str | None = None
    is_admin: bool | None = None
    email_verified: bool | None = None
    plan_name: str | None = None


class AdminOrgPatchRequest(BaseModel):
    verified: bool


@router.get("/overview")
async def admin_overview(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    _require_admin(user)

    users_total = (await db.execute(select(func.count(User.id)))).scalar_one()
    users_employees = (await db.execute(select(func.count(User.id)).where(User.account_type == "employee"))).scalar_one()
    users_hr = (await db.execute(select(func.count(User.id)).where(User.account_type == "hr"))).scalar_one()
    users_admins = (await db.execute(select(func.count(User.id)).where(User.is_admin.is_(True)))).scalar_one()
    users_verified = (await db.execute(select(func.count(User.id)).where(User.email_verified.is_(True)))).scalar_one()
    users_totp = (await db.execute(select(func.count(User.id)).where(User.totp_enabled.is_(True)))).scalar_one()

    orgs_total = (await db.execute(select(func.count(Organization.id)))).scalar_one()
    orgs_verified = (await db.execute(select(func.count(Organization.id)).where(Organization.verified.is_(True)))).scalar_one()

    docs_total = (await db.execute(select(func.count(Document.id)))).scalar_one()
    docs_ready = (await db.execute(select(func.count(Document.id)).where(Document.status == "ready"))).scalar_one()
    docs_quarantine = (await db.execute(select(func.count(Document.id)).where(Document.status.in_(["quarantine", "scanning"])))).scalar_one()
    docs_failed = (await db.execute(select(func.count(Document.id)).where(Document.status.in_(["infected", "failed"])))).scalar_one()
    storage_bytes = (await db.execute(select(func.coalesce(func.sum(Document.size_bytes), 0)))).scalar_one()

    batches_total = (await db.execute(select(func.count(PayrollBatch.id)))).scalar_one()
    deliveries_total = (await db.execute(select(func.count(Delivery.id)))).scalar_one()
    deliveries_consulted = (
        await db.execute(select(func.count(Delivery.id)).where(Delivery.acknowledged_at.is_not(None)))
    ).scalar_one()

    outbox_pending = (await db.execute(select(func.count(OutboxEvent.id)).where(OutboxEvent.status == "pending"))).scalar_one()
    outbox_dead = (await db.execute(select(func.count(OutboxEvent.id)).where(OutboxEvent.status == "dead"))).scalar_one()

    audit_chain = await verify_audit_chain(db)

    return {
        "users_total": int(users_total),
        "users_employees": int(users_employees),
        "users_hr": int(users_hr),
        "users_admins": int(users_admins),
        "users_verified": int(users_verified),
        "users_totp": int(users_totp),
        "orgs_total": int(orgs_total),
        "orgs_verified": int(orgs_verified),
        "docs_total": int(docs_total),
        "docs_ready": int(docs_ready),
        "docs_quarantine": int(docs_quarantine),
        "docs_failed": int(docs_failed),
        "storage_bytes": int(storage_bytes),
        "batches_total": int(batches_total),
        "deliveries_total": int(deliveries_total),
        "deliveries_consulted": int(deliveries_consulted),
        "outbox_pending": int(outbox_pending),
        "outbox_dead": int(outbox_dead),
        "audit_chain": audit_chain,
        "providers": provider_statuses(),
    }


@router.get("/users")
async def admin_list_users(
    q: str = Query(default="", max_length=120),
    account_type: str = Query(default=""),
    market_code: str = Query(default=""),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    _require_admin(user)

    conditions = []
    if q.strip():
        pat = f"%{q.strip()}%"
        conditions.append(or_(User.email.ilike(pat), User.full_name.ilike(pat)))
    if account_type in ("employee", "hr"):
        conditions.append(User.account_type == account_type)
    if market_code.strip():
        conditions.append(User.market_code == market_code.strip().upper())

    where_clause = and_(*conditions) if conditions else True
    total = (await db.execute(select(func.count(User.id)).where(where_clause))).scalar_one()

    rows = (
        await db.execute(
            select(
                User,
                Subscription.plan_name,
                func.count(Document.id).label("doc_count"),
                func.coalesce(func.sum(Document.size_bytes), 0).label("used_bytes"),
            )
            .outerjoin(Subscription, Subscription.user_id == User.id)
            .outerjoin(Document, Document.user_id == User.id)
            .where(where_clause)
            .group_by(User.id, Subscription.plan_name)
            .order_by(User.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()

    items = []
    for u, plan_name, doc_count, used_bytes in rows:
        market = get_market(u.market_code)
        items.append(
            {
                "id": str(u.id),
                "email": u.email,
                "full_name": u.full_name,
                "market_code": u.market_code,
                "account_type": u.account_type,
                "is_admin": u.is_admin,
                "email_verified": u.email_verified,
                "totp_enabled": u.totp_enabled,
                "plan_name": plan_name or "Gratuit",
                "available_plans": list(market["plans"].keys()),
                "doc_count": int(doc_count),
                "used_bytes": int(used_bytes),
                "created_at": u.created_at.isoformat(),
            }
        )

    return {
        "items": items,
        "total": int(total),
        "page": page,
        "page_size": page_size,
        "pages": max(1, math.ceil(int(total) / page_size)),
    }


@router.patch("/users/{user_id}")
async def admin_patch_user(
    user_id: uuid.UUID,
    body: AdminUserPatchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    _require_admin(user)
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")

    changes: dict = {}
    if body.account_type is not None:
        if body.account_type not in ("employee", "hr"):
            raise HTTPException(status_code=400, detail="Type de compte invalide")
        target.account_type = body.account_type
        changes["account_type"] = body.account_type

    if body.email_verified is not None:
        target.email_verified = body.email_verified
        changes["email_verified"] = body.email_verified

    if body.is_admin is not None:
        if not body.is_admin and target.is_admin:
            admin_count = (await db.execute(select(func.count(User.id)).where(User.is_admin.is_(True)))).scalar_one()
            if int(admin_count) <= 1:
                raise HTTPException(status_code=400, detail="Impossible de retirer le seul administrateur de la plateforme")
        target.is_admin = body.is_admin
        changes["is_admin"] = body.is_admin

    if body.plan_name is not None:
        market = get_market(target.market_code)
        if body.plan_name not in market["plans"]:
            raise HTTPException(status_code=400, detail=f"Offre invalide pour le profil {target.market_code}")
        sub = (await db.execute(select(Subscription).where(Subscription.user_id == target.id))).scalar_one_or_none()
        expires = None if body.plan_name == "Gratuit" else utcnow() + timedelta(days=30)
        if sub:
            sub.plan_name = body.plan_name
            sub.expires_at = expires
        else:
            db.add(Subscription(user_id=target.id, market_code=target.market_code, plan_name=body.plan_name, expires_at=expires))
        changes["plan_name"] = body.plan_name

    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="admin.user_updated",
        resource_type="user",
        resource_id=str(target.id),
        metadata={"target_email": target.email, "changes": changes},
    )
    await db.commit()
    return {"ok": True, "id": str(target.id), "changes": changes}


@router.get("/organizations")
async def admin_list_orgs(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    _require_admin(user)
    orgs = (await db.execute(select(Organization).order_by(Organization.created_at.desc()))).scalars().all()
    items = []
    for org in orgs:
        member_count = (await db.execute(select(func.count(OrgMember.id)).where(OrgMember.org_id == org.id))).scalar_one()
        batch_count = (await db.execute(select(func.count(PayrollBatch.id)).where(PayrollBatch.org_id == org.id))).scalar_one()
        delivery_count = (await db.execute(select(func.count(Delivery.id)).where(Delivery.sender_org_id == org.id))).scalar_one()
        items.append(
            {
                "id": str(org.id),
                "name": org.name,
                "market_code": org.market_code,
                "registration_number": org.registration_number,
                "verified": org.verified,
                "member_count": int(member_count),
                "batch_count": int(batch_count),
                "delivery_count": int(delivery_count),
                "created_at": org.created_at.isoformat(),
            }
        )
    return items


@router.patch("/organizations/{org_id}")
async def admin_patch_org(
    org_id: uuid.UUID,
    body: AdminOrgPatchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    _require_admin(user)
    org = (await db.execute(select(Organization).where(Organization.id == org_id))).scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="Organisation introuvable")
    org.verified = body.verified
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="admin.org_updated",
        resource_type="organization",
        resource_id=str(org.id),
        metadata={"name": org.name, "verified": org.verified},
    )
    await db.commit()
    return {"ok": True, "id": str(org.id), "verified": org.verified}


@router.get("/audit")
async def admin_audit_events(
    q: str = Query(default="", max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    _require_admin(user)
    cond = True
    if q.strip():
        pat = f"%{q.strip()}%"
        cond = or_(AuditLog.action.ilike(pat), AuditLog.actor_email.ilike(pat))

    total = (await db.execute(select(func.count(AuditLog.id)).where(cond))).scalar_one()
    rows = (
        await db.execute(
            select(AuditLog)
            .where(cond)
            .order_by(AuditLog.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars().all()

    return {
        "items": [
            {
                "id": r.id,
                "actor_email": r.actor_email,
                "action": r.action,
                "resource_type": r.resource_type,
                "resource_id": r.resource_id,
                "ip_address": r.ip_address,
                "metadata": r.metadata_json,
                "entry_hash": r.entry_hash,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ],
        "total": int(total),
        "page": page,
        "pages": max(1, math.ceil(int(total) / page_size)),
    }


@router.get("/outbox")
async def admin_list_outbox(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    _require_admin(user)
    rows = (
        await db.execute(select(OutboxEvent).order_by(OutboxEvent.created_at.desc()).limit(50))
    ).scalars().all()
    return [
        {
            "id": str(r.id),
            "job_type": r.job_type,
            "status": r.status,
            "attempts": r.attempts,
            "last_error": r.last_error,
            "created_at": r.created_at.isoformat(),
            "processed_at": r.processed_at.isoformat() if r.processed_at else None,
        }
        for r in rows
    ]


@router.post("/outbox/{event_id}/retry")
async def admin_retry_outbox(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    _require_admin(user)
    ev = (await db.execute(select(OutboxEvent).where(OutboxEvent.id == event_id))).scalar_one_or_none()
    if not ev:
        raise HTTPException(status_code=404, detail="Tâche introuvable")
    ev.status = "pending"
    ev.attempts = 0
    ev.last_error = ""
    ev.available_at = utcnow()
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="admin.outbox_retried",
        resource_type="outbox",
        resource_id=str(ev.id),
        metadata={"job_type": ev.job_type},
    )
    await db.commit()
    try:
        await enqueue_job(ev.job_type, {**ev.payload, "outbox_id": str(ev.id)})
    except Exception:
        pass
    return {"ok": True, "id": str(ev.id), "status": "pending"}
