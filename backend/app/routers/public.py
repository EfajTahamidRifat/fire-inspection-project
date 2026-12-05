"""No login needed: the login page's branding, and the signed link customers get by email
to view and approve a quote. The link only works for that one quote and expires."""

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit, storage
from app.db import get_db
from app.deps import get_company
from app.models import Customer, FollowUp, Inspection, Quote, QuoteStatus as Q, Site
from app.schemas import QuoteLineOut
from app.services import documents, workflow
from app.services.delivery import read_quote_link

router = APIRouter(prefix="/public", tags=["public"])


@router.get("/branding")
def branding(db: Session = Depends(get_db)):
    c = get_company(db)
    return {
        "company_name": c.company_name,
        "primary_color": c.primary_color,
        "secondary_color": c.secondary_color,
        "logo_url": storage.presign_get(c.logo_key, 3600) if c.logo_key else None,
        "phone": c.phone,
        "currency": c.currency,
    }


def _quote_from_token(token: str, db: Session) -> Quote:
    try:
        qid = read_quote_link(token)
    except (jwt.PyJWTError, ValueError, KeyError):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This link is invalid or has expired")
    quote = db.get(Quote, qid)
    if quote is None or quote.deleted_at or Q(quote.status) in (Q.draft, Q.approved):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This link is invalid or has expired")
    return quote


class PublicQuote(BaseModel):
    number: str
    version: int
    status: str
    company_name: str
    customer_name: str
    site_name: str
    site_address: str
    currency: str
    subtotal: str
    tax: str
    total: str
    valid_until: str | None
    lines: list[QuoteLineOut]
    newer_version_exists: bool


@router.get("/quotes/{token}", response_model=PublicQuote)
def view_quote(token: str, request: Request, db: Session = Depends(get_db)):
    quote = _quote_from_token(token, db)
    if Q(quote.status) == Q.sent:
        workflow.move_quote(quote, Q.viewed)
        audit.record(db, "quote.viewed", None, "quote", quote.id, after={"via": "email link"}, request=request)
        db.commit()
    insp = db.get(Inspection, quote.inspection_id)
    site = db.get(Site, insp.site_id)
    newer = db.scalar(
        select(Quote.id).where(Quote.number == quote.number, Quote.version > quote.version, Quote.status.notin_([Q.draft.value, Q.approved.value]))
    ) is not None
    return PublicQuote(
        number=quote.number,
        version=quote.version,
        status=quote.status,
        company_name=get_company(db).company_name,
        customer_name=db.get(Customer, quote.customer_id).name,
        site_name=site.name,
        site_address=site.address,
        currency=get_company(db).currency,
        subtotal=str(quote.subtotal),
        tax=str(quote.tax),
        total=str(quote.total),
        valid_until=quote.valid_until.isoformat() if quote.valid_until else None,
        lines=[QuoteLineOut.model_validate(l) for l in quote.lines],
        newer_version_exists=newer,
    )


class DecisionIn(BaseModel):
    accept: bool
    name: str = Field(min_length=2, max_length=120)  # who approved, recorded in the audit log
    note: str | None = Field(default=None, max_length=2000)


@router.post("/quotes/{token}/decision")
def decide(token: str, body: DecisionIn, request: Request, db: Session = Depends(get_db)):
    quote = _quote_from_token(token, db)
    workflow.move_quote(quote, Q.accepted if body.accept else Q.declined)
    for fu in db.scalars(select(FollowUp).where(FollowUp.quote_id == quote.id, FollowUp.status == "pending")):
        fu.status = "cancelled"
    audit.record(
        db, "quote.accepted" if body.accept else "quote.declined", None, "quote", quote.id,
        after={"via": "email link", "name": body.name, "note": body.note}, request=request,
    )
    db.commit()
    return {"status": quote.status}


@router.get("/quotes/{token}/pdf")
def quote_pdf(token: str, db: Session = Depends(get_db)):
    quote = _quote_from_token(token, db)
    if not quote.pdf_key:
        documents.store_quote_pdf(db, quote)
        db.commit()
    return {"url": storage.presign_get(quote.pdf_key)}

