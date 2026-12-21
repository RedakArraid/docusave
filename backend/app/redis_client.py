from __future__ import annotations

import json
import logging
from typing import Any

import redis.asyncio as aioredis

from app.config import get_settings

logger = logging.getLogger("secupapper.redis")

JOB_QUEUE_KEY = "secupapper:jobs"
REVOKED_PREFIX = "secupapper:revoked:"
RATE_PREFIX = "secupapper:rl:"
IDEMP_PREFIX = "secupapper:idemp:"

_pool: aioredis.Redis | None = None


def get_redis() -> aioredis.Redis:
    global _pool
    if _pool is None:
        _pool = aioredis.from_url(get_settings().redis_url, decode_responses=True)
    return _pool


async def close_redis() -> None:
    global _pool
    if _pool is not None:
        await _pool.aclose()
        _pool = None


async def check_redis() -> bool:
    return bool(await get_redis().ping())


async def rate_limit(key: str, max_requests: int, window_seconds: int = 60) -> bool:
    """Return True if allowed, False if rate limit exceeded."""
    r = get_redis()
    full_key = f"{RATE_PREFIX}{key}"
    async with r.pipeline(transaction=True) as pipe:
        pipe.incr(full_key)
        pipe.expire(full_key, window_seconds, nx=True)
        count, _ = await pipe.execute()
    return int(count) <= max_requests


async def mark_session_revoked(session_id: str, ttl_seconds: int = 960) -> None:
    await get_redis().setex(f"{REVOKED_PREFIX}{session_id}", ttl_seconds, "1")


async def is_session_revoked(session_id: str) -> bool:
    return bool(await get_redis().exists(f"{REVOKED_PREFIX}{session_id}"))


async def acquire_idempotency_key(key: str, ttl_seconds: int = 86400) -> bool:
    return bool(await get_redis().set(f"{IDEMP_PREFIX}{key}", "1", nx=True, ex=ttl_seconds))


async def enqueue_job(job_type: str, payload: dict[str, Any]) -> None:
    message = json.dumps({"type": job_type, "payload": payload})
    await get_redis().lpush(JOB_QUEUE_KEY, message)


async def dequeue_job(timeout: int = 2) -> dict[str, Any] | None:
    item = await get_redis().brpop(JOB_QUEUE_KEY, timeout=timeout)
    if not item:
        return None
    _, raw = item
    return json.loads(raw)
