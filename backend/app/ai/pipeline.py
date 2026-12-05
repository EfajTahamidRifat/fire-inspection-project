"""Runs after a technician submits an inspection (as a background job).

  1. transcribe voice notes
  2. per finding: photos + transcript + notes -> structured description (AI)
     photos not linked to a finding -> new suggested findings (AI)
  3. match each finding to a price-list CODE (AI may only pick from our list)
  4. build the draft quote (code does all money maths)
  5. write the report summary (AI)
  -> status draft_ready, or needs_attention with the error

Every AI call is logged in ai_runs with model + prompt version. Findings with low
confidence, critical severity or no price match are flagged for human review."""

import io
import time
import traceback
import uuid
from collections import defaultdict
from decimal import Decimal

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import storage
from app.ai.provider import AIProvider, AIResponse, Image, get_provider, load_prompt
from app.ai.schemas import ExtractResult, PriceMatchResult, SummaryResult
from app.ai.transcribe import transcribe
from app.db import SessionLocal
from app.deps import get_company
from app.models import (
    AIRun,
    Asset,
    Finding,
    Inspection,
    InspectionStatus as S,
    Media,
    PriceItem,
    Site,
)
from app.services import workflow
from app.services.quoting import build_draft_quote

PROMPT_VERSIONS = {"extract": "extract_v1", "match": "match_v1", "summary": "summary_v1"}
LOW_CONFIDENCE = 0.6
MAX_IMAGES_PER_CALL = 6
MAX_IMAGE_SIDE = 1600


def run_pipeline(inspection_id: str) -> None:
    db = SessionLocal()
    try:
        insp = db.get(Inspection, uuid.UUID(inspection_id))
        if insp is None or S(insp.status) != S.processing:
            return
        _run(db, insp, get_provider())
        workflow.move_inspection(insp, S.draft_ready)
        db.commit()
    except Exception as e:  # never leave an inspection stuck in "processing"
        db.rollback()
        insp = db.get(Inspection, uuid.UUID(inspection_id))
        if insp is not None and S(insp.status) == S.processing:
            workflow.move_inspection(insp, S.needs_attention)
            insp.error = f"{type(e).__name__}: {e}"[:2000]
            db.commit()
        traceback.print_exc()
    finally:
        db.close()


def _run(db: Session, insp: Inspection, ai: AIProvider) -> None:
    site = db.get(Site, insp.site_id)
    media = db.scalars(select(Media).where(Media.inspection_id == insp.id, Media.uploaded.is_(True), Media.deleted_at.is_(None))).all()

    # 1. transcribe
    for m in media:
        if m.kind == "audio" and m.transcript is None:
            m.transcript = transcribe(storage.get_bytes(m.storage_key), suffix="." + m.storage_key.rsplit(".", 1)[-1])
    db.flush()

    by_finding: dict[uuid.UUID | None, list[Media]] = defaultdict(list)
    for m in media:
        by_finding[m.finding_id].append(m)

    # 2a. improve each technician finding
    findings = db.scalars(select(Finding).where(Finding.inspection_id == insp.id, Finding.deleted_at.is_(None))).all()
    for f in findings:
        evidence = by_finding.get(f.id, [])
        asset = db.get(Asset, f.asset_id) if f.asset_id else None
        result = _extract(db, ai, insp, site, evidence, notes=f.technician_notes or f.description, location=f.location_text, asset=asset)
        if result is None:
            f.needs_review = True
            continue
        if not result.findings:
            f.needs_review = True
            f.ai_confidence = 0.0
            continue
        best = max(result.findings, key=lambda x: x.confidence)
        _apply(f, best)
        for extra in result.findings:  # the AI saw more than one problem in this evidence
            if extra is not best:
                db.add(_new_finding(insp, extra, asset_id=f.asset_id))

    # 2b. photos/notes not linked to any finding
    loose = by_finding.get(None, [])
    if loose or (insp.technician_notes and not findings):
        result = _extract(db, ai, insp, site, loose, notes=insp.technician_notes, location=None, asset=None)
        if result:
            for ef in result.findings:
                db.add(_new_finding(insp, ef))
    db.flush()

    # 3. match prices (codes only)
    findings = db.scalars(select(Finding).where(Finding.inspection_id == insp.id, Finding.deleted_at.is_(None))).all()
    _match_prices(db, ai, insp, [f for f in findings if f.price_item_id is None])

    # 4. draft quote (code does the maths)
    build_draft_quote(db, insp)

    # 5. summary
    company = get_company(db)
    lines = "\n".join(f"- [{f.severity}] {f.category}: {f.description} (at {f.location_text or 'n/a'})" for f in findings) or "(none)"
    prompt = load_prompt(PROMPT_VERSIONS["summary"]).format(
        tone=company.ai_tone, site_name=site.name, inspection_type=insp.type, findings=lines
    )
    resp = _call(db, ai, insp, "summary", prompt)
    if resp is not None:
        try:
            insp.summary = SummaryResult.model_validate(resp.data).summary
        except ValidationError as e:
            _log_error(db, ai, insp, "summary", e)


