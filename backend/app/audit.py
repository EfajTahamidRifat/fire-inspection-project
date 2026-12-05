from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from app.models import AuditLog, User


def record(
    db: Session,
    action: str,
    user: User | None = None,
    entity: str | None = None,
    entity_id: Any = None,
    before: dict | None = None,
    after: dict | None = None,
    request: Request | None = None,
) -> None:
    """Add an audit row to the current transaction (committed with the change it describes)."""
    db.add(
        AuditLog(
            user_id=user.id if user else None,
            user_role=user.role if user else None,
            action=action,
            entity=entity,
            entity_id=str(entity_id) if entity_id is not None else None,
            before=_jsonable(before),
            after=_jsonable(after),
            ip=request.client.host if request and request.client else None,
        )
    )


def _jsonable(d: dict | None) -> dict | None:
    if d is None:
        return None
    return {k: (str(v) if v is not None and not isinstance(v, (str, int, float, bool, list, dict)) else v) for k, v in d.items()}
