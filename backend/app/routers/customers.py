import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit
from app.db import get_db
from app.deps import require, user_can
from app.models import Asset, Customer, Inspection, Site, User
from app.schemas import AssetIn, AssetOut, CustomerIn, CustomerOut, SiteIn, SiteOut

router = APIRouter(tags=["customers & sites"])


def _assigned_site_ids(db: Session, user: User):
    return select(Inspection.site_id).where(Inspection.technician_id == user.id, Inspection.deleted_at.is_(None))


def _visible_site(db: Session, user: User, site_id: uuid.UUID) -> Site:
    site = db.get(Site, site_id)
    if site is None or site.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Site not found")
    if not user_can(user, "inspection.view_all", db):
        assigned = set(db.scalars(_assigned_site_ids(db, user)).all())
        if site.id not in assigned:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Site not found")
    return site


# ---------- customers ----------
@router.get("/customers", response_model=list[CustomerOut])
def list_customers(db: Session = Depends(get_db), user: User = Depends(require("customer.view"))):
    q = select(Customer).where(Customer.deleted_at.is_(None)).order_by(Customer.name)
    if not user_can(user, "inspection.view_all", db):  # technicians: only customers of their assigned sites
        q = q.where(Customer.id.in_(select(Site.customer_id).where(Site.id.in_(_assigned_site_ids(db, user)))))
    return db.scalars(q).all()


@router.post("/customers", response_model=CustomerOut, status_code=201)
def create_customer(
    body: CustomerIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require("customer.manage"))
):
    c = Customer(**body.model_dump())
    db.add(c)
    db.flush()
    audit.record(db, "customer.created", actor, "customer", c.id, after={"name": c.name}, request=request)
    db.commit()
    return c


@router.patch("/customers/{customer_id}", response_model=CustomerOut)
def update_customer(
    customer_id: uuid.UUID,
    body: CustomerIn,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require("customer.manage")),
):
    c = db.get(Customer, customer_id)
    if c is None or c.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Customer not found")
    changes = body.model_dump(exclude_unset=True)
    for k, v in changes.items():
        setattr(c, k, v)
    audit.record(db, "customer.updated", actor, "customer", c.id, after=changes, request=request)
    db.commit()
    return c


# ---------- sites ----------
@router.get("/sites", response_model=list[SiteOut])
def list_sites(
    customer_id: uuid.UUID | None = None, db: Session = Depends(get_db), user: User = Depends(require("customer.view"))
):
    q = select(Site).where(Site.deleted_at.is_(None)).order_by(Site.name)
    if customer_id:
        q = q.where(Site.customer_id == customer_id)
    if not user_can(user, "inspection.view_all", db):
        q = q.where(Site.id.in_(_assigned_site_ids(db, user)))
    return db.scalars(q).all()


@router.post("/sites", response_model=SiteOut, status_code=201)
def create_site(
    body: SiteIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require("customer.manage"))
):
    if db.get(Customer, body.customer_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Customer not found")
    site = Site(**body.model_dump())
    db.add(site)
    db.flush()
    audit.record(db, "site.created", actor, "site", site.id, after={"name": site.name}, request=request)
    db.commit()
    return site


# ---------- assets ----------
@router.get("/sites/{site_id}/assets", response_model=list[AssetOut])
def list_assets(site_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("customer.view"))):
    _visible_site(db, user, site_id)
    return db.scalars(select(Asset).where(Asset.site_id == site_id, Asset.deleted_at.is_(None))).all()


@router.post("/sites/{site_id}/assets", response_model=AssetOut, status_code=201)
def create_asset(
    site_id: uuid.UUID,
    body: AssetIn,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require("customer.manage")),
):
    _visible_site(db, actor, site_id)
    asset = Asset(site_id=site_id, **body.model_dump())
    db.add(asset)
    db.flush()
    audit.record(db, "asset.created", actor, "asset", asset.id, after={"type": asset.type}, request=request)
    db.commit()
    return asset
