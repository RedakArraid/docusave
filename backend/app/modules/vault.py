from __future__ import annotations

import io
import math
import re
import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_log import record_audit
from app.config import get_settings
from app.crypto import sha256_hex
from app.db import get_db
from app.deps import client_ip, get_current_user, get_keyring
from app.markets import quota_bytes_for_plan
from app.models import (
    Delivery,
    Document,
    ExportJob,
    Folder,
    OutboxEvent,
    Share,
    Subscription,
    UploadSession,
    User,
    utcnow,
)
from app.redis_client import enqueue_job
from app.storage import delete_object, get_bytes, put_bytes

router = APIRouter(prefix="/api/v1", tags=["vault"])

ALLOWED_MIME = {"pdf": "application/pdf", "jpg": "image/jpeg", "png": "image/png"}


class FolderCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class DocumentPatchRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=180)
    folder_id: uuid.UUID | None = None
    source: str | None = Field(default=None, max_length=120)
    due_date: str | None = Field(default=None, max_length=10)
    favorite: bool | None = None


class UploadInitRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=180)
    total_size: int = Field(gt=0)
    folder_id: uuid.UUID | None = None
    source: str = Field(default="Import résumable", max_length=120)
    due_date: str = Field(default="", max_length=10)


def clean_name(raw: str) -> str:
    name = raw.strip()
    if not name or len(name) > 180 or re.search(r'[\\/\x00-\x1f:*?"<>|]', name):
        raise HTTPException(status_code=400, detail="Nom de fichier invalide")
    return name


def strip_extension(filename: str) -> str:
    return re.sub(r"\.(pdf|jpe?g|png)$", "", filename.strip(), flags=re.IGNORECASE) or filename.strip()


def detect_file_format(raw: bytes) -> tuple[str, str]:
    from PIL import Image
    from pypdf import PdfReader

    if not raw or len(raw) > get_settings().max_upload_bytes:
        raise HTTPException(status_code=413, detail="Fichier vide ou trop volumineux")
    try:
        if raw.startswith(b"%PDF-"):
            reader = PdfReader(io.BytesIO(raw))
            if reader.is_encrypted or not reader.trailer["/Root"].get("/Pages"):
                raise ValueError("Encrypted or invalid PDF")
            return "pdf", ALLOWED_MIME["pdf"]
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG"]) as img:
            ext = {"PNG": "png", "JPEG": "jpg"}[img.format]
            img.verify()
            return ext, ALLOWED_MIME[ext]
    except Exception:
        raise HTTPException(status_code=400, detail="PDF non protégé, JPEG ou PNG valide requis")


async def check_user_quota(db: AsyncSession, user: User, additional_bytes: int) -> None:
    sub = (await db.execute(select(Subscription).where(Subscription.user_id == user.id))).scalar_one_or_none()
    plan_name = sub.plan_name if (sub and (sub.expires_at is None or sub.expires_at > utcnow())) else "Gratuit"
    cap = quota_bytes_for_plan(user.market_code, plan_name, get_settings().default_quota_mb)
    used = (
        await db.execute(
            select(func.coalesce(func.sum(Document.size_bytes), 0)).where(Document.user_id == user.id)
        )
    ).scalar_one()
    if int(used) + additional_bytes > cap:
        raise HTTPException(status_code=413, detail="Quota de stockage dépassé")


