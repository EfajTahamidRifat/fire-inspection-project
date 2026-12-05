"""Price list. Prices only ever reach quotes through code — the AI may pick a code from
this list, but never sets a price."""

import csv
import io
import uuid
from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, status
from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit
from app.db import get_db
from app.deps import require, user_can
from app.models import PriceItem, User
from app.schemas import ImportResult, PriceItemIn, PriceItemOut, PriceItemWithCost

router = APIRouter(prefix="/price-items", tags=["price list"])
REQUIRED = {"code", "name", "unit_price"}
MAX_IMPORT_BYTES = 5 * 1024 * 1024


@router.get("", response_model=list[PriceItemWithCost])
def list_items(
    include_inactive: bool = False, db: Session = Depends(get_db), user: User = Depends(require("price.view"))
):
    """unit_cost is only filled in for roles allowed to see margins; everyone else gets null."""
    q = select(PriceItem).where(PriceItem.deleted_at.is_(None)).order_by(PriceItem.category, PriceItem.code)
    if not include_inactive:
        q = q.where(PriceItem.active.is_(True))
    show_cost = user_can(user, "margin.view", db)
    out = []
    for i in db.scalars(q).all():
        row = PriceItemWithCost.model_validate(i)
        if not show_cost:
            row.unit_cost = None
        out.append(row)
    return out


@router.post("", response_model=PriceItemOut, status_code=201)
def create_item(
    body: PriceItemIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require("price.manage"))
):
    if db.scalar(select(PriceItem).where(PriceItem.code == body.code)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Code already exists")
    data = body.model_dump()
    if not user_can(actor, "margin.view", db):
        data["unit_cost"] = None
    item = PriceItem(**data)
    db.add(item)
    db.flush()
    audit.record(db, "price.created", actor, "price_item", item.id, after=body.model_dump(), request=request)
    db.commit()
    return item


@router.patch("/{item_id}", response_model=PriceItemOut)
def update_item(
    item_id: uuid.UUID,
    body: PriceItemIn,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require("price.manage")),
):
    item = db.get(PriceItem, item_id)
    if item is None or item.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Price item not found")
    changes = body.model_dump(exclude_unset=True)
    if not user_can(actor, "margin.view", db):
        changes.pop("unit_cost", None)  # people who can't see costs can't change them either
    before = {k: getattr(item, k) for k in changes}
    for k, v in changes.items():
        setattr(item, k, v)
    audit.record(db, "price.updated", actor, "price_item", item.id, before=before, after=changes, request=request)
    db.commit()
    return item


def _rows_from_upload(filename: str, data: bytes) -> list[dict]:
    name = filename.lower()
    if name.endswith(".csv"):
        reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig")))
        return [{(k or "").strip().lower(): (v or "").strip() for k, v in row.items()} for row in reader]
    if name.endswith(".xlsx"):
        ws = load_workbook(io.BytesIO(data), read_only=True, data_only=True).active
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            return []
        headers = [str(h or "").strip().lower() for h in rows[0]]
        return [
            {headers[i]: ("" if v is None else str(v).strip()) for i, v in enumerate(r) if i < len(headers)}
            for r in rows[1:]
            if any(v not in (None, "") for v in r)
        ]
    raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Upload a .csv or .xlsx file")


def _dec(v: str) -> Decimal | None:
    v = v.replace("$", "").replace(",", "").strip()
    return Decimal(v) if v else None


@router.post("/import", response_model=ImportResult)
async def import_items(
    file: UploadFile, request: Request, db: Session = Depends(get_db), actor: User = Depends(require("price.manage"))
):
    """Columns: code, name, unit_price (required); category, unit, unit_cost, labour_hours (optional).
    Existing codes are updated, new codes created. Rows with errors are skipped and reported."""
    data = await file.read(MAX_IMPORT_BYTES + 1)
    if len(data) > MAX_IMPORT_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "File must be under 5 MB")
    rows = _rows_from_upload(file.filename or "", data)
    if rows and not REQUIRED <= set(rows[0].keys()):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Missing columns: {sorted(REQUIRED - set(rows[0]))}")

    created = updated = 0
    errors: list[str] = []
    for n, row in enumerate(rows, start=2):
        try:
            body = PriceItemIn(
                code=row["code"],
                name=row["name"],
                unit_price=_dec(row["unit_price"]),
                category=row.get("category") or None,
                unit=row.get("unit") or "each",
                unit_cost=_dec(row.get("unit_cost", "")),
                labour_hours=_dec(row.get("labour_hours", "")),
            )
        except (InvalidOperation, ValueError, TypeError) as e:
            errors.append(f"Row {n}: {str(e).splitlines()[0]}")
            continue
        item = db.scalar(select(PriceItem).where(PriceItem.code == body.code))
        if item:
            for k, v in body.model_dump().items():
                setattr(item, k, v)
            item.deleted_at = None
            updated += 1
        else:
            db.add(PriceItem(**body.model_dump()))
            created += 1
    audit.record(
        db, "price.imported", actor, "price_item", None,
        after={"file": file.filename, "created": created, "updated": updated, "errors": len(errors)}, request=request,
    )
    db.commit()
    return ImportResult(created=created, updated=updated, errors=errors[:100])
