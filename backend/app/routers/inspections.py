import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app import audit
from app.db import get_db
from app.deps import load_inspection_for, require, require_any, user_can
from app.jobs import enqueue
from app.models import (
    Finding,
    Inspection,
    InspectionStatus as S,
    Media,
    PriceItem,
    Report,
    Role,
    Site,
    User,
)
from app.models import Customer
from app.schemas import (
    FindingIn,
    FindingOut,
    FindingUpdate,
    InspectionDetail,
    InspectionIn,
    InspectionOut,
    InspectionUpdate,
)
from app.services import workflow
from app.services.workflow import EDITABLE_BY_OFFICE, EDITABLE_BY_TECHNICIAN

router = APIRouter(prefix="/inspections", tags=["inspections"])
VIEW = require_any("inspection.view_all", "inspection.view_assigned")


def _can_edit_findings(user: User, insp: Inspection, db: Session) -> bool:
    st = S(insp.status)
    if user_can(user, "inspection.review", db) and st in EDITABLE_BY_OFFICE:
        return True
    return (
        user_can(user, "inspection.capture", db)
        and insp.technician_id == user.id
        and st in EDITABLE_BY_TECHNICIAN
    )


def _check_technician(db: Session, technician_id: uuid.UUID | None) -> None:
    if technician_id is None:
        return
    tech = db.get(User, technician_id)
    if tech is None or not tech.active or tech.role not in (Role.technician, Role.office, Role.owner):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Technician not found")


