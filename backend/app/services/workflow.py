"""The only place inspection and quote statuses change. Each move is checked against
an allowed-transitions table, so nothing can skip a step (e.g. send before approval)."""

from fastapi import HTTPException, status

from app.models import Inspection, InspectionStatus as S, Quote, QuoteStatus as Q, utcnow

INSPECTION_TRANSITIONS: dict[S, set[S]] = {
    S.scheduled: {S.in_progress, S.cancelled},
    S.in_progress: {S.submitted, S.cancelled},
    S.submitted: {S.processing},
    S.processing: {S.draft_ready, S.needs_attention},
    S.needs_attention: {S.processing, S.in_review},
    S.draft_ready: {S.in_review, S.processing},
    S.in_review: {S.approved, S.processing},
    S.approved: {S.sent, S.in_review},
    S.sent: set(),
    S.cancelled: set(),
}

QUOTE_TRANSITIONS: dict[Q, set[Q]] = {
    Q.draft: {Q.approved},
    Q.approved: {Q.sent, Q.draft},
    Q.sent: {Q.viewed, Q.accepted, Q.declined, Q.expired},
    Q.viewed: {Q.accepted, Q.declined, Q.expired},
    Q.accepted: set(),
    Q.declined: set(),
    Q.expired: set(),
}

EDITABLE_BY_TECHNICIAN = {S.scheduled, S.in_progress}
EDITABLE_BY_OFFICE = {S.submitted, S.draft_ready, S.in_review, S.needs_attention, S.in_progress, S.scheduled}


def move_inspection(insp: Inspection, to: S) -> None:
    current = S(insp.status)
    if to not in INSPECTION_TRANSITIONS[current]:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Can't move inspection from {current.value} to {to.value}")
    insp.status = to.value
    now = utcnow()
    if to == S.in_progress:
        insp.started_at = insp.started_at or now
    elif to == S.submitted:
        insp.submitted_at = now
    elif to == S.approved:
        insp.approved_at = now
    elif to == S.sent:
        insp.sent_at = now
    if to != S.needs_attention:
        insp.error = None


def move_quote(quote: Quote, to: Q) -> None:
    current = Q(quote.status)
    if to not in QUOTE_TRANSITIONS[current]:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Can't move quote from {current.value} to {to.value}")
    quote.status = to.value
    now = utcnow()
    if to == Q.approved:
        quote.approved_at = now
    elif to == Q.sent:
        quote.sent_at = now
    elif to == Q.viewed:
        quote.viewed_at = quote.viewed_at or now
    elif to in (Q.accepted, Q.declined):
        quote.decided_at = now