async def queue_document_ingest(
    db: AsyncSession,
    *,
    user: User,
    raw: bytes,
    filename: str,
    folder_id: uuid.UUID | None,
    source: str,
    due_date: str,
    ip_address: str = "",
) -> Document:
    ext, mime_type = detect_file_format(raw)
    if due_date:
        try:
            date.fromisoformat(due_date)
        except ValueError:
            raise HTTPException(status_code=400, detail="Date d'échéance invalide")

    if folder_id:
        folder = (
            await db.execute(select(Folder).where(Folder.id == folder_id, Folder.user_id == user.id))
        ).scalar_one_or_none()
        if not folder:
            raise HTTPException(status_code=404, detail="Dossier introuvable")

    await check_user_quota(db, user, len(raw))
    digest = sha256_hex(raw)
    dup = (
        await db.execute(select(Document.id).where(Document.user_id == user.id, Document.sha256 == digest))
    ).scalar_one_or_none()
    if dup:
        raise HTTPException(status_code=409, detail="Document déjà présent dans votre coffre (corbeille incluse)")

    s = get_settings()
    doc_id = uuid.uuid4()
    q_key = f"quarantine/{user.id}/{doc_id}.{ext}"
    await put_bytes(s.s3_bucket_quarantine, q_key, raw, mime_type)

    doc = Document(
        id=doc_id,
        user_id=user.id,
        folder_id=folder_id,
        name=clean_name(strip_extension(filename)),
        source=clean_name(source or "Import direct"),
        ext=ext,
        mime_type=mime_type,
        size_bytes=len(raw),
        sha256=digest,
        due_date=due_date,
        status="quarantine",
        av_status="pending",
        ocr_status="queued",
        storage_bucket=s.s3_bucket_quarantine,
        storage_key=q_key,
    )
    db.add(doc)
    outbox = OutboxEvent(job_type="document.ingest", payload={"document_id": str(doc_id)})
    db.add(outbox)
    await db.flush()

    await db.execute(
        update(Document)
        .where(Document.id == doc_id)
        .values(search_vector=func.to_tsvector("french", f"{doc.name} {doc.source}"))
    )
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="document.uploaded",
        resource_type="document",
        resource_id=str(doc_id),
        ip_address=ip_address,
        metadata={"size_bytes": len(raw), "ext": ext},
    )
    await db.commit()
    try:
        await enqueue_job("document.ingest", {"document_id": str(doc_id), "outbox_id": str(outbox.id)})
    except Exception:
        pass
    await db.refresh(doc)
    return doc


def serialize_doc(doc: Document, folder_name: str = "") -> dict:
    return {
        "id": str(doc.id),
        "folder_id": str(doc.folder_id) if doc.folder_id else None,
        "folder_name": folder_name,
        "name": doc.name,
        "source": doc.source,
        "ext": doc.ext,
        "mime_type": doc.mime_type,
        "size_bytes": doc.size_bytes,
        "sha256": doc.sha256,
        "due_date": doc.due_date,
        "favorite": doc.favorite,
        "trashed": doc.trashed,
        "status": doc.status,
        "av_status": doc.av_status,
        "ocr_status": doc.ocr_status,
        "ocr_excerpt": doc.ocr_excerpt,
        "error_message": doc.error_message,
        "kek_version": doc.kek_version,
        "delivery_id": str(doc.delivery_id) if doc.delivery_id else None,
        "created_at": doc.created_at.isoformat(),
        "updated_at": doc.updated_at.isoformat(),
    }


@router.get("/folders")
async def list_folders(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(
            select(
                Folder,
                func.count(Document.id).filter(Document.trashed.is_(False)).label("doc_count"),
            )
            .outerjoin(Document, Document.folder_id == Folder.id)
            .where(Folder.user_id == user.id)
            .group_by(Folder.id)
            .order_by(Folder.is_system.desc(), Folder.name.asc())
        )
    ).all()
    return [
        {
            "id": str(f.id),
            "name": f.name,
            "is_system": f.is_system,
            "doc_count": int(cnt),
        }
        for f, cnt in rows
    ]


