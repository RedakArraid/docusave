from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import record_audit
from app.db import get_db
from app.deps import get_current_user
from app.markets import get_market
from app.models import Delivery, Organization, OrgMember, OutboxEvent, PayrollBatch, PayrollItem, User
from app.redis_client import enqueue_job

router = APIRouter(prefix="/api/v1/orgs", tags=["hr_payroll"])


class OrgCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=140)
    market_code: str = Field(default="CI", max_length=2)
    registration_number: str = Field(default="", max_length=80)


class MemberAddRequest(BaseModel):
    email: EmailStr
    role: str = Field(default="hr", pattern="^(owner|hr|auditor)$")


class PayrollItemInput(BaseModel):
    document_id: uuid.UUID
    recipient_email: EmailStr
    recipient_code: str = Field(min_length=8, max_length=64)


class PayrollBatchCreateRequest(BaseModel):
    campaign: str = Field(min_length=2, max_length=140)
    items: list[PayrollItemInput] = Field(min_length=1, max_length=500)


def _require_hr_account(user: User) -> None:
    if user.account_type != "hr":
        raise HTTPException(status_code=403, detail="Accès réservé aux comptes RH / Entreprise")


async def _require_org_role(db: AsyncSession, org_id: uuid.UUID, user: User, roles: set[str]) -> tuple[Organization, OrgMember]:
    _require_hr_account(user)
    row = (
        await db.execute(
            select(Organization, OrgMember)
            .join(OrgMember, OrgMember.org_id == Organization.id)
            .where(Organization.id == org_id, OrgMember.user_id == user.id)
        )
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Organisation introuvable ou accès refusé")
    org, member = row
    if member.role not in roles:
        raise HTTPException(status_code=403, detail="Rôle insuffisant pour cette action")
    return org, member


@router.get("")
async def list_orgs(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    _require_hr_account(user)
    rows = (
        await db.execute(
            select(Organization, OrgMember.role)
            .join(OrgMember, OrgMember.org_id == Organization.id)
            .where(OrgMember.user_id == user.id)
            .order_by(Organization.created_at.desc())
        )
    ).all()
    return [
        {
            "id": str(org.id),
            "name": org.name,
            "market_code": org.market_code,
            "registration_number": org.registration_number,
            "verified": org.verified,
            "role": role,
            "created_at": org.created_at.isoformat(),
        }
        for org, role in rows
    ]


@router.post("", status_code=201)
async def create_org(body: OrgCreateRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    _require_hr_account(user)
    try:
        get_market(body.market_code)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    org = Organization(
        name=body.name.strip(),
        market_code=body.market_code.strip().upper(),
        registration_number=body.registration_number.strip(),
    )
    db.add(org)
    await db.flush()
    db.add(OrgMember(org_id=org.id, user_id=user.id, role="owner"))
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="org.created",
        resource_type="organization",
        resource_id=str(org.id),
        metadata={"name": org.name},
    )
    await db.commit()
    return {
        "id": str(org.id),
        "name": org.name,
        "market_code": org.market_code,
        "registration_number": org.registration_number,
        "verified": org.verified,
        "role": "owner",
    }


@router.get("/{org_id}/members")
async def list_members(org_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await _require_org_role(db, org_id, user, {"owner", "hr", "auditor"})
    rows = (
        await db.execute(
            select(OrgMember, User.email, User.full_name)
            .join(User, User.id == OrgMember.user_id)
            .where(OrgMember.org_id == org_id)
        )
    ).all()
    return [
        {"id": str(m.id), "user_id": str(m.user_id), "email": email, "full_name": fname, "role": m.role}
        for m, email, fname in rows
    ]


@router.post("/{org_id}/members", status_code=201)
async def add_member(org_id: uuid.UUID, body: MemberAddRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await _require_org_role(db, org_id, user, {"owner"})
    target = (await db.execute(select(User).where(User.email == body.email.lower().strip()))).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    existing = (
        await db.execute(select(OrgMember).where(OrgMember.org_id == org_id, OrgMember.user_id == target.id))
    ).scalar_one_or_none()
    if existing:
        existing.role = body.role
    else:
        db.add(OrgMember(org_id=org_id, user_id=target.id, role=body.role))
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="org.member_updated",
        resource_type="organization",
        resource_id=str(org_id),
        metadata={"target_email": target.email, "role": body.role},
    )
    await db.commit()
    return {"ok": True, "email": target.email, "role": body.role}


@router.delete("/{org_id}/members/{member_id}")
async def remove_member(
    org_id: uuid.UUID,
    member_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _require_org_role(db, org_id, user, {"owner"})
    member = (
        await db.execute(select(OrgMember).where(OrgMember.id == member_id, OrgMember.org_id == org_id))
    ).scalar_one_or_none()
    if not member:
        raise HTTPException(status_code=404, detail="Membre introuvable")
    if member.role == "owner":
        owner_count = (
            await db.execute(
                select(func.count(OrgMember.id)).where(OrgMember.org_id == org_id, OrgMember.role == "owner")
            )
        ).scalar_one()
        if int(owner_count) <= 1:
            raise HTTPException(status_code=400, detail="Impossible de retirer le seul propriétaire de l'organisation")
    await db.delete(member)
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="org.member_removed",
        resource_type="organization",
        resource_id=str(org_id),
        metadata={"member_id": str(member_id)},
    )
    await db.commit()
    return {"ok": True}


@router.get("/{org_id}/deliveries")
async def list_org_deliveries(
    org_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _require_org_role(db, org_id, user, {"owner", "hr", "auditor"})
    rows = (
        await db.execute(
            select(Delivery, User.email)
            .outerjoin(User, User.id == Delivery.recipient_user_id)
            .where(Delivery.sender_org_id == org_id)
            .order_by(Delivery.created_at.desc())
            .limit(100)
        )
    ).all()
    return [
        {
            "id": str(d.id),
            "document_name": d.document_name,
            "recipient_email": email or "Compte supprimé",
            "sha256": d.sha256,
            "created_at": d.created_at.isoformat(),
            "acknowledged_at": d.acknowledged_at.isoformat() if d.acknowledged_at else None,
        }
        for d, email in rows
    ]


@router.post("/{org_id}/payroll", status_code=202)
async def create_payroll_batch(
    org_id: uuid.UUID,
    body: PayrollBatchCreateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _require_org_role(db, org_id, user, {"owner", "hr"})
    batch = PayrollBatch(
        org_id=org_id,
        created_by=user.id,
        campaign=body.campaign.strip(),
        status="queued",
        total_items=len(body.items),
    )
    db.add(batch)
    await db.flush()
    for item in body.items:
        db.add(
            PayrollItem(
                batch_id=batch.id,
                source_document_id=item.document_id,
                recipient_email=item.recipient_email.lower().strip(),
                recipient_code=item.recipient_code.strip(),
                status="pending",
            )
        )
    outbox = OutboxEvent(job_type="payroll.batch", payload={"batch_id": str(batch.id)})
    db.add(outbox)
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="payroll.batch_queued",
        resource_type="payroll_batch",
        resource_id=str(batch.id),
        metadata={"campaign": batch.campaign, "count": len(body.items)},
    )
    await db.commit()
    try:
        await enqueue_job("payroll.batch", {"batch_id": str(batch.id), "outbox_id": str(outbox.id)})
    except Exception:
        pass
    return {"id": str(batch.id), "status": "queued", "total_items": batch.total_items}


@router.get("/{org_id}/payroll")
async def list_payroll_batches(org_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await _require_org_role(db, org_id, user, {"owner", "hr", "auditor"})
    rows = (
        await db.execute(
            select(PayrollBatch).where(PayrollBatch.org_id == org_id).order_by(PayrollBatch.created_at.desc()).limit(50)
        )
    ).scalars().all()
    return [
        {
            "id": str(b.id),
            "campaign": b.campaign,
            "status": b.status,
            "total_items": b.total_items,
            "succeeded_items": b.succeeded_items,
            "failed_items": b.failed_items,
            "created_at": b.created_at.isoformat(),
            "completed_at": b.completed_at.isoformat() if b.completed_at else None,
        }
        for b in rows
    ]


@router.get("/{org_id}/payroll/{batch_id}")
async def get_payroll_batch(
    org_id: uuid.UUID,
    batch_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _require_org_role(db, org_id, user, {"owner", "hr", "auditor"})
    batch = (
        await db.execute(select(PayrollBatch).where(PayrollBatch.id == batch_id, PayrollBatch.org_id == org_id))
    ).scalar_one_or_none()
    if not batch:
        raise HTTPException(status_code=404, detail="Lot introuvable")
    items = (await db.execute(select(PayrollItem).where(PayrollItem.batch_id == batch.id))).scalars().all()
    return {
        "id": str(batch.id),
        "campaign": batch.campaign,
        "status": batch.status,
        "total_items": batch.total_items,
        "succeeded_items": batch.succeeded_items,
        "failed_items": batch.failed_items,
        "created_at": batch.created_at.isoformat(),
        "completed_at": batch.completed_at.isoformat() if batch.completed_at else None,
        "items": [
            {
                "id": str(i.id),
                "source_document_id": str(i.source_document_id),
                "recipient_email": i.recipient_email,
                "status": i.status,
                "error": i.error,
                "delivery_id": str(i.delivery_id) if i.delivery_id else None,
            }
            for i in items
        ],
    }
