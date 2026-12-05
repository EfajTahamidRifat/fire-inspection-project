"""Offline sync for technicians. The phone queues changes while offline and pushes them
later. Every change has its own id, so pushing the same batch twice is harmless."""

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit
from app.db import get_db
from app.deps import load_inspection_for, require
from app.models import Asset, Finding, Inspection, PriceItem, Site, SyncReceipt, User, utcnow
from app.routers.inspections import _can_edit_findings
from app.schemas import FindingIn, FindingOut, InspectionOut, SiteOut, AssetOut, SyncPushIn, SyncPushOut

router = APIRouter(prefix="/sync", tags=["offline sync"])


@router.post("/push", response_model=SyncPushOut)
def push(body: SyncPushIn, db: Session = Depends(get_db), user: User = Depends(require("inspection.capture"))):
    applied = duplicates = 0
    rejected: list[dict] = []
    for ch in body.changes:
        if db.get(SyncReceipt, ch.change_id):
            duplicates += 1
            continue
        try:
            insp = load_inspection_for(user, ch.inspection_id, db)
            if not _can_edit_findings(user, insp, db):
                raise HTTPException(409, "Inspection is locked")
            if ch.entity == "finding":
                fdata = FindingIn.model_validate(ch.data)
                if fdata.id is None:
                    raise HTTPException(422, "Finding changes need an id")
                f = db.get(Finding, fdata.id)
                if f is not None and f.inspection_id != insp.id:
                    raise HTTPException(409, "Finding belongs to another inspection")
                if ch.op == "delete":
                    if f is not None:
                        f.deleted_at = utcnow()
                else:
                    values = fdata.model_dump(exclude_unset=True, exclude={"id"})
                    if "severity" in values and values["severity"] is not None:
                        values["severity"] = values["severity"].value
                    if f is None:
                        db.add(Finding(id=fdata.id, inspection_id=insp.id, source="human", **values))
                    else:
                        for k, v in values.items():
                            setattr(f, k, v)
            elif ch.entity == "inspection_notes":
                insp.technician_notes = str(ch.data.get("technician_notes", ""))[:20000]
            db.add(SyncReceipt(change_id=ch.change_id, user_id=user.id, result={"ok": True}))
            db.commit()
            applied += 1
        except HTTPException as e:
            db.rollback()
            rejected.append({"change_id": str(ch.change_id), "reason": e.detail})
        except ValueError as e:
            db.rollback()
            rejected.append({"change_id": str(ch.change_id), "reason": str(e).splitlines()[0]})
    if applied:
        audit.record(db, "sync.pushed", user, None, None, after={"applied": applied})
        db.commit()
    return SyncPushOut(applied=applied, duplicates=duplicates, rejected=rejected)


@router.get("/pull")
def pull(since: datetime | None = None, db: Session = Depends(get_db), user: User = Depends(require("inspection.capture"))):
    """Everything a technician needs offline: their assignments, those sites + assets, findings,
    and the names/codes of price items (no prices unless the owner allows it)."""
    iq = select(Inspection).where(Inspection.technician_id == user.id, Inspection.deleted_at.is_(None))
    if since:
        iq = iq.where(Inspection.updated_at > since)
    inspections = db.scalars(iq).all()
    site_ids = {i.site_id for i in inspections}
    insp_ids = [i.id for i in inspections]
    findings = db.scalars(select(Finding).where(Finding.inspection_id.in_(insp_ids))).all() if insp_ids else []
    sites = db.scalars(select(Site).where(Site.id.in_(site_ids))).all() if site_ids else []
    assets = db.scalars(select(Asset).where(Asset.site_id.in_(site_ids), Asset.deleted_at.is_(None))).all() if site_ids else []
    items = db.scalars(select(PriceItem).where(PriceItem.active.is_(True), PriceItem.deleted_at.is_(None))).all()
    return {
        "server_time": utcnow().isoformat(),
        "inspections": [InspectionOut.model_validate(i).model_dump(mode="json") for i in inspections],
        "findings": [FindingOut.model_validate(f).model_dump(mode="json") for f in findings],
        "sites": [SiteOut.model_validate(s).model_dump(mode="json") for s in sites],
        "assets": [AssetOut.model_validate(a).model_dump(mode="json") for a in assets],
        "price_items": [{"id": str(p.id), "code": p.code, "name": p.name, "category": p.category} for p in items],
    }
