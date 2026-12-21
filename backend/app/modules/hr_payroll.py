from __future__ import annotations

import secrets
import string
import uuid
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import record_audit
from app.crypto import generate_opaque_token, hash_password, verify_password
from app.db import get_db
from app.deps import client_ip, get_current_user
from app.mailer import send_org_invite_email
from app.markets import get_market
from app.models import (
    Delivery,
    Folder,
    Organization,
    OrgEmployee,
    OrgMember,
    OutboxEvent,
    PayrollBatch,
    PayrollItem,
    Subscription,
    User,
    utcnow,
)
from app.modules.auth import _build_user_payload, _issue_session_tokens, _verify_second_factor
from app.redis_client import enqueue_job

router = APIRouter(prefix="/api/v1/orgs", tags=["hr_payroll"])
invites_router = APIRouter(prefix="/api/v1", tags=["invites"])

_CODE_ALNUM = string.ascii_uppercase + string.digits


def _generate_invite_code() -> str:
    digits = "".join(secrets.choice(string.digits) for _ in range(4))
    suffix = "".join(secrets.choice(_CODE_ALNUM) for _ in range(2))
    return f"DS-{digits}-{suffix}"


class OrgCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=140)
    market_code: str = Field(default="CI", max_length=2)
    registration_number: str = Field(default="", max_length=80)


class MemberAddRequest(BaseModel):
    email: EmailStr
    role: str = Field(default="hr", pattern="^(owner|hr|auditor)$")


class InviteEmployeeRequest(BaseModel):
    email: EmailStr
    employee_name: str = Field(default="", max_length=140)
    employee_ref: str = Field(default="", max_length=64)


class PayrollItemInput(BaseModel):
    document_id: uuid.UUID
    employee_link_id: uuid.UUID | None = None
    recipient_email: EmailStr | None = None
    recipient_code: str | None = Field(default=None, min_length=8, max_length=64)


class PayrollBatchCreateRequest(BaseModel):
    campaign: str = Field(min_length=2, max_length=140)
    items: list[PayrollItemInput] = Field(min_length=1, max_length=500)


class InviteAcceptNewRequest(BaseModel):
    token_or_code: str = Field(min_length=4, max_length=128)
    password: str = Field(min_length=12, max_length=256)
    full_name: str = Field(default="", max_length=120)


class InviteAcceptLoginRequest(BaseModel):
    token_or_code: str = Field(min_length=4, max_length=128)
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)
    otp: str = Field(default="", max_length=16)


class InviteClaimRequest(BaseModel):
    code_or_token: str = Field(min_length=4, max_length=128)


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


async def _find_active_invite(db: AsyncSession, raw_value: str) -> tuple[OrgEmployee, Organization]:
    cleaned = raw_value.strip()
    row = (
        await db.execute(
            select(OrgEmployee, Organization)
            .join(Organization, Organization.id == OrgEmployee.org_id)
            .where(
                or_(
                    OrgEmployee.invite_token == cleaned,
                    func.upper(OrgEmployee.invite_code) == cleaned.upper(),
                )
            )
        )
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Invitation introuvable")
    inv, org = row
    if inv.status == "linked":
        raise HTTPException(status_code=409, detail="Ce code d’invitation a déjà été utilisé")
    if inv.status != "pending" or inv.expires_at <= utcnow():
        raise HTTPException(status_code=410, detail="Ce lien ou code d’invitation a expiré ou a été révoqué")
    return inv, org


async def _link_user_to_org_invite(
    db: AsyncSession,
    inv: OrgEmployee,
    org: Organization,
    user: User,
    ip_address: str,
) -> list[str]:
    """Switch user's active employer to org, archiving previous active links as 'former'."""
    now_ts = utcnow()
    prev_rows = (
        await db.execute(
            select(OrgEmployee, Organization.name)
            .join(Organization, Organization.id == OrgEmployee.org_id)
            .where(
                OrgEmployee.user_id == user.id,
                OrgEmployee.status == "linked",
                OrgEmployee.id != inv.id,
            )
        )
    ).all()

    replaced_names: list[str] = []
    for prev_inv, prev_name in prev_rows:
        if prev_inv.org_id == org.id:
            prev_inv.status = "revoked"
            prev_inv.ended_at = now_ts
        else:
            prev_inv.status = "former"
            prev_inv.ended_at = now_ts
            if prev_name not in replaced_names:
                replaced_names.append(prev_name)

    # Rotate reception code on employer switch so former employer cannot push with a cached code
    if replaced_names:
        user.reception_code = generate_opaque_token(16)

    inv.user_id = user.id
    inv.status = "linked"
    inv.linked_at = now_ts
    inv.ended_at = None

    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="org.employee_linked",
        resource_type="org_employee",
        resource_id=str(inv.id),
        ip_address=ip_address,
        metadata={
            "org_id": str(org.id),
            "org_name": org.name,
            "replaced_orgs": replaced_names,
        },
    )
    return replaced_names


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


