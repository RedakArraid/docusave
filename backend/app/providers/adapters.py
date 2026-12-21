from __future__ import annotations

from typing import Any

import httpx

from app.config import get_settings


def provider_statuses() -> dict[str, dict[str, Any]]:
    s = get_settings()
    return {
        "clamav": {"configured": bool(s.clamav_host), "host": s.clamav_host or None},
        "smtp": {"configured": bool(s.smtp_host), "host": s.smtp_host or None},
        "twilio_sms": {
            "configured": bool(s.twilio_account_sid and s.twilio_auth_token and s.twilio_verify_sid)
        },
        "cinetpay": {
            "configured": bool(s.cinetpay_api_key and s.cinetpay_site_id and s.public_url.startswith("https://"))
        },
        "stripe_identity": {"configured": bool(s.stripe_secret_key)},
        "dropbox_sign": {"configured": bool(s.dropbox_sign_key), "live": s.sign_live},
        "jin_extract": {"configured": bool(s.jin_url.startswith("https://") and s.jin_extract_token)},
    }


class CinetPayAdapter:
    base_url = "https://api-checkout.cinetpay.com/v2/payment"

    def configured(self) -> bool:
        s = get_settings()
        return bool(s.cinetpay_api_key and s.cinetpay_site_id and s.public_url.startswith("https://"))

    async def create_checkout(self, reference: str, amount: int, currency: str, description: str) -> dict[str, Any]:
        s = get_settings()
        if not self.configured():
            return {"configured": False, "payment_url": None}
        base = s.public_url.rstrip("/")
        async with httpx.AsyncClient(timeout=20) as client:
            res = await client.post(
                self.base_url,
                json={
                    "apikey": s.cinetpay_api_key,
                    "site_id": s.cinetpay_site_id,
                    "transaction_id": reference,
                    "amount": amount,
                    "currency": currency,
                    "description": description,
                    "channels": "MOBILE_MONEY",
                    "notify_url": f"{base}/api/v1/billing/webhooks/cinetpay",
                    "return_url": f"{base}/billing?payment={reference}",
                },
            )
            res.raise_for_status()
            data = res.json()
            return {"configured": True, "payment_url": data.get("data", {}).get("payment_url"), "raw": data}

    async def verify_payment(self, reference: str) -> dict[str, Any]:
        s = get_settings()
        if not self.configured():
            return {"configured": False, "status": "UNCONFIGURED"}
        async with httpx.AsyncClient(timeout=20) as client:
            res = await client.post(
                f"{self.base_url}/check",
                json={
                    "apikey": s.cinetpay_api_key,
                    "site_id": s.cinetpay_site_id,
                    "transaction_id": reference,
                },
            )
            res.raise_for_status()
            return {"configured": True, "data": res.json().get("data", {})}


class TwilioVerifyAdapter:
    def configured(self) -> bool:
        s = get_settings()
        return bool(s.twilio_account_sid and s.twilio_auth_token and s.twilio_verify_sid)

    async def send_otp(self, phone: str) -> bool:
        s = get_settings()
        if not self.configured():
            return False
        url = f"https://verify.twilio.com/v2/Services/{s.twilio_verify_sid}/Verifications"
        async with httpx.AsyncClient(timeout=15) as client:
            res = await client.post(url, data={"To": phone, "Channel": "sms"}, auth=(s.twilio_account_sid, s.twilio_auth_token))
            res.raise_for_status()
            return res.json().get("status") == "pending"

    async def check_otp(self, phone: str, code: str) -> bool:
        s = get_settings()
        if not self.configured():
            return False
        url = f"https://verify.twilio.com/v2/Services/{s.twilio_verify_sid}/VerificationCheck"
        async with httpx.AsyncClient(timeout=15) as client:
            res = await client.post(
                url,
                data={"To": phone, "Code": code},
                auth=(s.twilio_account_sid, s.twilio_auth_token),
            )
            res.raise_for_status()
            return res.json().get("status") == "approved"
