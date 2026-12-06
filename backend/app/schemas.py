import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app import currencies
from app.models import Role, Severity
from app.security import MIN_PASSWORD_LENGTH


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- auth ----------
class LoginIn(BaseModel):
    email: EmailStr
    password: str
    device: str | None = Field(default=None, max_length=200)


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: "UserOut"
    permissions: list[str]


class MeOut(BaseModel):
    user: "UserOut"
    permissions: list[str]


class ForgotIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    token: str = Field(max_length=2000)
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=200)


class PasswordChangeIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=200)


# ---------- users ----------
class UserOut(ORM):
    id: uuid.UUID
    name: str
    email: str
    role: Role
    phone: str | None
    active: bool
    customer_id: uuid.UUID | None
    last_login: datetime | None


class UserCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=200)
    role: Role
    phone: str | None = Field(default=None, max_length=40)
    customer_id: uuid.UUID | None = None

    @field_validator("role")
    @classmethod
    def no_platform_admin(cls, v: Role) -> Role:
        if v == Role.platform_admin:
            raise ValueError("Support accounts are created from the server, not the app")
        return v


class UserUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    role: Role | None = None
    phone: str | None = Field(default=None, max_length=40)
    active: bool | None = None

    @field_validator("role")
    @classmethod
    def no_platform_admin(cls, v: Role | None) -> Role | None:
        if v == Role.platform_admin:
            raise ValueError("Support accounts are created from the server, not the app")
        return v


# ---------- settings ----------
class SettingsOut(ORM):
    company_name: str
    logo_key: str | None
    primary_color: str
    secondary_color: str
    address: str | None
    phone: str | None
    licence_number: str | None
    sender_email: str | None
    report_template: str
    quote_template: str
    quote_terms: str | None
    quote_valid_days: int
    tax_rate: Decimal
    currency: str
    technicians_see_prices: bool
    office_sees_margins: bool
    platform_admin_allowed: bool
    ai_tone: str


class SettingsUpdate(BaseModel):
    company_name: str | None = Field(default=None, max_length=200)
    primary_color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    secondary_color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    address: str | None = None
    phone: str | None = Field(default=None, max_length=40)
    licence_number: str | None = Field(default=None, max_length=80)
    sender_email: EmailStr | None = None
    report_template: str | None = Field(default=None, max_length=80)
    quote_template: str | None = Field(default=None, max_length=80)
    quote_terms: str | None = None
    quote_valid_days: int | None = Field(default=None, ge=1, le=365)
    tax_rate: Decimal | None = Field(default=None, ge=0, le=1)
    currency: str | None = Field(default=None, min_length=3, max_length=3)

    @field_validator("currency")
    @classmethod
    def _known_currency(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.upper()
        if not currencies.is_valid(v):
            raise ValueError("Unknown currency code")
        return v

    technicians_see_prices: bool | None = None
    office_sees_margins: bool | None = None
    platform_admin_allowed: bool | None = None
    ai_tone: str | None = Field(default=None, max_length=200)


# ---------- customers / sites / assets ----------
class CustomerIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    contact_name: str | None = Field(default=None, max_length=120)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=40)
    billing_address: str | None = None


class CustomerOut(ORM):
    id: uuid.UUID
    name: str
    contact_name: str | None
    email: str | None
    phone: str | None
    billing_address: str | None


class SiteIn(BaseModel):
    customer_id: uuid.UUID
    name: str = Field(min_length=1, max_length=200)
    address: str = Field(min_length=1)
    access_notes: str | None = None
    lat: float | None = None
    lng: float | None = None


class SiteUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    address: str | None = Field(default=None, min_length=1)
    access_notes: str | None = None
    lat: float | None = None
    lng: float | None = None


class SiteOut(ORM):
    id: uuid.UUID
    customer_id: uuid.UUID
    name: str
    address: str
    access_notes: str | None
    lat: float | None
    lng: float | None


class AssetIn(BaseModel):
    type: str = Field(min_length=1, max_length=60)
    location: str | None = Field(default=None, max_length=200)
    make_model: str | None = Field(default=None, max_length=200)
    serial: str | None = Field(default=None, max_length=120)
    install_date: date | None = None
    last_inspected: date | None = None


class AssetOut(ORM):
    id: uuid.UUID
    site_id: uuid.UUID
    type: str
    location: str | None
    make_model: str | None
    serial: str | None
    install_date: date | None
    last_inspected: date | None


# ---------- price list ----------
class PriceItemIn(BaseModel):
    code: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=200)
    category: str | None = Field(default=None, max_length=80)
    unit: str = Field(default="each", max_length=30)
    unit_price: Decimal = Field(ge=0)
    unit_cost: Decimal | None = Field(default=None, ge=0)
    labour_hours: Decimal | None = Field(default=None, ge=0)
    active: bool = True


class PriceItemOut(ORM):
    id: uuid.UUID
    code: str
    name: str
    category: str | None
    unit: str
    unit_price: Decimal
    labour_hours: Decimal | None
    active: bool