@router.get("/{org_id}/employees")
async def list_org_employees(
    org_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _require_org_role(db, org_id, user, {"owner", "hr", "auditor"})
    rows = (
        await db.execute(
            select(OrgEmployee, User.email, User.full_name)
            .outerjoin(User, User.id == OrgEmployee.user_id)
            .where(OrgEmployee.org_id == org_id, OrgEmployee.status != "revoked")
            .order_by(OrgEmployee.created_at.desc())
        )
    ).all()
    return [
        {
            "id": str(inv.id),
            "invited_email": inv.invited_email,
            "employee_name": inv.employee_name or full_name or "",
            "employee_ref": inv.employee_ref,
            "linked_email": linked_email,
            "invite_code": inv.invite_code,
            "invite_url_path": f"/invite/{inv.invite_token}",
            "status": inv.status,
            "linked_at": inv.linked_at.isoformat() if inv.linked_at else None,
            "ended_at": inv.ended_at.isoformat() if inv.ended_at else None,
            "expires_at": inv.expires_at.isoformat(),
            "created_at": inv.created_at.isoformat(),
        }
        for inv, linked_email, full_name in rows
    ]


@router.post("/{org_id}/employees/invite", status_code=201)
async def invite_employee(
    org_id: uuid.UUID,
    body: InviteEmployeeRequest,
    tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    org, _ = await _require_org_role(db, org_id, user, {"owner", "hr"})
    email = body.email.lower().strip()

    # Ensure unique readable invite code
    invite_code = _generate_invite_code()
    for _ in range(10):
        exists = (await db.execute(select(OrgEmployee.id).where(OrgEmployee.invite_code == invite_code))).scalar_one_or_none()
        if not exists:
            break
        invite_code = _generate_invite_code()

    invite_token = generate_opaque_token(24)
    inv = OrgEmployee(
        org_id=org.id,
        invited_email=email,
        employee_name=body.employee_name.strip(),
        employee_ref=body.employee_ref.strip(),
        invite_code=invite_code,
        invite_token=invite_token,
        status="pending",
        expires_at=utcnow() + timedelta(days=30),
    )
    db.add(inv)
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="org.employee_invited",
        resource_type="org_employee",
        resource_id=str(org.id),
        metadata={"invited_email": email, "invite_code": invite_code},
    )
    await db.commit()

    tasks.add_task(
        send_org_invite_email,
        email,
        org.name,
        inv.employee_name,
        inv.invite_code,
        inv.invite_token,
    )

    return {
        "id": str(inv.id),
        "invited_email": inv.invited_email,
        "employee_name": inv.employee_name,
        "employee_ref": inv.employee_ref,
        "invite_code": inv.invite_code,
        "invite_token": inv.invite_token,
        "invite_url_path": f"/invite/{inv.invite_token}",
        "status": inv.status,
        "expires_at": inv.expires_at.isoformat(),
    }


@router.delete("/{org_id}/employees/{link_id}")
async def revoke_employee_link(
    org_id: uuid.UUID,
    link_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _require_org_role(db, org_id, user, {"owner", "hr"})
    inv = (
        await db.execute(select(OrgEmployee).where(OrgEmployee.id == link_id, OrgEmployee.org_id == org_id))
    ).scalar_one_or_none()
    if not inv:
        raise HTTPException(status_code=404, detail="Lien ou invitation introuvable")
    inv.status = "revoked"
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="org.employee_revoked",
        resource_type="org_employee",
        resource_id=str(inv.id),
    )
    await db.commit()
    return {"ok": True}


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
    resolved_items: list[tuple[uuid.UUID, str, str]] = []
    for item in body.items:
        if item.employee_link_id:
            link_row = (
                await db.execute(
                    select(OrgEmployee, User)
                    .join(User, User.id == OrgEmployee.user_id)
                    .where(
                        OrgEmployee.id == item.employee_link_id,
                        OrgEmployee.org_id == org_id,
                        OrgEmployee.status == "linked",
                    )
                )
            ).one_or_none()
            if not link_row:
                raise HTTPException(status_code=400, detail="Collaborateur lié introuvable ou non encore connecté")
            _, linked_user = link_row
            resolved_items.append((item.document_id, linked_user.email, linked_user.reception_code))
        else:
            if not item.recipient_email or not item.recipient_code:
                raise HTTPException(status_code=400, detail="Sélectionnez un collaborateur lié ou renseignez e-mail et code")
            resolved_items.append((item.document_id, item.recipient_email.lower().strip(), item.recipient_code.strip()))

    batch = PayrollBatch(
        org_id=org_id,
        created_by=user.id,
        campaign=body.campaign.strip(),
        status="queued",
        total_items=len(resolved_items),
    )
    db.add(batch)
    await db.flush()
    for doc_id, r_email, r_code in resolved_items:
        db.add(
            PayrollItem(
                batch_id=batch.id,
                source_document_id=doc_id,
                recipient_email=r_email,
                recipient_code=r_code,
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
        metadata={"campaign": batch.campaign, "count": len(resolved_items)},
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


# ---------------------------------------------------------------------------
# Public & Personal Invitation / Auto-Link Endpoints
# ---------------------------------------------------------------------------

@invites_router.get("/invites/{token_or_code}")
async def preview_invite(token_or_code: str, db: AsyncSession = Depends(get_db)):
    inv, org = await _find_active_invite(db, token_or_code)
    return {
        "org_name": org.name,
        "org_verified": org.verified,
        "market_code": org.market_code,
        "invited_email": inv.invited_email,
        "employee_name": inv.employee_name,
        "employee_ref": inv.employee_ref,
        "invite_code": inv.invite_code,
        "status": inv.status,
        "expires_at": inv.expires_at.isoformat(),
    }


@invites_router.post("/invites/accept-new", status_code=201)
async def accept_invite_new_account(
    body: InviteAcceptNewRequest,
    req: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    inv, org = await _find_active_invite(db, body.token_or_code)
    existing = (await db.execute(select(User.id).where(User.email == inv.invited_email))).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=409,
            detail="Un compte existe déjà avec cette adresse e-mail. Connectez-vous pour lier votre coffre.",
        )

    market = get_market(org.market_code)
    user = User(
        email=inv.invited_email,
        password_hash=hash_password(body.password),
        full_name=(body.full_name or inv.employee_name).strip(),
        market_code=org.market_code,
        account_type="employee",
        email_verified=True,
        reception_code=generate_opaque_token(16),
    )
    db.add(user)
    await db.flush()

    for cat in market["categories"]:
        db.add(Folder(user_id=user.id, name=cat, is_system=True))
    db.add(Subscription(user_id=user.id, market_code=org.market_code, plan_name="Gratuit"))

    replaced = await _link_user_to_org_invite(db, inv, org, user, client_ip(req))
    tokens = await _issue_session_tokens(db, user, req, response, "web")
    await db.commit()
    return {
        **tokens,
        "user": await _build_user_payload(db, user),
        "organization_name": org.name,
        "replaced_employers": replaced,
    }


@invites_router.post("/invites/accept-login")
async def accept_invite_existing_login(
    body: InviteAcceptLoginRequest,
    req: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    inv, org = await _find_active_invite(db, body.token_or_code)
    email = body.email.lower().strip()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=403, detail="Identifiants incorrects")

    await _verify_second_factor(db, user, body.otp)
    replaced = await _link_user_to_org_invite(db, inv, org, user, client_ip(req))
    tokens = await _issue_session_tokens(db, user, req, response, "web")
    await db.commit()
    return {
        **tokens,
        "user": await _build_user_payload(db, user),
        "organization_name": org.name,
        "replaced_employers": replaced,
    }


@invites_router.post("/invites/claim")
async def claim_invite_authenticated(
    body: InviteClaimRequest,
    req: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    inv, org = await _find_active_invite(db, body.code_or_token)
    replaced = await _link_user_to_org_invite(db, inv, org, user, client_ip(req))
    await db.commit()
    return {
        "ok": True,
        "organization_name": org.name,
        "org_id": str(org.id),
        "replaced_employers": replaced,
    }


@invites_router.get("/me/employers")
async def list_my_employers(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(
            select(OrgEmployee, Organization)
            .join(Organization, Organization.id == OrgEmployee.org_id)
            .where(OrgEmployee.user_id == user.id, OrgEmployee.status.in_(["linked", "former"]))
            .order_by((OrgEmployee.status == "linked").desc(), OrgEmployee.linked_at.desc())
        )
    ).all()
    return [
        {
            "id": str(inv.id),
            "org_id": str(org.id),
            "org_name": org.name,
            "org_verified": org.verified,
            "employee_ref": inv.employee_ref,
            "status": inv.status,
            "is_active": inv.status == "linked",
            "linked_at": inv.linked_at.isoformat() if inv.linked_at else None,
            "ended_at": inv.ended_at.isoformat() if inv.ended_at else None,
        }
        for inv, org in rows
    ]


@invites_router.delete("/me/employers/{link_id}")
async def unlink_my_employer(
    link_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    inv = (
        await db.execute(select(OrgEmployee).where(OrgEmployee.id == link_id, OrgEmployee.user_id == user.id))
    ).scalar_one_or_none()
    if not inv:
        raise HTTPException(status_code=404, detail="Liaison introuvable")
    inv.status = "revoked"
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="org.employee_unlinked",
        resource_type="org_employee",
        resource_id=str(inv.id),
    )
    await db.commit()
    return {"ok": True}
