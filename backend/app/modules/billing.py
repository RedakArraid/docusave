from __future__ import annotations

import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import record_audit
from app.db import get_db
from app.deps import get_current_user
from app.markets import get_market, list_markets
from app.models import PaymentOrder, Subscription, User, utcnow
from app.providers.adapters import CinetPayAdapter, provider_statuses
from app.redis_client import acquire_idempotency_key

router = APIRouter(prefix="/api/v1", tags=["billing"])


class CheckoutRequest(BaseModel):
    plan_name: str


@router.get("/markets")
async def get_all_markets():
    return {"markets": list_markets(), "providers": provider_statuses()}


@router.get("/billing/plans")
async def get_plans(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    market = get_market(user.market_code)
    sub = (await db.execute(select(Subscription).where(Subscription.user_id == user.id))).scalar_one_or_none()
    return {
        "market": market,
        "current_plan": sub.plan_name if sub else "Gratuit",
        "expires_at": sub.expires_at.isoformat() if (sub and sub.expires_at) else None,
        "checkout_configured": CinetPayAdapter().configured(),
    }


@router.get("/billing/orders")
async def list_orders(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(select(PaymentOrder).where(PaymentOrder.user_id == user.id).order_by(PaymentOrder.created_at.desc()).limit(30))
    ).scalars().all()
    return [
        {
            "id": str(o.id),
            "reference": o.reference,
            "plan_name": o.plan_name,
            "amount": o.amount,
            "currency": o.currency,
            "provider": o.provider,
            "status": o.status,
            "created_at": o.created_at.isoformat(),
            "paid_at": o.paid_at.isoformat() if o.paid_at else None,
        }
        for o in rows
    ]


@router.post("/billing/checkout", status_code=201)
async def create_checkout(body: CheckoutRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    market = get_market(user.market_code)
    plan = market["plans"].get(body.plan_name)
    if not plan or int(plan["price"]) <= 0:
        raise HTTPException(status_code=400, detail="Offre payante invalide pour votre pays")

    adapter = CinetPayAdapter()
    reference = f"SP-{secrets.token_hex(8).upper()}"
    order = PaymentOrder(
        reference=reference,
        user_id=user.id,
        market_code=user.market_code,
        plan_name=body.plan_name,
        amount=int(plan["price"]),
        currency=market["currency"],
        provider=market.get("checkout") or "manual",
        status="pending" if adapter.configured() else "awaiting_provider",
    )
    db.add(order)
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="billing.checkout_created",
        resource_type="order",
        resource_id=reference,
        metadata={"plan": body.plan_name, "amount": order.amount, "currency": order.currency},
    )
    await db.commit()

    if not adapter.configured():
        return {
            "reference": reference,
            "status": order.status,
            "payment_url": None,
            "message": "Commande enregistrée. Configurez CINETPAY_API_KEY, CINETPAY_SITE_ID et PUBLIC_URL en HTTPS pour activer le guichet Mobile Money.",
        }

    res = await adapter.create_checkout(reference, order.amount, order.currency, f"Secupapper {body.plan_name}")
    return {"reference": reference, "status": "pending", "payment_url": res.get("payment_url")}


@router.post("/billing/webhooks/cinetpay")
async def cinetpay_webhook(req: Request, db: AsyncSession = Depends(get_db)):
    form = await req.form()
    reference = str(form.get("cpm_trans_id") or "").strip()
    if not reference:
        return {"ok": False}

    # Strict idempotency guard via Redis
    if not await acquire_idempotency_key(f"cinetpay:{reference}", ttl_seconds=30):
        return {"ok": True, "deduplicated": True}

    order = (await db.execute(select(PaymentOrder).where(PaymentOrder.reference == reference))).scalar_one_or_none()
    if not order or order.status == "paid":
        return {"ok": True}

    adapter = CinetPayAdapter()
    if not adapter.configured():
        return {"ok": False, "detail": "provider_unconfigured"}

    check = await adapter.verify_payment(reference)
    data = check.get("data", {})
    if data.get("status") == "ACCEPTED" and int(data.get("amount", 0)) == order.amount and data.get("currency") == order.currency:
        order.status = "paid"
        order.paid_at = utcnow()
        if order.user_id:
            sub = (await db.execute(select(Subscription).where(Subscription.user_id == order.user_id))).scalar_one_or_none()
            base_dt = sub.expires_at if (sub and sub.expires_at and sub.expires_at > utcnow()) else utcnow()
            new_exp = base_dt + timedelta(days=30)
            if sub:
                sub.plan_name = order.plan_name
                sub.expires_at = new_exp
            else:
                db.add(Subscription(user_id=order.user_id, market_code=order.market_code, plan_name=order.plan_name, expires_at=new_exp))
        await db.commit()
    return {"ok": True}
