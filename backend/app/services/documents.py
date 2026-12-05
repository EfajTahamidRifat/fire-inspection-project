"""Branded PDFs for reports and quotes. Templates are chosen by name from settings
(report_template / quote_template), so a client's own layout is just a new template file."""

import base64
import io
from datetime import date
from decimal import Decimal
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, TemplateNotFound, select_autoescape
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import storage
from app.deps import get_company
from app.models import Customer, Inspection, Media, Quote, Report, Site, User

TEMPLATES = Path(__file__).resolve().parent.parent / "templates"
_env = Environment(loader=FileSystemLoader(TEMPLATES), autoescape=select_autoescape(["html", "css"]))


def _template(kind: str, name: str):
    try:
        return _env.get_template(f"{kind}_{name}.html")
    except TemplateNotFound:
        return _env.get_template(f"{kind}_default.html")


def _data_uri(data: bytes, content_type: str, max_side: int | None = None) -> str:
    if max_side:
        try:
            from PIL import Image

            im = Image.open(io.BytesIO(data))
            im.thumbnail((max_side, max_side))
            out = io.BytesIO()
            im.convert("RGB").save(out, format="JPEG", quality=80)
            data, content_type = out.getvalue(), "image/jpeg"
        except Exception:
            pass
    return f"data:{content_type};base64,{base64.b64encode(data).decode()}"


def _logo(company) -> str | None:
    if not company.logo_key:
        return None
    try:
        ext = company.logo_key.rsplit(".", 1)[-1]
        ct = {"png": "image/png", "jpg": "image/jpeg", "svg": "image/svg+xml", "webp": "image/webp"}.get(ext, "image/png")
        return _data_uri(storage.get_bytes(company.logo_key), ct)
    except Exception:
        return None


def _money_fmt(currency: str):
    symbol = {"USD": "$", "AUD": "$", "CAD": "$", "NZD": "$", "GBP": "£", "EUR": "€"}.get(currency, "")

    def money(v) -> str:
        return f"{symbol}{Decimal(v):,.2f}"

    return money


def _qty(v) -> str:
    v = Decimal(v)
    return f"{v:.0f}" if v == v.to_integral() else f"{v:.2f}"


def render_report_pdf(db: Session, insp: Inspection, report: Report) -> bytes:
    from weasyprint import HTML

    company = get_company(db)
    site = db.get(Site, insp.site_id)
    customer = db.get(Customer, site.customer_id)
    tech = db.get(User, insp.technician_id) if insp.technician_id else None
    approver = db.get(User, report.approved_by) if report.approved_by else None
    findings = report.snapshot.get("findings", [])
    order = {"critical": 0, "major": 1, "minor": 2}
    findings = sorted(findings, key=lambda f: order.get(f.get("severity") or "minor", 3))

    photos: dict[str, list[str]] = {}
    media = db.scalars(
        select(Media).where(Media.inspection_id == insp.id, Media.kind == "photo", Media.uploaded.is_(True), Media.deleted_at.is_(None))
    ).all()
    for m in media:
        if m.finding_id and len(photos.get(str(m.finding_id), [])) < 4:
            try:
                photos.setdefault(str(m.finding_id), []).append(_data_uri(storage.get_bytes(m.storage_key), m.content_type, 900))
            except Exception:
                continue

    counts = {s: sum(1 for f in findings if f.get("severity") == s) for s in ("critical", "major", "minor")}
    html = _template("report", company.report_template).render(
        company=company,
        logo=_logo(company),
        insp=insp,
        site=site,
        customer=customer,
        technician=tech.name if tech else "—",
        approver=approver.name if approver else "—",
        inspected_on=(insp.submitted_at or insp.started_at or insp.created_at).date().isoformat(),
        report_no=f"R-{str(insp.id)[:8].upper()}",
        version=report.version,
        summary=report.snapshot.get("summary"),
        findings=findings,
        photos=photos,
        counts=counts,
    )
    return HTML(string=html).write_pdf()


def render_quote_pdf(db: Session, quote: Quote, accept_url: str | None = None) -> bytes:
    from weasyprint import HTML

    company = get_company(db)
    insp = db.get(Inspection, quote.inspection_id)
    site = db.get(Site, insp.site_id)
    customer = db.get(Customer, quote.customer_id)
    tax_pct = (Decimal(company.tax_rate) * 100).normalize() if company.tax_rate else None
    html = _template("quote", company.quote_template).render(
        company=company,
        logo=_logo(company),
        quote=quote,
        site=site,
        customer=customer,
        issued_on=(quote.sent_at or quote.approved_at or quote.created_at).date().isoformat() if quote.created_at else date.today().isoformat(),
        money=_money_fmt(company.currency),
        qty=_qty,
        tax_pct=f"{tax_pct:f}" if tax_pct else None,
        accept_url=accept_url,
    )
    return HTML(string=html).write_pdf()


def store_report_pdf(db: Session, insp: Inspection, report: Report) -> bytes:
    """Render, save to storage, remember the key. Returns the PDF bytes."""
    pdf = render_report_pdf(db, insp, report)
    key = f"documents/reports/{insp.id}/v{report.version}.pdf"
    storage.put_bytes(key, pdf, "application/pdf")
    report.pdf_key = key
    return pdf


def store_quote_pdf(db: Session, quote: Quote, accept_url: str | None = None) -> bytes:
    pdf = render_quote_pdf(db, quote, accept_url)
    key = f"documents/quotes/{quote.number}/v{quote.version}.pdf"
    storage.put_bytes(key, pdf, "application/pdf")
    quote.pdf_key = key
    return pdf


def latest_report(db: Session, insp: Inspection) -> Report | None:
    return db.scalar(select(Report).where(Report.inspection_id == insp.id).order_by(Report.version.desc()))

