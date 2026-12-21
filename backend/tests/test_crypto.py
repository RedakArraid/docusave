import os

from app.crypto import (
    GENESIS_HASH,
    Ed25519Signer,
    KeyRing,
    compute_audit_hash,
    generate_backup_codes,
    hash_password,
    totp_generate_secret,
    totp_verify,
    verify_password,
)


def test_argon2id_password_roundtrip():
    hashed = hash_password("MonSuperMotDePasse2026!")
    assert hashed.startswith("$argon2id$")
    assert verify_password("MonSuperMotDePasse2026!", hashed)
    assert not verify_password("MauvaisMotDePasse!", hashed)


def test_envelope_encryption_and_kek_rotation():
    kek1 = os.urandom(32)
    kek2 = os.urandom(32)
    ring_v1 = KeyRing(1, {1: kek1})
    aad = b"user-1/doc-1"
    plaintext = b"Bulletin confidentiel Abidjan 2026"
    ct, wrapped_v1, ver = ring_v1.encrypt_envelope(plaintext, aad)
    assert ver == 1
    assert ct != plaintext
    assert ring_v1.decrypt_envelope(ct, wrapped_v1, ver, aad) == plaintext

    # Rotate active KEK to v2 while keeping v1 for decryption & DEK rewrap
    ring_v2 = KeyRing(2, {1: kek1, 2: kek2})
    assert ring_v2.decrypt_envelope(ct, wrapped_v1, 1, aad) == plaintext
    wrapped_v2, new_ver = ring_v2.rewrap_dek(wrapped_v1, 1, aad)
    assert new_ver == 2
    assert ring_v2.decrypt_envelope(ct, wrapped_v2, 2, aad) == plaintext


def test_totp_verify_and_replay_protection():
    import time
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.twofactor.hotp import HOTP
    import base64

    secret = totp_generate_secret()
    pad = "=" * ((8 - len(secret) % 8) % 8)
    raw = base64.b32decode(secret + pad)
    now_ts = int(time.time())
    step = now_ts // 30
    code = HOTP(raw, 6, hashes.SHA1()).generate(step).decode()

    accepted_step = totp_verify(secret, code, at_time=now_ts)
    assert accepted_step == step
    # Replay of same step must be rejected
    assert totp_verify(secret, code, last_step=accepted_step, at_time=now_ts) is None


def test_ed25519_sign_and_verify():
    signer = Ed25519Signer(os.urandom(32))
    env = signer.sign_json({"account": "test@secupapper.local", "docs": 3})
    assert Ed25519Signer.verify_json(env, signer.public_key_hex)
    tampered = {**env, "payload": {"account": "test@secupapper.local", "docs": 999}}
    assert not Ed25519Signer.verify_json(tampered, signer.public_key_hex)


def test_audit_hash_chain():
    h1 = compute_audit_hash(GENESIS_HASH, {"action": "auth.register", "user": "u1"})
    h2 = compute_audit_hash(h1, {"action": "document.uploaded", "user": "u1"})
    assert h1 != h2
    assert compute_audit_hash(GENESIS_HASH, {"action": "auth.tampered", "user": "u1"}) != h1
    assert len(generate_backup_codes(8)) == 8