@router.post("/folders", status_code=201)
async def create_folder(body: FolderCreateRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    name = clean_name(body.name)[:80]
    exists = (
        await db.execute(select(Folder.id).where(Folder.user_id == user.id, func.lower(Folder.name) == name.lower()))
    ).scalar_one_or_none()
    if exists:
        raise HTTPException(status_code=409, detail="Un dossier porte déjà ce nom")
    folder = Folder(user_id=user.id, name=name, is_system=False)
    db.add(folder)
    await db.commit()
    return {"id": str(folder.id), "name": folder.name, "is_system": False, "doc_count": 0}


@router.delete("/folders/{folder_id}")
async def delete_folder(folder_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    folder = (
        await db.execute(select(Folder).where(Folder.id == folder_id, Folder.user_id == user.id))
    ).scalar_one_or_none()
    if not folder:
        raise HTTPException(status_code=404, detail="Dossier introuvable")
    if folder.is_system:
        raise HTTPException(status_code=400, detail="Les dossiers système ne peuvent pas être supprimés")
    await db.delete(folder)
    await db.commit()
    return {"ok": True}


@router.get("/documents")
async def list_documents(
    folder_id: uuid.UUID | None = None,
    q: str = Query(default="", max_length=120),
    favorite: bool | None = None,
    trashed: bool = False,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    conditions = [Document.user_id == user.id, Document.trashed.is_(trashed)]
    if folder_id:
        conditions.append(Document.folder_id == folder_id)
    if favorite is not None:
        conditions.append(Document.favorite.is_(favorite))
    query_str = q.strip()
    if query_str:
        pattern = f"%{query_str}%"
        conditions.append(
            or_(
                Document.search_vector.op("@@")(func.plainto_tsquery("french", query_str)),
                Document.name.ilike(pattern),
                Document.source.ilike(pattern),
                Document.ocr_excerpt.ilike(pattern),
            )
        )

    total = (await db.execute(select(func.count(Document.id)).where(and_(*conditions)))).scalar_one()
    rows = (
        await db.execute(
            select(Document, Folder.name)
            .outerjoin(Folder, Folder.id == Document.folder_id)
            .where(and_(*conditions))
            .order_by(Document.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()

    return {
        "items": [serialize_doc(doc, fname or "") for doc, fname in rows],
        "total": int(total),
        "page": page,
        "page_size": page_size,
        "pages": max(1, math.ceil(int(total) / page_size)),
    }


@router.post("/documents/upload", status_code=202)
async def upload_document(
    req: Request,
    file: UploadFile = File(...),
    folder_id: str = Form(default=""),
    source: str = Form(default="Import direct"),
    due_date: str = Form(default=""),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    raw = await file.read()
    fid = uuid.UUID(folder_id) if folder_id.strip() else None
    doc = await queue_document_ingest(
        db,
        user=user,
        raw=raw,
        filename=file.filename or "document.pdf",
        folder_id=fid,
        source=source,
        due_date=due_date,
        ip_address=client_ip(req),
    )
    return serialize_doc(doc)


@router.post("/documents/uploads/init", status_code=201)
async def init_resumable_upload(
    body: UploadInitRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    s = get_settings()
    if body.total_size > s.max_upload_bytes:
        raise HTTPException(status_code=413, detail=f"Taille maximale dépassée ({s.max_upload_mb} Mo)")
    await check_user_quota(db, user, body.total_size)
    chunk_size = s.chunk_size_bytes
    total_chunks = max(1, math.ceil(body.total_size / chunk_size))
    session = UploadSession(
        user_id=user.id,
        folder_id=body.folder_id,
        filename=clean_name(body.filename),
        source=clean_name(body.source or "Import résumable"),
        due_date=body.due_date,
        total_size=body.total_size,
        chunk_size=chunk_size,
        total_chunks=total_chunks,
        uploaded_chunks=[],
        expires_at=utcnow() + timedelta(hours=24),
    )
    db.add(session)
    await db.commit()
    return {
        "upload_id": str(session.id),
        "chunk_size": chunk_size,
        "total_chunks": total_chunks,
        "uploaded_chunks": [],
    }


@router.put("/documents/uploads/{upload_id}/chunks/{chunk_index}")
async def upload_chunk(
    upload_id: uuid.UUID,
    chunk_index: int,
    req: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    session = (
        await db.execute(
            select(UploadSession).where(
                UploadSession.id == upload_id,
                UploadSession.user_id == user.id,
                UploadSession.status == "open",
            )
        )
    ).scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=404, detail="Session d'envoi introuvable ou fermée")
    if chunk_index < 0 or chunk_index >= session.total_chunks:
        raise HTTPException(status_code=400, detail="Index de fragment invalide")

    data = await req.body()
    if not data or len(data) > session.chunk_size + 1024:
        raise HTTPException(status_code=400, detail="Taille de fragment invalide")

    key = f"uploads/{user.id}/{upload_id}/{chunk_index:06d}"
    await put_bytes(get_settings().s3_bucket_quarantine, key, data)

    chunks = set(session.uploaded_chunks or [])
    chunks.add(chunk_index)
    session.uploaded_chunks = sorted(chunks)
    await db.commit()
    return {"upload_id": str(upload_id), "received": chunk_index, "uploaded_chunks": session.uploaded_chunks}


@router.post("/documents/uploads/{upload_id}/complete", status_code=202)
async def complete_resumable_upload(
    upload_id: uuid.UUID,
    req: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    session = (
        await db.execute(
            select(UploadSession).where(
                UploadSession.id == upload_id,
                UploadSession.user_id == user.id,
                UploadSession.status == "open",
            )
        )
    ).scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=404, detail="Session d'envoi introuvable ou déjà finalisée")
    expected = list(range(session.total_chunks))
    if sorted(session.uploaded_chunks or []) != expected:
        missing = sorted(set(expected) - set(session.uploaded_chunks or []))
        raise HTTPException(status_code=400, detail=f"Fragments manquants : {missing[:10]}")

    s = get_settings()
    parts = []
    for idx in expected:
        key = f"uploads/{user.id}/{upload_id}/{idx:06d}"
        parts.append(await get_bytes(s.s3_bucket_quarantine, key))
    raw = b"".join(parts)
    if len(raw) != session.total_size:
        raise HTTPException(status_code=400, detail="Taille totale assemblée incohérente")

    session.status = "completed"
    doc = await queue_document_ingest(
        db,
        user=user,
        raw=raw,
        filename=session.filename,
        folder_id=session.folder_id,
        source=session.source,
        due_date=session.due_date,
        ip_address=client_ip(req),
    )
    for idx in expected:
        try:
            await delete_object(s.s3_bucket_quarantine, f"uploads/{user.id}/{upload_id}/{idx:06d}")
        except Exception:
            pass
    return serialize_doc(doc)


@router.get("/documents/{doc_id}")
async def get_document(doc_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    row = (
        await db.execute(
            select(Document, Folder.name)
            .outerjoin(Folder, Folder.id == Document.folder_id)
            .where(Document.id == doc_id, Document.user_id == user.id)
        )
    ).one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Document introuvable")
    return serialize_doc(row[0], row[1] or "")


@router.patch("/documents/{doc_id}")
async def patch_document(
    doc_id: uuid.UUID,
    body: DocumentPatchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    doc = (
        await db.execute(select(Document).where(Document.id == doc_id, Document.user_id == user.id))
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    if body.name is not None:
        doc.name = clean_name(body.name)
    if body.source is not None:
        doc.source = clean_name(body.source)
    if body.due_date is not None:
        if body.due_date:
            try:
                date.fromisoformat(body.due_date)
            except ValueError:
                raise HTTPException(status_code=400, detail="Date invalide")
        doc.due_date = body.due_date
    if body.favorite is not None:
        doc.favorite = body.favorite
    if "folder_id" in body.model_fields_set:
        if body.folder_id is not None:
            folder = (
                await db.execute(select(Folder).where(Folder.id == body.folder_id, Folder.user_id == user.id))
            ).scalar_one_or_none()
            if not folder:
                raise HTTPException(status_code=404, detail="Dossier introuvable")
        doc.folder_id = body.folder_id
    await db.commit()
    await db.refresh(doc)
    return serialize_doc(doc)


async def decrypt_document_bytes(doc: Document) -> bytes:
    if doc.status != "ready":
        raise HTTPException(status_code=409, detail=f"Document indisponible (statut : {doc.status})")
    encrypted = await get_bytes(doc.storage_bucket, doc.storage_key, doc.storage_version_id)
    if not doc.wrapped_dek:
        return encrypted
    aad = f"{doc.user_id}/{doc.id}".encode("utf-8")
    return get_keyring().decrypt_envelope(encrypted, doc.wrapped_dek, doc.kek_version, aad)


@router.get("/documents/{doc_id}/download")
async def download_document(
    doc_id: uuid.UUID,
    preview: bool = False,
    req: Request = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    from urllib.parse import quote

    doc = (
        await db.execute(select(Document).where(Document.id == doc_id, Document.user_id == user.id))
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    raw = await decrypt_document_bytes(doc)
    # Auto-record first consultation/download on received deliveries (no manual ack needed)
    if doc.delivery_id:
        await db.execute(
            update(Delivery)
            .where(
                Delivery.id == doc.delivery_id,
                Delivery.recipient_user_id == user.id,
                Delivery.acknowledged_at.is_(None),
            )
            .values(acknowledged_at=utcnow())
        )
    disposition = "inline" if preview else "attachment"
    safe_filename = quote(f"{doc.name}.{doc.ext}")
    await record_audit(
        db,
        user_id=user.id,
        actor_email=user.email,
        action="document.preview" if preview else "document.download",
        resource_type="document",
        resource_id=str(doc.id),
        ip_address=client_ip(req) if req else "",
    )
    await db.commit()
    return Response(
        content=raw,
        media_type=doc.mime_type,
        headers={"Content-Disposition": f"{disposition}; filename*=UTF-8''{safe_filename}"},
    )


@router.post("/documents/{doc_id}/ocr", status_code=202)
async def trigger_ocr(
    doc_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    doc = (
        await db.execute(select(Document).where(Document.id == doc_id, Document.user_id == user.id))
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    if doc.status != "ready":
        raise HTTPException(status_code=409, detail="Document pas encore prêt pour l'OCR")
    doc.ocr_status = "queued"
    outbox = OutboxEvent(job_type="document.ocr", payload={"document_id": str(doc.id)})
    db.add(outbox)
    await db.commit()
    try:
        await enqueue_job("document.ocr", {"document_id": str(doc.id), "outbox_id": str(outbox.id)})
    except Exception:
        pass
    return {"ok": True, "ocr_status": "queued"}


@router.post("/documents/{doc_id}/trash")
async def trash_document(doc_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    doc = (
        await db.execute(select(Document).where(Document.id == doc_id, Document.user_id == user.id))
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    doc.trashed = True
    await db.execute(update(Share).where(Share.document_id == doc.id, Share.revoked_at.is_(None)).values(revoked_at=utcnow()))
    await record_audit(db, user_id=user.id, actor_email=user.email, action="document.trashed", resource_type="document", resource_id=str(doc.id))
    await db.commit()
    return {"ok": True}


@router.post("/documents/{doc_id}/restore")
async def restore_document(doc_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    doc = (
        await db.execute(select(Document).where(Document.id == doc_id, Document.user_id == user.id))
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    doc.trashed = False
    await record_audit(db, user_id=user.id, actor_email=user.email, action="document.restored", resource_type="document", resource_id=str(doc.id))
    await db.commit()
    return {"ok": True}


@router.delete("/documents/{doc_id}")
async def delete_document(doc_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    doc = (
        await db.execute(select(Document).where(Document.id == doc_id, Document.user_id == user.id))
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    if not doc.trashed:
        raise HTTPException(status_code=400, detail="Placez d'abord le document dans la corbeille")
    outbox = OutboxEvent(
        job_type="storage.delete",
        payload={"bucket": doc.storage_bucket, "key": doc.storage_key, "version_id": doc.storage_version_id},
    )
    db.add(outbox)
    await db.delete(doc)
    await record_audit(db, user_id=user.id, actor_email=user.email, action="document.deleted", resource_type="document", resource_id=str(doc_id))
    await db.commit()
    try:
        await enqueue_job("storage.delete", {**outbox.payload, "outbox_id": str(outbox.id)})
    except Exception:
        pass
    return {"ok": True}


@router.post("/exports", status_code=202)
async def create_export(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    job = ExportJob(user_id=user.id, status="queued")
    db.add(job)
    await db.flush()
    outbox = OutboxEvent(job_type="export.zip", payload={"export_id": str(job.id)})
    db.add(outbox)
    await record_audit(db, user_id=user.id, actor_email=user.email, action="export.requested", resource_type="export", resource_id=str(job.id))
    await db.commit()
    try:
        await enqueue_job("export.zip", {"export_id": str(job.id), "outbox_id": str(outbox.id)})
    except Exception:
        pass
    return {"id": str(job.id), "status": job.status}


@router.get("/exports")
async def list_exports(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(select(ExportJob).where(ExportJob.user_id == user.id).order_by(ExportJob.created_at.desc()).limit(20))
    ).scalars().all()
    return [
        {
            "id": str(r.id),
            "status": r.status,
            "file_count": r.file_count,
            "size_bytes": r.size_bytes,
            "error": r.error,
            "created_at": r.created_at.isoformat(),
            "completed_at": r.completed_at.isoformat() if r.completed_at else None,
        }
        for r in rows
    ]


@router.get("/exports/{job_id}/download")
async def download_export(job_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    job = (
        await db.execute(select(ExportJob).where(ExportJob.id == job_id, ExportJob.user_id == user.id))
    ).scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="Export introuvable")
    if job.status != "ready":
        raise HTTPException(status_code=409, detail=f"Export en cours ({job.status})")
    data = await get_bytes(job.storage_bucket, job.storage_key)
    return Response(
        content=data,
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=\"secupapper-export.zip\""},
    )
