"""Photos and voice notes. The phone asks for a signed upload URL, uploads straight to
storage, then calls /complete. Files never pass through the API server."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit, storage
from app.config import get_settings
from app.db import get_db
from app.deps import load_inspection_for, require_any
from app.models import Finding, Media, User
from app.routers.inspections import _can_edit_findings
from app.schemas import MediaOut, UploadUrlIn, UploadUrlOut

router = APIRouter(prefix="/media", tags=["media"])
VIEW = require_any("inspection.view_all", "inspection.view_assigned")

ALLOWED = {
    "photo": {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic"},
    "audio": {"audio/webm": "webm", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav"},
}


@router.post("/upload-url", response_model=UploadUrlOut)
def upload_url(body: UploadUrlIn, request: Request, db: Session = Depends(get_db), user: User = Depends(VIEW)):
    s = get_settings()
    insp = load_inspection_for(user, body.inspection_id, db)
    if not _can_edit_findings(user, insp, db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This inspection is locked for editing")
    ext = ALLOWED[body.kind].get(body.content_type)
    if ext is None:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, f"Unsupported {body.kind} type")
    if body.size_bytes > s.max_upload_mb * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Files must be under {s.max_upload_mb} MB")
    if body.finding_id:
        f = db.get(Finding, body.finding_id)
        if f is None or f.inspection_id != insp.id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Finding not found on this inspection")

    media = db.get(Media, body.id) if body.id else None
    if media is not None:  # retry from the phone: same id, fresh URL
        if media.inspection_id != insp.id:
            raise HTTPException(status.HTTP_409_CONFLICT, "Media id already used")
    else:
        mid = body.id or uuid.uuid4()
        media = Media(
            id=mid,
            inspection_id=insp.id,
            finding_id=body.finding_id,
            kind=body.kind,
            content_type=body.content_type,
            storage_key=f"inspections/{insp.id}/{body.kind}/{mid}.{ext}",
            size_bytes=body.size_bytes,
            checksum_sha256=body.checksum_sha256,
            taken_at=body.taken_at,
        )
        db.add(media)
        db.commit()
    return UploadUrlOut(
        media_id=media.id,
        upload_url=storage.presign_put(media.storage_key, media.content_type),
        headers={"Content-Type": media.content_type},
        expires_in=s.signed_url_seconds,
    )


@router.post("/{media_id}/complete", response_model=MediaOut)
def complete(media_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(VIEW)):
    media = db.get(Media, media_id)
    if media is None or media.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media not found")
    load_inspection_for(user, media.inspection_id, db)
    meta = storage.head(media.storage_key)
    if meta is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "File hasn't arrived in storage yet")
    if media.size_bytes and int(meta.get("ContentLength", 0)) != media.size_bytes:
        raise HTTPException(status.HTTP_409_CONFLICT, "File size doesn't match. Upload again.")
    media.uploaded = True
    audit.record(db, "media.uploaded", user, "media", media.id, request=request)
    db.commit()
    return media


@router.get("/inspection/{inspection_id}", response_model=list[MediaOut])
def list_media(inspection_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(VIEW)):
    insp = load_inspection_for(user, inspection_id, db)
    return db.scalars(select(Media).where(Media.inspection_id == insp.id, Media.deleted_at.is_(None))).all()


@router.get("/{media_id}/url")
def view_url(media_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(VIEW)):
    media = db.get(Media, media_id)
    if media is None or media.deleted_at or not media.uploaded:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media not found")
    load_inspection_for(user, media.inspection_id, db)
    return {"url": storage.presign_get(media.storage_key), "expires_in": get_settings().signed_url_seconds}
