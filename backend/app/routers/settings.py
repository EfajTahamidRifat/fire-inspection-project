from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, status
from sqlalchemy.orm import Session

from app import audit, storage
from app.db import get_db
from app.deps import get_company, require
from app.models import User
from app.schemas import SettingsOut, SettingsUpdate

router = APIRouter(prefix="/settings", tags=["settings"])

LOGO_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/svg+xml": "svg", "image/webp": "webp"}


@router.get("", response_model=SettingsOut)
def get_settings_(db: Session = Depends(get_db), _: User = Depends(require("settings.view"))):
    return get_company(db)


@router.patch("", response_model=SettingsOut)
def update_settings(
    body: SettingsUpdate, request: Request, db: Session = Depends(get_db), actor: User = Depends(require("settings.manage"))
):
    company = get_company(db)
    changes = {k: v for k, v in body.model_dump(exclude_unset=True).items() if getattr(company, k) != v}
    before = {k: getattr(company, k) for k in changes}
    for k, v in changes.items():
        setattr(company, k, v)
    audit.record(db, "settings.updated", actor, "settings", 1, before=before, after=changes, request=request)
    db.commit()
    return company


@router.post("/logo", response_model=SettingsOut)
async def upload_logo(
    file: UploadFile, request: Request, db: Session = Depends(get_db), actor: User = Depends(require("settings.manage"))
):
    ext = LOGO_TYPES.get(file.content_type or "")
    if ext is None:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Logo must be PNG, JPG, SVG or WebP")
    data = await file.read(2 * 1024 * 1024 + 1)
    if len(data) > 2 * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Logo must be under 2 MB")
    key = f"branding/logo.{ext}"
    storage.put_bytes(key, data, file.content_type)
    company = get_company(db)
    company.logo_key = key
    audit.record(db, "settings.logo_updated", actor, "settings", 1, after={"logo_key": key}, request=request)
    db.commit()
    return company
