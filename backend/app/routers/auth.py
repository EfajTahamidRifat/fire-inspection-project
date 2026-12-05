from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import audit
from app.config import get_settings
from app.db import get_db
from app.deps import get_company, get_current_user
from app.models import RefreshToken, User
from app.permissions import permissions_for
from app.schemas import ForgotIn, LoginIn, MeOut, PasswordChangeIn, ResetIn, TokenOut, UserOut
from app.security import (
    create_access_token,
    hash_password,
    hash_token,
    new_refresh_token,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])
COOKIE = "refresh_token"
COOKIE_PATH = "/api/v1/auth"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _issue(db: Session, user: User, response: Response, device: str | None) -> TokenOut:
    s = get_settings()
    raw, hashed = new_refresh_token()
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hashed,
            device=device,
            expires_at=_now() + timedelta(days=s.refresh_token_days),
        )
    )
    response.set_cookie(
        COOKIE,
        raw,
        max_age=s.refresh_token_days * 86400,
        httponly=True,
        secure=s.cookie_secure,
        samesite="strict",
        path=COOKIE_PATH,
    )
    return TokenOut(
        access_token=create_access_token(user.id, user.role),
        expires_in=s.access_token_minutes * 60,
        user=UserOut.model_validate(user),
        permissions=sorted(permissions_for(user.role, get_company(db))),
    )


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    s = get_settings()
    user = db.scalar(select(User).where(User.email == body.email.lower(), User.deleted_at.is_(None)))
    generic = HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong email or password")

    if user is None:
        verify_password(body.password, hash_password("timing-equaliser"))  # avoid leaking which emails exist
        raise generic
    if _aware(user.locked_until) and _aware(user.locked_until) > _now():
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Try again later.")
    if not verify_password(body.password, user.password_hash):
        user.failed_logins += 1
        if user.failed_logins >= s.login_max_failures:
            user.locked_until = _now() + timedelta(minutes=s.login_lock_minutes)
            user.failed_logins = 0
            audit.record(db, "auth.locked", user, "user", user.id, request=request)
        db.commit()
        raise generic
    if not user.active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Account disabled")

    user.failed_logins = 0
    user.locked_until = None
    user.last_login = _now()
    out = _issue(db, user, response, body.device)
    audit.record(db, "auth.login", user, "user", user.id, request=request)
    db.commit()
    return out


@router.post("/refresh", response_model=TokenOut)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    refresh_token: str | None = Cookie(default=None),
):
    if not refresh_token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "No session")
    token = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token)))
    if token is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid session")

    user = db.get(User, token.user_id)
    if token.revoked_at is not None:
        # A revoked token was used again: it was probably stolen. Log out every device.
        db.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == token.user_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=_now())
        )
        audit.record(db, "auth.refresh_reuse_detected", user, "user", token.user_id, request=request)
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session ended for safety. Please log in again.")
    if _aware(token.expires_at) < _now() or user is None or not user.active or user.deleted_at:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired")

    token.revoked_at = _now()
    out = _issue(db, user, response, token.device)
    db.flush()
    token.replaced_by = db.scalar(
        select(RefreshToken.id).where(RefreshToken.user_id == user.id).order_by(RefreshToken.created_at.desc())
    )
    db.commit()
    return out


@router.post("/logout", status_code=204)
def logout(response: Response, db: Session = Depends(get_db), refresh_token: str | None = Cookie(default=None)):
    if refresh_token:
        token = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token)))
        if token and token.revoked_at is None:
            token.revoked_at = _now()
            db.commit()
    response.delete_cookie(COOKIE, path=COOKIE_PATH)


@router.get("/me", response_model=MeOut)
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return MeOut(user=UserOut.model_validate(user), permissions=sorted(permissions_for(user.role, get_company(db))))


@router.post("/password", status_code=204)
def change_password(
    body: PasswordChangeIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is wrong")
    user.password_hash = hash_password(body.new_password)
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=_now())
    )
    audit.record(db, "auth.password_changed", user, "user", user.id, request=request)
    db.commit()


# ---------- forgot / reset password ----------
RESET_PURPOSE = "password-reset"


def _pw_fingerprint(user: User) -> str:
    # Changes whenever the password changes, so a reset link works only once.
    import hashlib

    return hashlib.sha256(user.password_hash.encode()).hexdigest()[:16]


def reset_token(user: User) -> str:
    import jwt

    s = get_settings()
    return jwt.encode(
        {"purpose": RESET_PURPOSE, "sub": str(user.id), "fp": _pw_fingerprint(user), "exp": _now() + timedelta(hours=1)},
        s.jwt_secret,
        algorithm=s.jwt_algorithm,
    )


@router.post("/forgot", status_code=204)
def forgot_password(body: ForgotIn, request: Request, db: Session = Depends(get_db)):
    """Always answers 204, whether or not the email exists, so accounts can't be discovered."""
    from app.jobs import enqueue
    from app.models import AuditLog

    user = db.scalar(select(User).where(User.email == body.email.lower(), User.deleted_at.is_(None)))
    if user is None or not user.active:
        return
    recent = db.scalar(
        select(AuditLog.id).where(
            AuditLog.action == "auth.reset_requested",
            AuditLog.entity_id == str(user.id),
            AuditLog.at > _now() - timedelta(minutes=2),
        )
    )
    if recent:  # one email per 2 minutes per account
        return
    audit.record(db, "auth.reset_requested", user, "user", user.id, request=request)
    db.commit()
    enqueue(send_reset_email, str(user.id))


def send_reset_email(user_id: str) -> None:
    import uuid as _uuid
    from html import escape

    from app.db import SessionLocal
    from app.services.delivery import _button, _wrap
    from app.services.mailer import send_email

    db = SessionLocal()
    try:
        user = db.get(User, _uuid.UUID(user_id))
        company = get_company(db)
        link = f"{get_settings().public_app_url.rstrip('/')}/reset/{reset_token(user)}"
        body = (
            f"<p>Hi {escape(user.name)},</p><p>Someone asked to reset your password. If it was you, use the button below. "
            f"The link works once and expires in 1 hour.</p>" + _button(link, "Choose a new password", company.primary_color)
            + "<p style='color:#6b7280'>If you didn't ask for this, ignore this email. Your password won't change.</p>"
        )
        send_email(
            user.email,
            f"Reset your password — {company.company_name}",
            _wrap(company, body),
            f"Hi {user.name},\n\nReset your password here (works once, expires in 1 hour):\n{link}\n\nIf you didn't ask for this, ignore this email.",
            from_name=company.company_name,
        )
    finally:
        db.close()


@router.post("/reset", status_code=204)
def reset_password(body: ResetIn, request: Request, db: Session = Depends(get_db)):
    import uuid as _uuid

    import jwt

    s = get_settings()
    bad = HTTPException(status.HTTP_400_BAD_REQUEST, "This reset link is invalid or has expired. Ask for a new one.")
    try:
        payload = jwt.decode(body.token, s.jwt_secret, algorithms=[s.jwt_algorithm])
        if payload.get("purpose") != RESET_PURPOSE:
            raise bad
        user = db.get(User, _uuid.UUID(payload["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        raise bad
    if user is None or not user.active or user.deleted_at or payload.get("fp") != _pw_fingerprint(user):
        raise bad
    user.password_hash = hash_password(body.new_password)
    user.failed_logins = 0
    user.locked_until = None
    db.execute(
        update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)).values(revoked_at=_now())
    )
    audit.record(db, "auth.password_reset", user, "user", user.id, request=request)
    db.commit()
