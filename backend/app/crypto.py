from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import uuid
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, VerificationError, InvalidHashError
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.twofactor.hotp import HOTP

_ph = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)


def hash_password(plain: str) -> str:
    return _ph.hash(plain)


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return _ph.verify(hashed, plain)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def generate_opaque_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def sha256_hex(data: str | bytes) -> str:
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return hashlib.sha256(raw).hexdigest()


class KeyRing:
    """Envelope encryption with KEK versioning for seamless key rotation."""

    def __init__(self, active_version: int, keys: dict[int, bytes]) -> None:
        if active_version not in keys:
            raise ValueError(f"Active KEK version {active_version} missing from keyring")
        for ver, key in keys.items():
            if len(key) != 32:
                raise ValueError(f"KEK v{ver} must be 32 bytes")
        self.active_version = active_version
        self._keys = dict(keys)

    def _encrypt_with(self, key: bytes, plaintext: bytes, aad: bytes) -> bytes:
        nonce = os.urandom(12)
        return nonce + AESGCM(key).encrypt(nonce, plaintext, aad)

    def _decrypt_with(self, key: bytes, blob: bytes, aad: bytes) -> bytes:
        return AESGCM(key).decrypt(blob[:12], blob[12:], aad)

    def encrypt_envelope(self, plaintext: bytes, aad: bytes) -> tuple[bytes, str, int]:
        """Generate a unique DEK, encrypt payload with DEK, wrap DEK with active KEK."""
        dek = AESGCM.generate_key(bit_length=256)
        ciphertext = self._encrypt_with(dek, plaintext, aad)
        ver = self.active_version
        wrapped = self._encrypt_with(self._keys[ver], dek, f"kek-v{ver}:".encode() + aad)
        return ciphertext, base64.b64encode(wrapped).decode("ascii"), ver

    def decrypt_envelope(self, ciphertext: bytes, wrapped_dek_b64: str, kek_version: int, aad: bytes) -> bytes:
        if kek_version not in self._keys:
            raise KeyError(f"KEK version {kek_version} not available")
        wrapped = base64.b64decode(wrapped_dek_b64)
        dek = self._decrypt_with(self._keys[kek_version], wrapped, f"kek-v{kek_version}:".encode() + aad)
        return self._decrypt_with(dek, ciphertext, aad)

    def rewrap_dek(self, wrapped_dek_b64: str, old_version: int, aad: bytes) -> tuple[str, int]:
        """Re-encrypt an existing DEK under the active KEK without touching document bytes."""
        wrapped = base64.b64decode(wrapped_dek_b64)
        dek = self._decrypt_with(self._keys[old_version], wrapped, f"kek-v{old_version}:".encode() + aad)
        ver = self.active_version
        new_wrapped = self._encrypt_with(self._keys[ver], dek, f"kek-v{ver}:".encode() + aad)
        return base64.b64encode(new_wrapped).decode("ascii"), ver

    def encrypt_secret(self, plaintext: str, aad: bytes) -> str:
        blob = self._encrypt_with(self._keys[self.active_version], plaintext.encode("utf-8"), aad)
        return f"v{self.active_version}:" + base64.b64encode(blob).decode("ascii")

    def decrypt_secret(self, encoded: str, aad: bytes) -> str:
        ver_str, b64 = encoded.split(":", 1)
        ver = int(ver_str.lstrip("v"))
        return self._decrypt_with(self._keys[ver], base64.b64decode(b64), aad).decode("utf-8")


def create_access_token(
    secret: str,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    email: str,
    market_code: str,
    ttl_seconds: int = 900,
) -> str:
    now_ts = int(time.time())
    payload = {
        "sub": str(user_id),
        "sid": str(session_id),
        "email": email,
        "market": market_code,
        "jti": str(uuid.uuid4()),
        "iat": now_ts,
        "exp": now_ts + ttl_seconds,
        "typ": "access",
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def decode_access_token(secret: str, token: str) -> dict[str, Any]:
    payload = jwt.decode(token, secret, algorithms=["HS256"], options={"require": ["sub", "sid", "exp"]})
    if payload.get("typ") != "access":
        raise jwt.InvalidTokenError("Invalid token type")
    return payload


def totp_generate_secret() -> str:
    return base64.b32encode(os.urandom(20)).decode("ascii").rstrip("=")


def totp_uri(secret_b32: str, email: str, issuer: str = "Secupapper") -> str:
    from urllib.parse import quote
    label = quote(f"{issuer}:{email}")
    return f"otpauth://totp/{label}?secret={secret_b32}&issuer={quote(issuer)}&digits=6&period=30"


def _secret_bytes(secret_b32: str) -> bytes:
    pad = "=" * ((8 - len(secret_b32) % 8) % 8)
    return base64.b32decode(secret_b32.upper() + pad)


def totp_verify(secret_b32: str, code: str, last_step: int | None = None, at_time: int | None = None) -> int | None:
    """Return accepted 30s time step if valid and not replayed, else None."""
    cleaned = code.strip().replace(" ", "")
    if len(cleaned) != 6 or not cleaned.isdigit():
        return None
    hotp = HOTP(_secret_bytes(secret_b32), 6, hashes.SHA1())
    current_step = (at_time if at_time is not None else int(time.time())) // 30
    for delta in (0, -1, 1):
        step = current_step + delta
        if last_step is not None and step <= last_step:
            continue
        expected = hotp.generate(step).decode("ascii")
        if hmac.compare_digest(expected, cleaned):
            return step
    return None


def generate_backup_codes(count: int = 8) -> list[str]:
    return [f"{secrets.token_hex(2).upper()}-{secrets.token_hex(2).upper()}" for _ in range(count)]


class Ed25519Signer:
    def __init__(self, seed_32: bytes) -> None:
        self._priv = Ed25519PrivateKey.from_private_bytes(seed_32)
        self.public_key_hex = self._priv.public_key().public_bytes_raw().hex()

    def sign_json(self, payload: dict[str, Any]) -> dict[str, Any]:
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        sig = base64.b64encode(self._priv.sign(canonical)).decode("ascii")
        return {
            "algorithm": "Ed25519",
            "public_key": self.public_key_hex,
            "signature": sig,
            "payload": payload,
        }

    @staticmethod
    def verify_json(envelope: dict[str, Any], expected_public_key_hex: str) -> bool:
        if envelope.get("public_key") != expected_public_key_hex:
            return False
        canonical = json.dumps(envelope["payload"], sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        sig = base64.b64decode(envelope["signature"], validate=True)
        pub = Ed25519PublicKey.from_public_bytes(bytes.fromhex(expected_public_key_hex))
        try:
            pub.verify(sig, canonical)
            return True
        except Exception:
            return False


GENESIS_HASH = "0" * 64


def compute_audit_hash(prev_hash: str, record: dict[str, Any]) -> str:
    canonical = json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return sha256_hex(f"{prev_hash}|{canonical}")
