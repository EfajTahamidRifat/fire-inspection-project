import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app import audit, storage
from app.jobs import enqueue
from app.services import documents
from app.services.delivery import send_quote
from app.db import get_db
from app.deps import require, require_any, user_can
from app.models import (
    Customer,
    FollowUp,
    Inspection,
    InspectionStatus,
    PriceItem,
    Quote,
    QuoteLine,
    QuoteStatus as Q,
    Role,
    User,
    utcnow,
)
from app.schemas import QuoteDecisionIn, QuoteLineIn, QuoteOut, QuoteWithMargin
from app.services import workflow
from app.services.quoting import money, new_version, recalc

router = APIRouter(prefix="/quotes", tags=["quotes"])


def _load(db: Session, user: User, quote_id: uuid.UUID) -> Quote:
    quote = db.get(Quote, quote_id)
    if quote is None or quote.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Quote not found")
    if user.role == Role.customer:
        if quote.customer_id != user.customer_id or Q(quote.status) in (Q.draft, Q.approved):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Quote not found")
    elif not user_can(user, "quote.view", db):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Quote not found")
    return quote


def _out(db: Session, user: User, quote: Quote):
    if user_can(user, "margin.view", db):
        return QuoteWithMargin.model_validate(quote)
    return QuoteOut.model_validate(quote)


@router.get("", response_model=list[QuoteOut])
def list_quotes(
    response: Response,
    status_: str | None = Query(default=None, alias="status", description="one status, or several separated by commas"),
    inspection_id: uuid.UUID | None = None,
    q: str | None = Query(default=None, max_length=100, description="search quote number or customer name"),
    limit: int = Query(default=500, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(require_any("quote.view", "quote.view_own")),
):
    """Total number of matches is returned in the X-Total-Count header (for paging)."""
    query = select(Quote).where(Quote.deleted_at.is_(None))
    if user.role == Role.customer:
        query = query.where(Quote.customer_id == user.customer_id, Quote.status.notin_([Q.draft.value, Q.approved.value]))
    if status_:
        query = query.where(Quote.status.in_([x.strip() for x in status_.split(",") if x.strip()]))
    if inspection_id:
        query = query.where(Quote.inspection_id == inspection_id)
    if q:
        like = f"%{q.strip()}%"
        query = query.join(Customer, Customer.id == Quote.customer_id).where(or_(Quote.number.ilike(like), Customer.name.ilike(like)))
    response.headers["X-Total-Count"] = str(db.scalar(select(func.count()).select_from(query.subquery())))
    return db.scalars(query.order_by(Quote.created_at.desc()).limit(limit).offset(offset)).all()


@router.get("/{quote_id}", response_model=QuoteWithMargin)
def get_quote(quote_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require_any("quote.view", "quote.view_own"))):
    quote = _load(db, user, quote_id)
    if user.role == Role.customer and Q(quote.status) == Q.sent:
        workflow.move_quote(quote, Q.viewed)
        audit.record(db, "quote.viewed", user, "quote", quote.id, request=request)
        db.commit()
    out = _out(db, user, quote)
    return QuoteWithMargin.model_validate({**out.model_dump(), "cost_total": getattr(out, "cost_total", None)})


@router.post("/{quote_id}/lines", response_model=QuoteWithMargin)
def add_line(
    quote_id: uuid.UUID, body: QuoteLineIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("quote.edit"))
):
    """Add a line from the price list, or a custom line with a manual price (office/owner only)."""
    quote = _load(db, user, quote_id)
    if Q(quote.status) != Q.draft:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only draft quotes can be edited. Create a new version.")
    if body.price_item_id:
        item = db.get(PriceItem, body.price_item_id)
        if item is None or not item.active:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Price item not found")
        desc, price, cost = body.description or item.name, item.unit_price, item.unit_cost
    else:
        if body.unit_price is None or not body.description:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Custom lines need a description and unit_price")
        desc, price, cost = body.description, body.unit_price, None
    db.add(
        QuoteLine(
            quote_id=quote.id,
            finding_id=body.finding_id,
            price_item_id=body.price_item_id,
            position=len(quote.lines),
            description=desc,
            quantity=body.quantity,
            unit_price=price,
            unit_cost=cost,
            line_total=money(body.quantity * price),
        )
    )
    db.flush()
    db.refresh(quote)
    recalc(quote, db)
    audit.record(db, "quote.line_added", user, "quote", quote.id, after={"description": desc, "unit_price": price}, request=request)
    db.commit()
    return get_quote(quote.id, request, db, user)


