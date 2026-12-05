"""Background jobs that send reports, quotes and follow-up reminders to customers,
plus the signed link customers use to view and accept a quote without an account."""

import uuid
from datetime import datetime, time, timedelta, timezone
from html import escape

import jwt
from sqlalchemy import select

from app.config import get_settings
from app.db import SessionLocal
from app.deps import get_company
from app.models import AuditLog, Customer, FollowUp, Inspection, Quote, QuoteStatus as Q, Site, utcnow
from app.services import documents
from app.services.mailer import send_email

LINK_PURPOSE = "quote-link"


# ---------- signed public link ----------
def quote_link_token(quote: Quote) -> str:
    s = get_settings()
    valid = quote.valid_until or (utcnow() + timedelta(days=30)).date()
    exp = datetime.combine(valid, time.max, tzinfo=timezone.utc) + timedelta(days=s.quote_link_grace_days)
    return jwt.encode({"purpose": LINK_PURPOSE, "qid": str(quote.id), "exp": exp}, s.jwt_secret, algorithm=s.jwt_algorithm)


def read_quote_link(token: str) -> uuid.UUID:
    s = get_settings()
    payload = jwt.decode(token, s.jwt_secret, algorithms=[s.jwt_algorithm])
    if payload.get("purpose") != LINK_PURPOSE:
        raise jwt.InvalidTokenError("wrong purpose")
    return uuid.UUID(payload["qid"])


def quote_link(quote: Quote) -> str:
    return f"{get_settings().public_app_url.rstrip('/')}/q/{quote_link_token(quote)}"


# ---------- emails ----------
def _wrap(company, body_html: str) -> str:
    return (
        f'<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111827">'
        f'<div style="border-bottom:3px solid {company.primary_color};padding:12px 0;font-weight:bold;font-size:18px">'
        f"{escape(company.company_name)}</div>{body_html}"
        f'<p style="color:#6b7280;font-size:12px;margin-top:24px">{escape(company.company_name)}'
        f'{" · " + escape(company.phone) if company.phone else ""}</p></div>'
    )


def _button(url: str, label: str, color: str) -> str:
    return (
        f'<p><a href="{escape(url)}" style="background:{color};color:#fff;padding:12px 20px;border-radius:6px;'
        f'text-decoration:none;display:inline-block;font-weight:bold">{escape(label)}</a></p>'
    )


def send_inspection_report(inspection_id: str) -> None:
    """Emails the approved report PDF (and the approved quote with its accept link, if any)."""
    db = SessionLocal()
    try:
        insp = db.get(Inspection, uuid.UUID(inspection_id))
        company = get_company(db)
        site = db.get(Site, insp.site_id)
        customer = db.get(Customer, site.customer_id)
        report = documents.latest_report(db, insp)
        pdf = documents.store_report_pdf(db, insp, report)
        attachments = [(f"Inspection report - {site.name}.pdf", pdf, "application/pdf")]
        body = (
            f"<p>Hi {escape(customer.contact_name or customer.name)},</p>"
            f"<p>Please find attached the fire safety inspection report for <strong>{escape(site.name)}</strong>.</p>"
            f"<p>{escape(insp.summary or '')}</p>"
        )
        text = f"Hi,\n\nAttached is the fire safety inspection report for {site.name}.\n\n{insp.summary or ''}\n\n{company.company_name}"
        send_email(
            customer.email,
            f"Fire safety inspection report — {site.name}",
            _wrap(company, body),
            text,
            attachments,
            reply_to=company.sender_email,
            from_name=company.company_name,
        )
        db.add(AuditLog(action="email.report_sent", entity="inspection", entity_id=str(insp.id), after={"to": customer.email}))
        db.commit()
    finally:
        db.close()