def _extract(db, ai, insp, site, evidence, notes, location, asset) -> ExtractResult | None:
    images = [_prepare_image(storage.get_bytes(m.storage_key), m.content_type) for m in evidence if m.kind == "photo"][:MAX_IMAGES_PER_CALL]
    transcript = " ".join(m.transcript for m in evidence if m.kind == "audio" and m.transcript) or "none"
    prompt = load_prompt(PROMPT_VERSIONS["extract"]).format(
        site_name=site.name,
        asset=f"{asset.type} {asset.make_model or ''} at {asset.location or ''}".strip() if asset else "not linked",
        location=location or "not given",
        notes=(notes or "none").replace("\n", " ")[:4000],
        transcript=transcript[:6000],
    )
    for attempt in range(2):  # one retry if the JSON doesn't validate
        resp = _call(db, ai, insp, "extract", prompt, images)
        if resp is None:
            return None
        try:
            return ExtractResult.model_validate(resp.data)
        except ValidationError as e:
            _log_error(db, ai, insp, "extract.validate", e)
    return None


def _apply(f: Finding, ef) -> None:
    f.location_text = f.location_text or ef.location_text
    f.category = ef.category
    if not f.technician_notes and f.description:
        f.technician_notes = f.description
    f.description = ef.description
    f.severity = ef.severity.value
    f.recommended_action = ef.recommended_action
    f.ai_confidence = ef.confidence
    f.source = "ai"
    f.needs_review = ef.confidence < LOW_CONFIDENCE or ef.severity.value == "critical"


def _new_finding(insp: Inspection, ef, asset_id=None) -> Finding:
    f = Finding(inspection_id=insp.id, asset_id=asset_id, quantity=Decimal("1"))
    _apply(f, ef)
    return f


def _match_prices(db: Session, ai: AIProvider, insp: Inspection, findings: list[Finding]) -> None:
    if not findings:
        return
    items = db.scalars(select(PriceItem).where(PriceItem.active.is_(True), PriceItem.deleted_at.is_(None))).all()
    if not items:
        for f in findings:
            f.needs_review = True
        return
    by_code = {i.code: i for i in items}
    refs = {str(i + 1): f for i, f in enumerate(findings)}
    prompt = load_prompt(PROMPT_VERSIONS["match"]).format(
        price_list="\n".join(f"{i.code} | {i.name} | {i.category or ''} | {i.unit}" for i in items),
        findings="\n".join(f"{r} | {f.category} | {f.description} | {f.recommended_action}" for r, f in refs.items()),
    )
    resp = _call(db, ai, insp, "match", prompt)
    matched: set[str] = set()
    if resp is not None:
        try:
            result = PriceMatchResult.model_validate(resp.data)
        except ValidationError as e:
            _log_error(db, ai, insp, "match.validate", e)
            result = PriceMatchResult(matches=[])
        for m in result.matches:
            f = refs.get(m.finding_ref)
            if f is None or m.code is None:
                continue
            item = by_code.get(m.code)  # the AI may only use codes we gave it
            if item is None:
                continue
            f.price_item_id = item.id
            f.quantity = Decimal(str(m.quantity)).quantize(Decimal("0.01"))
            if m.confidence < LOW_CONFIDENCE:
                f.needs_review = True
            matched.add(m.finding_ref)
    for r, f in refs.items():
        if r not in matched:
            f.needs_review = True  # "needs pricing" — a human picks the item


def _call(db, ai, insp, step, prompt, images=None) -> AIResponse | None:
    started = time.monotonic()
    try:
        resp = ai.complete_json(prompt, images)
    except Exception as e:
        db.add(
            AIRun(
                inspection_id=insp.id, step=step, provider=ai.name, model=ai.model,
                prompt_version=PROMPT_VERSIONS.get(step.split(".")[0], "n/a"),
                input_ref={"images": len(images or [])}, error=f"{type(e).__name__}: {e}"[:2000],
                duration_ms=int((time.monotonic() - started) * 1000),
            )
        )
        db.flush()
        return None
    db.add(
        AIRun(
            inspection_id=insp.id, step=step, provider=ai.name, model=resp.model,
            prompt_version=PROMPT_VERSIONS.get(step, "n/a"), input_ref={"images": len(images or [])},
            output_json=resp.data, prompt_tokens=resp.prompt_tokens, completion_tokens=resp.completion_tokens,
            duration_ms=resp.duration_ms,
        )
    )
    db.flush()
    return resp


def _log_error(db, ai, insp, step, err) -> None:
    db.add(AIRun(inspection_id=insp.id, step=step, provider=ai.name, model=ai.model, prompt_version="n/a", error=str(err)[:2000]))
    db.flush()


def _prepare_image(data: bytes, content_type: str) -> Image:
    """Shrink big phone photos before sending (cheaper, faster). Originals stay in storage."""
    try:
        from PIL import Image as PILImage

        im = PILImage.open(io.BytesIO(data))
        im.thumbnail((MAX_IMAGE_SIDE, MAX_IMAGE_SIDE))
        out = io.BytesIO()
        im.convert("RGB").save(out, format="JPEG", quality=85)
        return Image(out.getvalue(), "image/jpeg")
    except Exception:
        return Image(data, content_type)
