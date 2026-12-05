from datetime import datetime

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import require
from app.models import AuditLog, User

router = APIRouter(prefix="/audit", tags=["audit"])


class AuditOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    at: datetime
    user_id: str | None
    user_role: str | None
    action: str
    entity: str | None
    entity_id: str | None
    before: dict | None
    after: dict | None
    ip: str | None


@router.get("", response_model=list[AuditOut])
def list_audit(
    db: Session = Depends(get_db),
    _: User = Depends(require("audit.view")),
    action: str | None = None,
    entity_id: str | None = None,
    before_id: int | None = None,
    limit: int = Query(100, le=500),
):
    q = select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)
    if action:
        q = q.where(AuditLog.action.startswith(action))
    if entity_id:
        q = q.where(AuditLog.entity_id == entity_id)
    if before_id:
        q = q.where(AuditLog.id < before_id)
    rows = db.scalars(q).all()
    return [AuditOut.model_validate({**r.__dict__, "user_id": str(r.user_id) if r.user_id else None}) for r in rows]