def send_quote(quote_id: str) -> None:
    db = SessionLocal()
    try:
        quote = db.get(Quote, uuid.UUID(quote_id))
        company = get_company(db)
        insp = db.get(Inspection, quote.inspection_id)
        site = db.get(Site, insp.site_id)
        customer = db.get(Customer, quote.customer_id)
        link = quote_link(quote)
        pdf = documents.store_quote_pdf(db, quote, accept_url=link)
        money = documents._money_fmt(company.currency)
        body = (
            f"<p>Hi {escape(customer.contact_name or customer.name)},</p>"
            f"<p>Following our inspection of <strong>{escape(site.name)}</strong>, here is our quote for the recommended repairs.</p>"
            f"<p style='font-size:20px'><strong>Total: {money(quote.total)}</strong></p>"
            + _button(link, "View and approve quote", company.primary_color)
            + f"<p style='color:#6b7280'>Quote {escape(quote.number)} · valid until {quote.valid_until}</p>"
        )
        text = f"Hi,\n\nHere is our quote {quote.number} for {site.name}: {money(quote.total)}.\nView and approve it here: {link}\n\n{company.company_name}"
        send_email(
            customer.email,
            f"Quote {quote.number} — {site.name}",
            _wrap(company, body),
            text,
            [(f"Quote {quote.number}.pdf", pdf, "application/pdf")],
            reply_to=company.sender_email,
            from_name=company.company_name,
        )
        db.add(AuditLog(action="email.quote_sent", entity="quote", entity_id=str(quote.id), after={"to": customer.email}))
        db.commit()
    finally:
        db.close()


def process_due_follow_ups() -> int:
    """Sends reminder emails for quotes nobody has answered, and expires old quotes.
    Run every few minutes by the scheduler service."""
    db = SessionLocal()
    sent = 0
    try:
        now = utcnow()
        for quote in db.scalars(select(Quote).where(Quote.status.in_([Q.sent.value, Q.viewed.value]))).all():
            if quote.valid_until and quote.valid_until < now.date():
                quote.status = Q.expired.value
                db.add(AuditLog(action="quote.expired", entity="quote", entity_id=str(quote.id)))
        db.commit()

        due = db.scalars(select(FollowUp).where(FollowUp.status == "pending", FollowUp.due_at <= now)).all()
        company = get_company(db)
        for fu in due:
            quote = db.get(Quote, fu.quote_id)
            if quote is None or quote.status not in (Q.sent.value, Q.viewed.value):
                fu.status = "cancelled"
                continue
            customer = db.get(Customer, quote.customer_id)
            if not customer or not customer.email:
                fu.status = "cancelled"
                continue
            link = quote_link(quote)
            body = (
                f"<p>Hi {escape(customer.contact_name or customer.name)},</p>"
                f"<p>Just checking you received quote {escape(quote.number)}. Happy to answer any questions, "
                f"or you can approve it online:</p>" + _button(link, "View quote", company.primary_color)
            )
            send_email(
                customer.email,
                f"Following up: quote {quote.number}",
                _wrap(company, body),
                f"Hi,\n\nJust checking you received quote {quote.number}. View it here: {link}\n\n{company.company_name}",
                reply_to=company.sender_email,
                from_name=company.company_name,
            )
            fu.status = "done"
            db.add(AuditLog(action="email.follow_up_sent", entity="quote", entity_id=str(quote.id)))
            sent += 1
        db.commit()
        return sent
    finally:
        db.close()


def notify_technician(inspection_id: str, kind: str) -> None:
    """Emails the assigned technician about a new, moved or cancelled job."""
    from app.models import User

    db = SessionLocal()
    try:
        insp = db.get(Inspection, uuid.UUID(inspection_id))
        tech = db.get(User, insp.technician_id) if insp and insp.technician_id else None
        if tech is None or not tech.active:
            return
        company = get_company(db)
        site = db.get(Site, insp.site_id)
        when = insp.scheduled_for.strftime("%a %d %b %Y, %H:%M UTC") if insp.scheduled_for else "date to be confirmed"
        title = {"new": "New job", "rescheduled": "Job moved", "cancelled": "Job cancelled"}[kind]
        link = f"{get_settings().public_app_url.rstrip('/')}/jobs/{insp.id}"
        body = (
            f"<p>Hi {escape(tech.name.split()[0])},</p>"
            f"<p><strong>{title}:</strong> {escape(site.name)}<br>{escape(site.address)}<br>{when}</p>"
            + (f"<p style='color:#374151'>Access: {escape(site.access_notes)}</p>" if site.access_notes and kind != "cancelled" else "")
            + (_button(link, "Open job", company.primary_color) if kind != "cancelled" else "")
        )
        send_email(
            tech.email,
            f"{title}: {site.name}",
            _wrap(company, body),
            f"{title}: {site.name}, {site.address}, {when}.\n{'' if kind == 'cancelled' else link}",
            from_name=company.company_name,
        )
    finally:
        db.close()
