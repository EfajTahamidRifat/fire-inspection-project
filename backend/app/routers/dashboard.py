from datetime import timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import require, user_can
from app.models import Inspection, InspectionStatus as S, Quote, QuoteStatus as Q, User, utcnow

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("/summary")
def summary(db: Session = Depends(get_db), user: User = Depends(require("dashboard.view"))):
    month_start = utcnow().replace(day=1, hour=0, minute=0, second=0, microsecond=0)

    def count_insp(*statuses: S) -> int:
        return db.scalar(
            select(func.count()).select_from(Inspection).where(
                Inspection.status.in_([s.value for s in statuses]), Inspection.deleted_at.is_(None)
            )
        )

    def sum_quotes(*statuses: Q, since=None, col=Quote.total) -> Decimal:
        q = select(func.coalesce(func.sum(col), 0)).where(Quote.status.in_([s.value for s in statuses]), Quote.deleted_at.is_(None))
        if since is not None:
            q = q.where(Quote.decided_at >= since)
        return db.scalar(q)

    open_statuses = (Q.sent, Q.viewed)
    stale = db.scalar(
        select(func.count()).select_from(Quote).where(
            Quote.status.in_([s.value for s in open_statuses]), Quote.sent_at < utcnow() - timedelta(days=7)
        )
    )
    out = {
        "inspections": {
            "scheduled": count_insp(S.scheduled),
            "in_progress": count_insp(S.in_progress),
            "waiting_for_review": count_insp(S.draft_ready, S.in_review, S.needs_attention),
            "processing": count_insp(S.submitted, S.processing),
        },
        "quotes": {
            "open_value": str(sum_quotes(*open_statuses)),
            "open_over_7_days": stale,
            "accepted_this_month": str(sum_quotes(Q.accepted, since=month_start)),
            "declined_this_month": str(sum_quotes(Q.declined, since=month_start)),
        },
    }
    if user_can(user, "margin.view", db):
        accepted = sum_quotes(Q.accepted, since=month_start)
        cost = sum_quotes(Q.accepted, since=month_start, col=Quote.cost_total)
        out["quotes"]["gross_margin_this_month"] = str(Decimal(accepted) - Decimal(cost))
    return out
