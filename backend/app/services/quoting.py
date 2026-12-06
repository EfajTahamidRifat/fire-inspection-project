"""Builds quotes from findings. All money maths happens here, in code, from the price list.
The AI never produces a price."""

from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.deps import get_company
from app.models import Finding, Inspection, PriceItem, Quote, QuoteLine, QuoteStatus, Site, utcnow

CENT = Decimal("0.01")


def money(v: Decimal) -> Decimal:
    return v.quantize(CENT, rounding=ROUND_HALF_UP)


def next_quote_number(db: Session) -> str:
    year = utcnow().year
    count = db.scalar(select(func.count(func.distinct(Quote.number))).where(Quote.number.like(f"Q-{year}-%"))) or 0
    return f"Q-{year}-{count + 1:05d}"


def recalc(quote: Quote, db: Session) -> None:
    company = get_company(db)
    subtotal = sum((l.line_total for l in quote.lines), Decimal("0"))
    costs = [l.unit_cost * l.quantity for l in quote.lines if l.unit_cost is not None]
    quote.subtotal = money(subtotal)
    quote.tax = money(subtotal * Decimal(company.tax_rate))
    quote.total = money(quote.subtotal + quote.tax)
    quote.cost_total = money(sum(costs, Decimal("0"))) if costs else None


def build_draft_quote(db: Session, insp: Inspection) -> Quote:
    """Create (or rebuild) the draft quote for an inspection from its priced findings."""
    company = get_company(db)
    site = db.get(Site, insp.site_id)
    quote = db.scalar(
        select(Quote).where(Quote.inspection_id == insp.id, Quote.status == QuoteStatus.draft.value, Quote.deleted_at.is_(None))
    )
    if quote is None:
        quote = Quote(
            inspection_id=insp.id,
            customer_id=site.customer_id,
            number=next_quote_number(db),
            currency=company.currency,
            valid_until=(utcnow() + timedelta(days=company.quote_valid_days)).date(),
        )
        db.add(quote)
        db.flush()
    else:
        for line in list(quote.lines):
            db.delete(line)
        quote.currency = company.currency  # a draft is re-priced from today's price list
        db.flush()
        db.refresh(quote)

    findings = db.scalars(
        select(Finding).where(Finding.inspection_id == insp.id, Finding.deleted_at.is_(None)).order_by(Finding.created_at)
    ).all()
    pos = 0
    for f in findings:
        if f.price_item_id is None:
            continue
        item = db.get(PriceItem, f.price_item_id)
        if item is None or not item.active:
            f.needs_review = True
            continue
        qty = Decimal(f.quantity or 1)
        db.add(
            QuoteLine(
                quote_id=quote.id,
                finding_id=f.id,
                price_item_id=item.id,
                position=pos,
                description=f"{item.name}" + (f" — {f.location_text}" if f.location_text else ""),
                quantity=qty,
                unit_price=item.unit_price,
                unit_cost=item.unit_cost,
                line_total=money(qty * item.unit_price),
            )
        )
        pos += 1
    db.flush()
    db.refresh(quote)
    recalc(quote, db)
    return quote


def new_version(db: Session, quote: Quote) -> Quote:
    """Editing an approved/sent quote creates a new draft version; the old one never changes."""
    latest = db.scalar(select(func.max(Quote.version)).where(Quote.number == quote.number))
    copy = Quote(
        inspection_id=quote.inspection_id,
        customer_id=quote.customer_id,
        number=quote.number,
        version=(latest or 1) + 1,
        currency=quote.currency,  # the copied lines are priced in it
        valid_until=quote.valid_until,
    )
    db.add(copy)
    db.flush()
    for l in quote.lines:
        db.add(
            QuoteLine(
                quote_id=copy.id,
                finding_id=l.finding_id,
                price_item_id=l.price_item_id,
                position=l.position,
                description=l.description,
                quantity=l.quantity,
                unit_price=l.unit_price,
                unit_cost=l.unit_cost,
                line_total=l.line_total,
            )
        )
    db.flush()
    db.refresh(copy)
    recalc(copy, db)
    return copy
