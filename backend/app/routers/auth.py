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
from app.schemas import LoginIn, MeOut, PasswordChangeIn, TokenOut, UserOut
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