class PriceItemWithCost(PriceItemOut):
    unit_cost: Decimal | None


class ImportResult(BaseModel):
    created: int
    updated: int
    errors: list[str]


# ---------- inspections & findings ----------
class InspectionIn(BaseModel):
    id: uuid.UUID | None = None  # may be generated on the phone
    site_id: uuid.UUID
    technician_id: uuid.UUID | None = None
    type: str = Field(default="routine", max_length=60)
    scheduled_for: datetime | None = None


class InspectionUpdate(BaseModel):
    technician_id: uuid.UUID | None = None
    type: str | None = Field(default=None, max_length=60)
    scheduled_for: datetime | None = None
    summary: str | None = None
    technician_notes: str | None = None


class FindingIn(BaseModel):
    id: uuid.UUID | None = None
    asset_id: uuid.UUID | None = None
    location_text: str | None = Field(default=None, max_length=200)
    category: str | None = Field(default=None, max_length=80)
    description: str | None = None
    severity: Severity | None = None
    recommended_action: str | None = None
    price_item_id: uuid.UUID | None = None
    quantity: Decimal = Field(default=Decimal("1"), gt=0)
    technician_notes: str | None = None


class FindingUpdate(BaseModel):
    asset_id: uuid.UUID | None = None
    location_text: str | None = Field(default=None, max_length=200)
    category: str | None = Field(default=None, max_length=80)
    description: str | None = None
    severity: Severity | None = None
    recommended_action: str | None = None
    price_item_id: uuid.UUID | None = None
    quantity: Decimal | None = Field(default=None, gt=0)
    technician_notes: str | None = None
    needs_review: bool | None = None


class FindingOut(ORM):
    id: uuid.UUID
    inspection_id: uuid.UUID
    asset_id: uuid.UUID | None
    location_text: str | None
    category: str | None
    description: str | None
    severity: str | None
    recommended_action: str | None
    price_item_id: uuid.UUID | None
    quantity: Decimal
    technician_notes: str | None
    source: str
    ai_confidence: float | None
    needs_review: bool


class InspectionOut(ORM):
    id: uuid.UUID
    site_id: uuid.UUID
    technician_id: uuid.UUID | None
    type: str
    status: str
    scheduled_for: datetime | None
    started_at: datetime | None
    submitted_at: datetime | None
    approved_at: datetime | None
    sent_at: datetime | None
    summary: str | None
    technician_notes: str | None
    error: str | None


class InspectionDetail(InspectionOut):
    findings: list[FindingOut]


# ---------- media ----------
class UploadUrlIn(BaseModel):
    id: uuid.UUID | None = None
    inspection_id: uuid.UUID
    finding_id: uuid.UUID | None = None
    kind: str = Field(pattern="^(photo|audio)$")
    content_type: str = Field(max_length=100)
    size_bytes: int = Field(gt=0)
    checksum_sha256: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    taken_at: datetime | None = None


class UploadUrlOut(BaseModel):
    media_id: uuid.UUID
    upload_url: str
    method: str = "PUT"
    headers: dict[str, str]
    expires_in: int


class MediaOut(ORM):
    id: uuid.UUID
    inspection_id: uuid.UUID
    finding_id: uuid.UUID | None
    kind: str
    content_type: str
    uploaded: bool
    transcript: str | None
    taken_at: datetime | None


# ---------- quotes ----------
class QuoteLineOut(ORM):
    id: uuid.UUID
    finding_id: uuid.UUID | None
    price_item_id: uuid.UUID | None
    position: int
    description: str
    quantity: Decimal
    unit_price: Decimal
    line_total: Decimal


class QuoteLineIn(BaseModel):
    finding_id: uuid.UUID | None = None
    price_item_id: uuid.UUID | None = None
    description: str | None = None
    quantity: Decimal = Field(gt=0)
    unit_price: Decimal | None = Field(default=None, ge=0)  # only for custom lines


class QuoteOut(ORM):
    id: uuid.UUID
    inspection_id: uuid.UUID
    customer_id: uuid.UUID
    number: str
    version: int
    status: str
    subtotal: Decimal
    tax: Decimal
    total: Decimal
    currency: str
    valid_until: date | None
    approved_at: datetime | None
    sent_at: datetime | None
    decided_at: datetime | None
    lines: list[QuoteLineOut]


class QuoteWithMargin(QuoteOut):
    cost_total: Decimal | None


class QuoteDecisionIn(BaseModel):
    accept: bool


# ---------- sync ----------
class SyncChange(BaseModel):
    change_id: uuid.UUID
    entity: str = Field(pattern="^(finding|inspection_notes)$")
    op: str = Field(pattern="^(upsert|delete)$")
    inspection_id: uuid.UUID
    data: dict = Field(default_factory=dict)


class SyncPushIn(BaseModel):
    changes: list[SyncChange] = Field(max_length=500)


class SyncPushOut(BaseModel):
    applied: int
    duplicates: int
    rejected: list[dict]


TokenOut.model_rebuild()
MeOut.model_rebuild()