# ---------- list / create / read / update ----------
@router.get("", response_model=list[InspectionOut])
def list_inspections(
    response: Response,
    status_: str | None = Query(default=None, alias="status", description="one status, or several separated by commas"),
    site_id: uuid.UUID | None = None,
    technician_id: uuid.UUID | None = None,
    q: str | None = Query(default=None, max_length=100, description="search site, address or customer name"),
    from_: datetime | None = Query(default=None, alias="from"),
    to: datetime | None = None,
    limit: int = Query(default=500, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(VIEW),
):
    """Total number of matches is returned in the X-Total-Count header (for paging)."""
    query = select(Inspection).where(Inspection.deleted_at.is_(None))
    if not user_can(user, "inspection.view_all", db):
        query = query.where(Inspection.technician_id == user.id)
    if status_:
        query = query.where(Inspection.status.in_([x.strip() for x in status_.split(",") if x.strip()]))
    if site_id:
        query = query.where(Inspection.site_id == site_id)
    if technician_id:
        query = query.where(Inspection.technician_id == technician_id)
    if q:
        like = f"%{q.strip()}%"
        query = query.join(Site, Site.id == Inspection.site_id).join(Customer, Customer.id == Site.customer_id).where(
            or_(Site.name.ilike(like), Site.address.ilike(like), Customer.name.ilike(like))
        )
    if from_:
        query = query.where(Inspection.scheduled_for >= from_)
    if to:
        query = query.where(Inspection.scheduled_for < to)
    response.headers["X-Total-Count"] = str(db.scalar(select(func.count()).select_from(query.subquery())))
    order = func.coalesce(Inspection.submitted_at, Inspection.scheduled_for, Inspection.created_at).desc()
    return db.scalars(query.order_by(order).limit(limit).offset(offset)).all()


@router.post("", response_model=InspectionOut, status_code=201)
def create_inspection(
    body: InspectionIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require("inspection.schedule"))
):
    if db.get(Site, body.site_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Site not found")
    _check_technician(db, body.technician_id)
    if body.id and db.get(Inspection, body.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "Inspection id already exists")
    insp = Inspection(**body.model_dump(exclude_none=True))
    db.add(insp)
    db.flush()
    audit.record(db, "inspection.scheduled", actor, "inspection", insp.id, after=body.model_dump(), request=request)
    db.commit()
    if insp.technician_id:
        from app.services.delivery import notify_technician

        enqueue(notify_technician, str(insp.id), "new")
    return insp


@router.get("/{inspection_id}", response_model=InspectionDetail)
def get_inspection(inspection_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(VIEW)):
    insp = load_inspection_for(user, inspection_id, db)
    findings = db.scalars(
        select(Finding).where(Finding.inspection_id == insp.id, Finding.deleted_at.is_(None)).order_by(Finding.created_at)
    ).all()
    return InspectionDetail.model_validate({**InspectionOut.model_validate(insp).model_dump(), "findings": findings})


@router.patch("/{inspection_id}", response_model=InspectionOut)
def update_inspection(
    inspection_id: uuid.UUID,
    body: InspectionUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(VIEW),
):
    insp = load_inspection_for(user, inspection_id, db)
    changes = body.model_dump(exclude_unset=True)
    office_fields = {"technician_id", "type", "scheduled_for", "summary"}
    if office_fields & changes.keys():
        if not user_can(user, "inspection.schedule", db) and not (
            set(changes) <= {"summary"} and user_can(user, "inspection.review", db)
        ):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "You can't change scheduling or the summary")
    if "technician_notes" in changes and not _can_edit_findings(user, insp, db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This inspection is locked for editing")
    if S(insp.status) in (S.approved, S.sent, S.cancelled):
        raise HTTPException(status.HTTP_409_CONFLICT, "Approved inspections can't be edited. Reopen it first.")
    if {"technician_id", "scheduled_for", "type"} & changes.keys() and S(insp.status) not in (S.scheduled, S.in_progress):
        raise HTTPException(status.HTTP_409_CONFLICT, "Only jobs that haven't been submitted yet can be rescheduled or reassigned")
    _check_technician(db, changes.get("technician_id"))
    before = {k: getattr(insp, k) for k in changes}
    for k, v in changes.items():
        setattr(insp, k, v)
    audit.record(db, "inspection.updated", user, "inspection", insp.id, before=before, after=changes, request=request)
    db.commit()
    from app.services.delivery import notify_technician

    if "technician_id" in changes and changes["technician_id"] and changes["technician_id"] != before.get("technician_id"):
        enqueue(notify_technician, str(insp.id), "new")
    elif "scheduled_for" in changes and insp.technician_id and changes["scheduled_for"] != before.get("scheduled_for"):
        enqueue(notify_technician, str(insp.id), "rescheduled")
    return insp


@router.post("/{inspection_id}/cancel", response_model=InspectionOut)
def cancel(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("inspection.schedule"))):
    insp = load_inspection_for(user, inspection_id, db)
    workflow.move_inspection(insp, S.cancelled)
    audit.record(db, "inspection.cancelled", user, "inspection", insp.id, request=request)
    db.commit()
    if insp.technician_id:
        from app.services.delivery import notify_technician

        enqueue(notify_technician, str(insp.id), "cancelled")
    return insp


# ---------- workflow actions ----------
@router.post("/{inspection_id}/start", response_model=InspectionOut)
def start(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("inspection.capture"))):
    insp = load_inspection_for(user, inspection_id, db)
    if insp.technician_id != user.id and not user_can(user, "inspection.schedule", db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the assigned technician can start this inspection")
    workflow.move_inspection(insp, S.in_progress)
    audit.record(db, "inspection.started", user, "inspection", insp.id, request=request)
    db.commit()
    return insp


@router.post("/{inspection_id}/submit", response_model=InspectionOut)
def submit(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("inspection.capture"))):
    insp = load_inspection_for(user, inspection_id, db)
    if insp.technician_id != user.id and not user_can(user, "inspection.schedule", db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the assigned technician can submit this inspection")
    pending = db.scalar(
        select(Media.id).where(Media.inspection_id == insp.id, Media.uploaded.is_(False), Media.deleted_at.is_(None)).limit(1)
    )
    if pending:
        raise HTTPException(status.HTTP_409_CONFLICT, "Some photos or voice notes haven't finished uploading")
    workflow.move_inspection(insp, S.submitted)
    audit.record(db, "inspection.submitted", user, "inspection", insp.id, request=request)
    db.commit()
    _start_ai(db, insp)
    return insp


def _start_ai(db: Session, insp: Inspection) -> None:
    from app.ai.pipeline import run_pipeline  # local import keeps the web process light

    workflow.move_inspection(insp, S.processing)
    db.commit()
    enqueue(run_pipeline, str(insp.id))
    db.refresh(insp)


@router.post("/{inspection_id}/reprocess", response_model=InspectionOut)
def reprocess(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("inspection.review"))):
    """Run the AI again (e.g. after it failed, or after the technician added more notes)."""
    insp = load_inspection_for(user, inspection_id, db)
    audit.record(db, "inspection.reprocess", user, "inspection", insp.id, request=request)
    _start_ai(db, insp)
    return insp


