from __future__ import annotations

import json
import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest

from app.config import get_settings
from app.db import check_db
from app.modules import admin, audit, auth, billing, collection, hr_payroll, sharing, vault
from app.redis_client import check_redis, close_redis
from app.storage import check_storage, ensure_buckets

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("secupapper.api")

REQ_COUNT = Counter("secupapper_http_requests_total", "HTTP requests", ["method", "status"])
REQ_LATENCY = Histogram("secupapper_http_request_duration_seconds", "HTTP request latency", ["method"])


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        await ensure_buckets()
    except Exception as exc:
        logger.warning(json.dumps({"event": "bucket_init_warning", "error": str(exc)}))
    logger.info(json.dumps({"event": "api_started", "env": get_settings().app_env}))
    yield
    await close_redis()


app = FastAPI(
    title="Secupapper API",
    version="2.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)


@app.middleware("http")
async def security_and_logging_middleware(req: Request, call_next):
    req_id = req.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    res: Response = await call_next(req)
    elapsed = time.perf_counter() - start
    REQ_COUNT.labels(method=req.method, status=str(res.status_code)).inc()
    REQ_LATENCY.labels(method=req.method).observe(elapsed)
    res.headers.update(
        {
            "X-Request-ID": req_id,
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "SAMEORIGIN",
        }
    )
    if req.url.path.startswith("/api/"):
        res.headers["Cache-Control"] = "no-store"
    logger.info(
        json.dumps(
            {
                "event": "http_request",
                "req_id": req_id,
                "method": req.method,
                "path": req.url.path,
                "status": res.status_code,
                "ms": round(elapsed * 1000, 1),
            }
        )
    )
    return res


@app.get("/healthz", tags=["ops"])
async def healthz():
    return {"status": "ok"}


@app.get("/readyz", tags=["ops"])
async def readyz(response: Response):
    checks: dict[str, bool] = {}
    for name, fn in (("postgres", check_db), ("redis", check_redis), ("minio", check_storage)):
        try:
            checks[name] = bool(await fn())
        except Exception:
            checks[name] = False
    ready = all(checks.values())
    if not ready:
        response.status_code = 503
    return {"ready": ready, "checks": checks}


@app.get("/metrics", tags=["ops"])
async def metrics():
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)


app.include_router(auth.router)
app.include_router(vault.router)
app.include_router(sharing.router)
app.include_router(hr_payroll.router)
app.include_router(hr_payroll.invites_router)
app.include_router(billing.router)
app.include_router(collection.router)
app.include_router(audit.router)
app.include_router(admin.router)