@router.delete("/{quote_id}/lines/{line_id}", response_model=QuoteWithMargin)
def delete_line(quote_id: uuid.UUID, line_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("quote.edit"))):
    quote = _load(db, user, quote_id)
    if Q(quote.status) != Q.draft:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only draft quotes can be edited. Create a new version.")
    line = db.get(QuoteLine, line_id)
    if line is None or line.quote_id != quote.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Line not found")
    db.delete(line)
    db.flush()
    db.refresh(quote)
    recalc(quote, db)
    audit.record(db, "quote.line_removed", user, "quote", quote.id, before={"description": line.description}, request=request)
    db.commit()
    return get_quote(quote.id, request, db, user)


@router.post("/{quote_id}/approve", response_model=QuoteWithMargin)
def approve(quote_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("quote.approve"))):
    quote = _load(db, user, quote_id)
    if not quote.lines:
        raise HTTPException(status.HTTP_409_CONFLICT, "Quote has no lines")
    workflow.move_quote(quote, Q.approved)
    quote.approved_by = user.id
    audit.record(db, "quote.approved", user, "quote", quote.id, after={"total": quote.total}, request=request)
    db.commit()
    return get_quote(quote.id, request, db, user)


@router.post("/{quote_id}/send", response_model=QuoteWithMargin)
def send(quote_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("quote.send"))):
    quote = _load(db, user, quote_id)
    insp = db.get(Inspection, quote.inspection_id)
    if InspectionStatus(insp.status) not in (InspectionStatus.approved, InspectionStatus.sent):
        raise HTTPException(status.HTTP_409_CONFLICT, "Approve the inspection report before sending its quote")
    customer = db.get(Customer, quote.customer_id)
    if not customer.email:
        raise HTTPException(status.HTTP_409_CONFLICT, "Add an email address for this customer first")
    workflow.move_quote(quote, Q.sent)
    now = utcnow()
    for days in (3, 7):
        db.add(FollowUp(quote_id=quote.id, due_at=now + timedelta(days=days)))
    audit.record(db, "quote.sent", user, "quote", quote.id, after={"to": customer.email}, request=request)
    db.commit()
    enqueue(send_quote, str(quote.id))
    return get_quote(quote.id, request, db, user)


@router.get("/{quote_id}/pdf")
def quote_pdf(quote_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require_any("quote.view", "quote.view_own"))):
    quote = _load(db, user, quote_id)
    if not quote.pdf_key or Q(quote.status) == Q.draft:
        pdf = documents.render_quote_pdf(db, quote)
        key = f"documents/previews/quote-{quote.id}.pdf"
        storage.put_bytes(key, pdf, "application/pdf")
    else:
        key = quote.pdf_key
    return {"url": storage.presign_get(key)}


@router.post("/{quote_id}/new-version", response_model=QuoteWithMargin)
def create_version(quote_id: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require("quote.edit"))):
    quote = _load(db, user, quote_id)
    if Q(quote.status) == Q.draft:
        raise HTTPException(status.HTTP_409_CONFLICT, "This quote is still a draft; edit it directly")
    copy = new_version(db, quote)
    audit.record(db, "quote.new_version", user, "quote", copy.id, after={"from": str(quote.id), "version": copy.version}, request=request)
    db.commit()
    return get_quote(copy.id, request, db, user)


@router.post("/{quote_id}/decision", response_model=QuoteOut)
def decide(
    quote_id: uuid.UUID, body: QuoteDecisionIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("quote.decide"))
):
    """Customer portal: accept or decline a quote that was sent to them."""
    quote = _load(db, user, quote_id)
    workflow.move_quote(quote, Q.accepted if body.accept else Q.declined)
    for fu in db.scalars(select(FollowUp).where(FollowUp.quote_id == quote.id, FollowUp.status == "pending")):
        fu.status = "cancelled"
    audit.record(db, "quote.accepted" if body.accept else "quote.declined", user, "quote", quote.id, request=request)
    db.commit()
    return quote