@router.post("/{inspection_id}/review", response_model=InspectionOut)
def begin_review(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("inspection.review"))):
    insp = load_inspection_for(user, inspection_id, db)
    workflow.move_inspection(insp, S.in_review)
    audit.record(db, "inspection.review_started", user, "inspection", insp.id, request=request)
    db.commit()
    return insp


@router.post("/{inspection_id}/approve", response_model=InspectionOut)
def approve(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("inspection.approve"))):
    """Locks the report: freezes a versioned snapshot of findings + summary."""
    insp = load_inspection_for(user, inspection_id, db)
    if S(insp.status) != S.in_review:
        raise HTTPException(status.HTTP_409_CONFLICT, "Open the inspection for review before approving")
    findings = db.scalars(select(Finding).where(Finding.inspection_id == insp.id, Finding.deleted_at.is_(None))).all()
    unreviewed = [f for f in findings if f.needs_review]
    if unreviewed:
        raise HTTPException(status.HTTP_409_CONFLICT, f"{len(unreviewed)} finding(s) still need review")
    workflow.move_inspection(insp, S.approved)
    insp.approved_by = user.id
    version = (db.scalar(select(Report.version).where(Report.inspection_id == insp.id).order_by(Report.version.desc())) or 0) + 1
    snapshot = {
        "summary": insp.summary,
        "findings": [FindingOut.model_validate(f).model_dump(mode="json") for f in findings],
    }
    db.add(Report(inspection_id=insp.id, version=version, snapshot=snapshot, approved_by=user.id))
    audit.record(db, "inspection.approved", user, "inspection", insp.id, after={"report_version": version}, request=request)
    db.commit()
    return insp


@router.post("/{inspection_id}/reopen", response_model=InspectionOut)
def reopen(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("inspection.approve"))):
    insp = load_inspection_for(user, inspection_id, db)
    workflow.move_inspection(insp, S.in_review)
    audit.record(db, "inspection.reopened", user, "inspection", insp.id, request=request)
    db.commit()
    return insp


@router.post("/{inspection_id}/send", response_model=InspectionOut)
def send(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("inspection.send"))):
    """Emails the branded report PDF to the customer (in the background)."""
    from app.services.delivery import send_inspection_report

    insp = load_inspection_for(user, inspection_id, db)
    customer = db.get(Customer, db.get(Site, insp.site_id).customer_id)
    if not customer.email:
        raise HTTPException(status.HTTP_409_CONFLICT, "Add an email address for this customer first")
    workflow.move_inspection(insp, S.sent)
    report = db.scalar(select(Report).where(Report.inspection_id == insp.id).order_by(Report.version.desc()))
    if report:
        report.sent_at = insp.sent_at
    audit.record(db, "inspection.sent", user, "inspection", insp.id, after={"to": customer.email}, request=request)
    db.commit()
    enqueue(send_inspection_report, str(insp.id))
    return insp


