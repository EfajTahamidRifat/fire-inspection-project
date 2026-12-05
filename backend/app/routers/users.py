import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app import audit
from app.db import get_db
from app.deps import require, require_any
from app.models import Customer, RefreshToken, Role, User, utcnow
from app.schemas import UserCreate, UserOut, UserUpdate
from app.security import hash_password

router = APIRouter(prefix="/users", tags=["users"])


def _active_owner_count(db: Session) -> int:
    return db.scalar(
        select(func.count()).select_from(User).where(
            User.role == Role.owner, User.active.is_(True), User.deleted_at.is_(None)
        )
    )


@router.get("", response_model=list[UserOut])
def list_users(db: Session = Depends(get_db), _: User = Depends(require("user.manage"))):
    return db.scalars(
        select(User).where(User.deleted_at.is_(None), User.role != Role.platform_admin).order_by(User.name)
    ).all()


class StaffOut(BaseModel):
    id: uuid.UUID
    name: str
    role: str


@router.get("/staff", response_model=list[StaffOut])
def list_staff(db: Session = Depends(get_db), _: User = Depends(require_any("inspection.schedule", "inspection.view_all"))):
    """Names of people who can be assigned inspections (for the schedule form and job lists)."""
    rows = db.scalars(
        select(User).where(
            User.deleted_at.is_(None), User.active.is_(True),
            User.role.in_([Role.technician.value, Role.office.value, Role.owner.value]),
        ).order_by(User.name)
    ).all()
    return [StaffOut(id=u.id, name=u.name, role=u.role) for u in rows]


@router.post("", response_model=UserOut, status_code=201)
def create_user(
    body: UserCreate, request: Request, db: Session = Depends(get_db), actor: User = Depends(require("user.manage"))
):
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already in use")
    if body.role == Role.customer:
        if body.customer_id is None or db.get(Customer, body.customer_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Customer users need a valid customer_id")
    elif body.customer_id is not None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only customer users can have a customer_id")

    user = User(
        name=body.name,
        email=email,
        password_hash=hash_password(body.password),
        role=body.role.value,
        phone=body.phone,
        customer_id=body.customer_id,
    )
    db.add(user)
    db.flush()
    audit.record(db, "user.created", actor, "user", user.id, after={"email": email, "role": user.role}, request=request)
    db.commit()
    return user


@router.patch("/{user_id}", response_model=UserOut)
def update_user(
    user_id: uuid.UUID,
    body: UserUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require("user.manage")),
):
    user = db.get(User, user_id)
    if user is None or user.deleted_at or user.role == Role.platform_admin:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")

    changes = body.model_dump(exclude_unset=True)
    losing_owner = user.role == Role.owner and (
        ("role" in changes and changes["role"] != Role.owner) or changes.get("active") is False
    )
    if losing_owner and _active_owner_count(db) <= 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "The company must keep at least one active owner")

    before = {k: getattr(user, k) for k in changes}
    for k, v in changes.items():
        setattr(user, k, v.value if isinstance(v, Role) else v)
    if changes.get("active") is False or "role" in changes:
        # Force a fresh login so the new role / disabled state applies everywhere.
        db.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=utcnow())
        )
    audit.record(db, "user.updated", actor, "user", user.id, before=before, after=changes, request=request)
    db.commit()
    return user
