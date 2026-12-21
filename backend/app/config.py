from __future__ import annotations

import base64
import hashlib
import json
import logging
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger("secupapper.config")


def _dev_derived_key(label: str) -> bytes:
    """Deterministic fallback key strictly for local development when env keys are omitted."""
    return hashlib.sha256(f"secupapper-v2-dev-only:{label}".encode()).digest()


def _parse_key_bytes(raw: str) -> bytes:
    raw = raw.strip()
    if len(raw) == 64:
        return bytes.fromhex(raw)
    decoded = base64.b64decode(raw)
    if len(decoded) != 32:
        raise ValueError("Encryption key must decode to exactly 32 bytes")
    return decoded


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = "development"
    public_url: str = "http://127.0.0.1:8010"
    cookie_secure: bool = False
    default_market: str = "CI"

    # Database & Redis
    database_url: str = "postgresql+asyncpg://secupapper:secupapper_dev_password@postgres:5432/secupapper"
    redis_url: str = "redis://redis:6379/0"

    # S3 / MinIO
    s3_endpoint_url: str = "http://minio:9000"
    s3_access_key: str = "secupapper"
    s3_secret_key: str = "secupapper_minio_secret"
    s3_region: str = "us-east-1"
    s3_bucket_quarantine: str = "secupapper-quarantine"
    s3_bucket_vault: str = "secupapper-vault"
    s3_bucket_archive: str = "secupapper-archive"

    # Cryptography
    jwt_secret: str = ""
    access_token_ttl_seconds: int = 900  # 15 minutes
    refresh_token_ttl_seconds: int = 60 * 60 * 24 * 14  # 14 days
    kek_active_version: int = 1
    kek_v1: str = ""
    previous_keks_json: str = "{}"
    ed25519_private_key_hex: str = ""

    # SMTP
    smtp_host: str = "mailpit"
    smtp_port: int = 1025
    smtp_from: str = "noreply@secupapper.local"
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_tls: bool = False

    # Antivirus (optional ClamAV)
    clamav_host: str = ""
    clamav_port: int = 3310

    # OCR
    ocr_lang: str = "fra+eng"
    ocr_max_pages: int = 20
    ocr_max_chars: int = 200_000

    # Limits
    max_upload_mb: int = 25
    chunk_size_bytes: int = 1024 * 1024  # 1 MB
    default_quota_mb: int = 500
    admin_emails: str = ""

    # External providers (optional)
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_verify_sid: str = ""
    cinetpay_api_key: str = ""
    cinetpay_site_id: str = ""
    stripe_secret_key: str = ""
    dropbox_sign_key: str = ""
    sign_live: bool = False
    jin_url: str = ""
    jin_extract_token: str = ""

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() == "production"

    def resolve_jwt_secret(self) -> str:
        if self.jwt_secret:
            return self.jwt_secret
        if self.is_production:
            raise RuntimeError("JWT_SECRET must be set in production")
        logger.warning("Using development fallback JWT secret; set JWT_SECRET in production.")
        return base64.urlsafe_b64encode(_dev_derived_key("jwt")).decode()

    def resolve_kek_ring(self) -> tuple[int, dict[int, bytes]]:
        ring: dict[int, bytes] = {}
        if self.previous_keks_json:
            extra = json.loads(self.previous_keks_json)
            for k, v in extra.items():
                ring[int(k)] = _parse_key_bytes(str(v))
        if self.kek_v1:
            ring[self.kek_active_version] = _parse_key_bytes(self.kek_v1)
        elif self.kek_active_version not in ring:
            if self.is_production:
                raise RuntimeError("KEK_V1 must be set in production")
            logger.warning("Using development fallback KEK; set KEK_V1 in production.")
            ring[self.kek_active_version] = _dev_derived_key(f"kek-v{self.kek_active_version}")
        return self.kek_active_version, ring

    def resolve_ed25519_seed(self) -> bytes:
        if self.ed25519_private_key_hex:
            seed = bytes.fromhex(self.ed25519_private_key_hex.strip())
            if len(seed) != 32:
                raise ValueError("ED25519_PRIVATE_KEY_HEX must be 32 bytes (64 hex chars)")
            return seed
        if self.is_production:
            raise RuntimeError("ED25519_PRIVATE_KEY_HEX must be set in production")
        logger.warning("Using development fallback Ed25519 key; set ED25519_PRIVATE_KEY_HEX in production.")
        return _dev_derived_key("ed25519")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