@router.get("/{inspection_id}/report-pdf")
def report_pdf(inspection_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("inspection.view_all"))):
    """Signed link to the report PDF. Before approval this is a live preview of the current draft."""
    from app import storage
    from app.services import documents

    insp = load_inspection_for(user, inspection_id, db)
    report = documents.latest_report(db, insp)
    if report is None or S(insp.status) not in (S.approved, S.sent):
        findings = db.scalars(select(Finding).where(Finding.inspection_id == insp.id, Finding.deleted_at.is_(None))).all()
        preview = Report(
            inspection_id=insp.id, version=0, approved_by=None,
            snapshot={"summary": insp.summary, "findings": [FindingOut.model_validate(f).model_dump(mode="json") for f in findings]},
        )
        key = f"documents/previews/{insp.id}.pdf"
        storage.put_bytes(key, documents.render_report_pdf(db, insp, preview), "application/pdf")
    else:
        if not report.pdf_key:
            documents.store_report_pdf(db, insp, report)
            db.commit()
        key = report.pdf_key
    return {"url": storage.presign_get(key)}


# ---------- findings ----------
@router.post("/{inspection_id}/findings", response_model=FindingOut, status_code=201)
def add_finding(
    inspection_id: uuid.UUID, body: FindingIn, request: Request, db: Session = Depends(get_db), user: User = Depends(VIEW)
):
    insp = load_inspection_for(user, inspection_id, db)
    if not _can_edit_findings(user, insp, db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This inspection is locked for editing")
    if body.id and db.get(Finding, body.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "Finding id already exists")
    _check_price_item(db, body.price_item_id)
    data = body.model_dump(exclude_none=True)
    if "severity" in data:
        data["severity"] = data["severity"].value
    f = Finding(inspection_id=insp.id, source="human", **data)
    db.add(f)
    db.flush()
    audit.record(db, "finding.created", user, "finding", f.id, request=request)
    db.commit()
    return f


@router.patch("/{inspection_id}/findings/{finding_id}", response_model=FindingOut)
def update_finding(
    inspection_id: uuid.UUID,
    finding_id: uuid.UUID,
    body: FindingUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(VIEW),
):
    insp = load_inspection_for(user, inspection_id, db)
    f = db.get(Finding, finding_id)
    if f is None or f.inspection_id != insp.id or f.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Finding not found")
    if not _can_edit_findings(user, insp, db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This inspection is locked for editing")
    changes = body.model_dump(exclude_unset=True)
    _check_price_item(db, changes.get("price_item_id"))
    before = {k: getattr(f, k) for k in changes}
    for k, v in changes.items():
        setattr(f, k, v.value if hasattr(v, "value") else v)
    if "needs_review" not in changes and user_can(user, "inspection.review", db):
        f.needs_review = False  # an office edit counts as reviewed
    audit.record(db, "finding.updated", user, "finding", f.id, before=before, after=changes, request=request)
    db.commit()
    return f


@router.delete("/{inspection_id}/findings/{finding_id}", status_code=204)
def delete_finding(
    inspection_id: uuid.UUID, finding_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(VIEW)
):
    insp = load_inspection_for(user, inspection_id, db)
    f = db.get(Finding, finding_id)
    if f is None or f.inspection_id != insp.id or f.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Finding not found")
    if not _can_edit_findings(user, insp, db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This inspection is locked for editing")
    from app.models import utcnow

    f.deleted_at = utcnow()
    audit.record(db, "finding.deleted", user, "finding", f.id, request=request)
    db.commit()


@router.post("/{inspection_id}/build-quote", response_model=dict)
def build_quote(inspection_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("quote.edit"))):
    """Rebuild the draft quote from the current findings (after the office edits them)."""
    from app.services.quoting import build_draft_quote

    insp = load_inspection_for(user, inspection_id, db)
    quote = build_draft_quote(db, insp)
    audit.record(db, "quote.rebuilt", user, "quote", quote.id, request=request)
    db.commit()
    return {"quote_id": str(quote.id), "total": str(quote.total)}


def _check_price_item(db: Session, price_item_id: uuid.UUID | None) -> None:
    if price_item_id is None:
        return
    item = db.get(PriceItem, price_item_id)
    if item is None or not item.active or item.deleted_at:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Price item not found")
