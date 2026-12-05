import uuid
from collections.abc import Callable

import jwt
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import CompanySettings, Inspection, Role, User
from app.permissions import permissions_for
from app.security import decode_access_token


def get_company(db: Session) -> CompanySettings:
    company = db.get(CompanySettings, 1)
    if company is None:
        company = CompanySettings(id=1)
        db.add(company)
        db.commit()
    return company


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not logged in")
    try:
        payload = decode_access_token(auth.removeprefix("Bearer ").strip())
        user_id = uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token")

    user = db.get(User, user_id)
    if user is None or not user.active or user.deleted_at is not None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account disabled")
    if user.role == Role.platform_admin and not get_company(db).platform_admin_allowed:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Support access is switched off by the owner")
    return user


def require(perm: str) -> Callable[..., User]:
    """Dependency: the logged-in user must have `perm`."""

    def checker(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
        if perm not in permissions_for(user.role, get_company(db)):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Missing permission: {perm}")
        return user

    return checker


def require_any(*perms: str) -> Callable[..., User]:
    def checker(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
        if not set(perms) & permissions_for(user.role, get_company(db)):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Missing permission: one of {', '.join(perms)}")
        return user

    return checker


def user_can(user: User, perm: str, db: Session) -> bool:
    return perm in permissions_for(user.role, get_company(db))


def load_inspection_for(user: User, inspection_id: uuid.UUID, db: Session) -> Inspection:
    """Fetch an inspection and enforce ownership: technicians only see their own assignments."""
    insp = db.get(Inspection, inspection_id)
    if insp is None or insp.deleted_at is not None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Inspection not found")
    if user_can(user, "inspection.view_all", db):
        return insp
    if user_can(user, "inspection.view_assigned", db) and insp.technician_id == user.id:
        return insp
    # Return 404, not 403, so people can't probe which ids exist.
    raise HTTPException(status.HTTP_404_NOT_FOUND, "Inspection not found")
