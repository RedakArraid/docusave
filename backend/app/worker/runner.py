from __future__ import annotations

import asyncio
import io
import json
import logging
import re
import subprocess
import uuid
import zipfile
from datetime import timedelta

from PIL import Image
from pypdf import PdfReader
from sqlalchemy import func, select, update

from app.audit_log import record_audit
from app.config import get_settings
from app.crypto import sha256_hex
from app.db import AsyncSessionLocal
from app.deps import get_keyring
from app.mailer import send_delivery_notification
from app.models import (
    Delivery,
    Document,
    ExportJob,
    Folder,
    Organization,
    OutboxEvent,
    PayrollBatch,
    PayrollItem,
    User,
    utcnow,
)
from app.providers.clamav import scan_bytes
from app.redis_client import close_redis, dequeue_job
from app.storage import delete_object, ensure_buckets, get_bytes, put_bytes

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("secupapper.worker")


def _extract_text_sync(raw: bytes, ext: str) -> str:
    s = get_settings()
    extracted = ""
    if ext == "pdf":
        # Fast path: embedded text extraction via pypdf
        try:
            reader = PdfReader(io.BytesIO(raw))
            chunks = []
            for page in reader.pages[: s.ocr_max_pages]:
                txt = page.extract_text() or ""
                if txt.strip():
                    chunks.append(txt.strip())
            extracted = "\n".join(chunks).strip()
        except Exception:
            extracted = ""

    # Fallback / image OCR via Poppler + Tesseract
    if not extracted:
        env = {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", "OMP_THREAD_LIMIT": "1"}
        if ext == "pdf":
            proc = subprocess.run(
                ["pdftoppm", "-scale-to", "2000", "-f", "1", "-l", str(min(s.ocr_max_pages, 10)), "-gray", "-"],
                input=raw,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                check=True,
                timeout=60,
                env=env,
            )
            images = proc.stdout
            pages = []
            while images and len(pages) < 10:
                header = re.match(rb"P5\s+(\d+)\s+(\d+)\s+255\s", images)
                if not header:
                    break
                end = header.end() + int(header[1]) * int(header[2])
                pages.append(images[:end])
                images = images[end:]
        else:
            with Image.open(io.BytesIO(raw)) as img:
                img.thumbnail((2500, 2500))
                buf = io.BytesIO()
                img.convert("L").save(buf, "PNG")
                pages = [buf.getvalue()]
        texts = []
        for page in pages:
            ocr_proc = subprocess.run(
                ["tesseract", "stdin", "stdout", "-l", s.ocr_lang],
                input=page,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                check=True,
                timeout=30,
                env=env,
            )
            txt = ocr_proc.stdout.decode("utf-8", errors="replace").strip()
            if txt:
                texts.append(txt)
        extracted = "\n".join(texts).strip()

    return extracted[: s.ocr_max_chars]


async def _run_ocr_for_doc(doc_id: uuid.UUID) -> None:
    async with AsyncSessionLocal() as db:
        doc = (await db.execute(select(Document).where(Document.id == doc_id))).scalar_one_or_none()
        if not doc or doc.status != "ready":
            return
        doc.ocr_status = "processing"
        await db.commit()

        try:
            encrypted = await get_bytes(doc.storage_bucket, doc.storage_key, doc.storage_version_id)
            aad = f"{doc.user_id}/{doc.id}".encode("utf-8")
            raw = get_keyring().decrypt_envelope(encrypted, doc.wrapped_dek or "", doc.kek_version, aad)
            text = await asyncio.to_thread(_extract_text_sync, raw, doc.ext)
            if text:
                doc.ocr_text_enc = get_keyring().encrypt_secret(text, f"ocr:{doc.id}".encode("utf-8"))
                doc.ocr_excerpt = " ".join(text.split())[:280]
                doc.ocr_status = "done"
            else:
                doc.ocr_excerpt = ""
                doc.ocr_status = "empty"
            full_index = f"{doc.name} {doc.source} {text}"
            await db.execute(
                update(Document)
                .where(Document.id == doc.id)
                .values(search_vector=func.to_tsvector("french", full_index))
            )
            await db.commit()
            logger.info(json.dumps({"event": "ocr_done", "doc_id": str(doc.id), "chars": len(text)}))
        except Exception as exc:
            doc.ocr_status = "failed"
            doc.error_message = str(exc)[:240]
            await db.commit()
            logger.error(json.dumps({"event": "ocr_failed", "doc_id": str(doc.id), "error": str(exc)}))


async def handle_document_ingest(payload: dict) -> None:
    doc_id = uuid.UUID(payload["document_id"])
    s = get_settings()
    async with AsyncSessionLocal() as db:
        doc = (await db.execute(select(Document).where(Document.id == doc_id))).scalar_one_or_none()
        if not doc or doc.status == "ready":
            return
        doc.status = "scanning"
        await db.commit()

        raw = await get_bytes(doc.storage_bucket, doc.storage_key, doc.storage_version_id)
        av_result = await scan_bytes(raw)
        doc.av_status = av_result
        if av_result.startswith("infected:"):
            doc.status = "infected"
            doc.error_message = f"Menace détectée ({av_result})"
            await delete_object(doc.storage_bucket, doc.storage_key)
            await record_audit(db, user_id=doc.user_id, actor_email="worker", action="document.infected", resource_type="document", resource_id=str(doc.id), metadata={"av": av_result})
            await db.commit()
            return

        # Envelope encrypt & move from quarantine -> vault bucket
        aad = f"{doc.user_id}/{doc.id}".encode("utf-8")
        ciphertext, wrapped_dek, kek_version = get_keyring().encrypt_envelope(raw, aad)
        vault_key = f"vault/{doc.user_id}/{doc.id}.enc"
        version_id = await put_bytes(s.s3_bucket_vault, vault_key, ciphertext, "application/octet-stream")
        old_bucket, old_key = doc.storage_bucket, doc.storage_key

        doc.storage_bucket = s.s3_bucket_vault
        doc.storage_key = vault_key
        doc.storage_version_id = version_id
        doc.wrapped_dek = wrapped_dek
        doc.kek_version = kek_version
        doc.status = "ready"
        await record_audit(
            db,
            user_id=doc.user_id,
            actor_email="worker",
            action="document.ready",
            resource_type="document",
            resource_id=str(doc.id),
            metadata={"av": av_result, "kek_version": kek_version},
        )
        await db.commit()

        if old_bucket == s.s3_bucket_quarantine:
            try:
                await delete_object(old_bucket, old_key)
            except Exception:
                pass
        logger.info(json.dumps({"event": "doc_ingested", "doc_id": str(doc.id), "av": av_result}))

    await _run_ocr_for_doc(doc_id)


async def handle_export_zip(payload: dict) -> None:
    export_id = uuid.UUID(payload["export_id"])
    s = get_settings()
    async with AsyncSessionLocal() as db:
        job = (await db.execute(select(ExportJob).where(ExportJob.id == export_id))).scalar_one_or_none()
        if not job or job.status == "ready":
            return
        job.status = "processing"
        await db.commit()
        try:
            rows = (
                await db.execute(
                    select(Document, Folder.name)
                    .outerjoin(Folder, Folder.id == Document.folder_id)
                    .where(Document.user_id == job.user_id, Document.trashed.is_(False), Document.status == "ready")
                )
            ).all()
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for doc, fname in rows:
                    enc = await get_bytes(doc.storage_bucket, doc.storage_key, doc.storage_version_id)
                    raw = get_keyring().decrypt_envelope(enc, doc.wrapped_dek or "", doc.kek_version, f"{doc.user_id}/{doc.id}".encode())
                    folder_part = (fname or "Sans-dossier").replace("/", "_")
                    zf.writestr(f"{folder_part}/{doc.name}.{doc.ext}", raw)
            data = buf.getvalue()
            key = f"exports/{job.user_id}/{job.id}.zip"
            await put_bytes(s.s3_bucket_quarantine, key, data, "application/zip")
            job.storage_bucket = s.s3_bucket_quarantine
            job.storage_key = key
            job.file_count = len(rows)
            job.size_bytes = len(data)
            job.status = "ready"
            job.completed_at = utcnow()
            await db.commit()
            logger.info(json.dumps({"event": "export_ready", "export_id": str(job.id), "files": len(rows)}))
        except Exception as exc:
            job.status = "failed"
            job.error = str(exc)[:240]
            await db.commit()


async def handle_payroll_batch(payload: dict) -> None:
    batch_id = uuid.UUID(payload["batch_id"])
    s = get_settings()
    async with AsyncSessionLocal() as db:
        batch = (await db.execute(select(PayrollBatch).where(PayrollBatch.id == batch_id))).scalar_one_or_none()
        if not batch or batch.status == "completed":
            return
        org = (await db.execute(select(Organization).where(Organization.id == batch.org_id))).scalar_one()
        batch.status = "processing"
        await db.commit()

        items = (await db.execute(select(PayrollItem).where(PayrollItem.batch_id == batch.id))).scalars().all()
        succeeded = 0
        failed = 0
        for item in items:
            if item.status == "delivered":
                succeeded += 1
                continue
            try:
                src = (await db.execute(select(Document).where(Document.id == item.source_document_id, Document.status == "ready"))).scalar_one_or_none()
                if not src:
                    raise ValueError("Document source introuvable ou non prêt")
                recipient = (
                    await db.execute(
                        select(User).where(
                            User.email == item.recipient_email,
                            User.reception_code == item.recipient_code,
                        )
                    )
                ).scalar_one_or_none()
                if not recipient:
                    raise ValueError("E-mail ou code de réception salarié invalide")

                enc = await get_bytes(src.storage_bucket, src.storage_key, src.storage_version_id)
                raw = get_keyring().decrypt_envelope(enc, src.wrapped_dek or "", src.kek_version, f"{src.user_id}/{src.id}".encode())

                # Avoid duplicate copy if already present in recipient vault
                digest = sha256_hex(raw)
                dup = (await db.execute(select(Document.id).where(Document.user_id == recipient.id, Document.sha256 == digest))).scalar_one_or_none()
                if dup:
                    raise ValueError("Document déjà présent dans le coffre du salarié")

                paie_folder = (
                    await db.execute(select(Folder).where(Folder.user_id == recipient.id, Folder.name == "Paie"))
                ).scalar_one_or_none()
                new_doc_id = uuid.uuid4()
                aad = f"{recipient.id}/{new_doc_id}".encode("utf-8")
                ct, wdek, kver = get_keyring().encrypt_envelope(raw, aad)
                vkey = f"vault/{recipient.id}/{new_doc_id}.enc"
                ver_id = await put_bytes(s.s3_bucket_vault, vkey, ct, "application/octet-stream")

                delivery = Delivery(
                    sender_user_id=batch.created_by,
                    sender_org_id=org.id,
                    sender_label=org.name,
                    recipient_user_id=recipient.id,
                    recipient_document_id=new_doc_id,
                    document_name=src.name,
                    sha256=digest,
                )
                db.add(delivery)
                await db.flush()

                new_doc = Document(
                    id=new_doc_id,
                    user_id=recipient.id,
                    folder_id=paie_folder.id if paie_folder else None,
                    name=src.name,
                    source=f"{org.name} · {batch.campaign}",
                    ext=src.ext,
                    mime_type=src.mime_type,
                    size_bytes=len(raw),
                    sha256=digest,
                    status="ready",
                    av_status=src.av_status,
                    ocr_status="queued",
                    storage_bucket=s.s3_bucket_vault,
                    storage_key=vkey,
                    storage_version_id=ver_id,
                    wrapped_dek=wdek,
                    kek_version=kver,
                    delivery_id=delivery.id,
                )
                db.add(new_doc)
                await db.flush()
                await db.execute(
                    update(Document)
                    .where(Document.id == new_doc_id)
                    .values(search_vector=func.to_tsvector("french", f"{new_doc.name} {new_doc.source}"))
                )
                item.status = "delivered"
                item.delivery_id = delivery.id
                item.error = ""
                succeeded += 1
                await db.commit()
                await send_delivery_notification(recipient.email, src.name, org.name)
            except Exception as exc:
                item.status = "failed"
                item.error = str(exc)[:240]
                failed += 1
                await db.commit()

        batch.succeeded_items = succeeded
        batch.failed_items = failed
        batch.status = "completed"
        batch.completed_at = utcnow()
        await db.commit()
        logger.info(json.dumps({"event": "payroll_completed", "batch_id": str(batch.id), "ok": succeeded, "failed": failed}))


async def dispatch_job(job_type: str, payload: dict) -> None:
    if job_type == "document.ingest":
        await handle_document_ingest(payload)
    elif job_type == "document.ocr":
        await _run_ocr_for_doc(uuid.UUID(payload["document_id"]))
    elif job_type == "export.zip":
        await handle_export_zip(payload)
    elif job_type == "payroll.batch":
        await handle_payroll_batch(payload)
    elif job_type == "storage.delete":
        await delete_object(payload["bucket"], payload["key"], payload.get("version_id"))
    else:
        logger.warning(json.dumps({"event": "unknown_job", "type": job_type}))


async def process_outbox_once() -> int:
    processed = 0
    async with AsyncSessionLocal() as db:
        rows = (
            await db.execute(
                select(OutboxEvent)
                .where(OutboxEvent.status == "pending", OutboxEvent.available_at <= utcnow())
                .order_by(OutboxEvent.created_at.asc())
                .limit(10)
                .with_for_update(skip_locked=True)
            )
        ).scalars().all()
        for ev in rows:
            ev.attempts += 1
            try:
                await dispatch_job(ev.job_type, ev.payload)
                ev.status = "done"
                ev.processed_at = utcnow()
                ev.last_error = ""
            except Exception as exc:
                ev.last_error = str(exc)[:240]
                if ev.attempts >= 5:
                    ev.status = "dead"
                else:
                    ev.available_at = utcnow() + timedelta(seconds=min(300, 5 * (2 ** ev.attempts)))
                logger.error(json.dumps({"event": "outbox_error", "id": str(ev.id), "type": ev.job_type, "error": str(exc)}))
            processed += 1
        await db.commit()
    return processed


async def run() -> None:
    await ensure_buckets()
    logger.info(json.dumps({"event": "worker_started"}))
    while True:
        try:
            job = await dequeue_job(timeout=2)
            if job:
                outbox_id = job.get("payload", {}).get("outbox_id")
                try:
                    await dispatch_job(job["type"], job["payload"])
                    if outbox_id:
                        async with AsyncSessionLocal() as db:
                            ev = (await db.execute(select(OutboxEvent).where(OutboxEvent.id == uuid.UUID(outbox_id)))).scalar_one_or_none()
                            if ev and ev.status != "done":
                                ev.status = "done"
                                ev.processed_at = utcnow()
                                await db.commit()
                except Exception as exc:
                    logger.error(json.dumps({"event": "redis_job_failed", "type": job.get("type"), "error": str(exc)}))
            await process_outbox_once()
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.error(json.dumps({"event": "worker_loop_error", "error": str(exc)}))
            await asyncio.sleep(2)
    await close_redis()


if __name__ == "__main__":
    asyncio.run(run())
