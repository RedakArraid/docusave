from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

_CATALOG_PATH = Path(__file__).parent / "countries.json"
MARKETS: dict[str, dict[str, Any]] = json.loads(_CATALOG_PATH.read_text(encoding="utf-8"))


def get_market(code: str) -> dict[str, Any]:
    normalized = (code or "").strip().upper()
    if normalized not in MARKETS:
        raise ValueError(f"Unsupported market code: {code}")
    return MARKETS[normalized]


def list_markets() -> list[dict[str, Any]]:
    return list(MARKETS.values())


def validate_phone(market_code: str, raw_phone: str) -> str:
    market = get_market(market_code)
    cleaned = re.sub(r"[\s().-]", "", raw_phone.strip())
    prefix = market["prefix"]
    if not cleaned.startswith(prefix) or not re.fullmatch(market["mobile"], cleaned[len(prefix):]):
        raise ValueError(f"Numéro invalide pour {market['label']} (format attendu {prefix}...)")
    return cleaned


def quota_bytes_for_plan(market_code: str, plan_name: str, default_mb: int = 500) -> int:
    market = get_market(market_code)
    plan = market["plans"].get(plan_name)
    mb = max(default_mb, int(plan["quota_mb"])) if plan else default_mb
    return mb * 1024 * 1024
