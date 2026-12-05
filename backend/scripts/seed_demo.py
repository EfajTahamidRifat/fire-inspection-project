"""Fill an EMPTY database with realistic demo data for sales demos and testing.

  python -m scripts.manage seed-demo

Creates a demo company, four logins (password: demo-password-1), customers, sites,
equipment, a fire-protection price list, and inspections in different stages.
Refuses to run if any users already exist, so it can't touch a real client's data."""

from datetime import timedelta
from decimal import Decimal

from sqlalchemy import func, select

from app.db import SessionLocal
from app.deps import get_company
from app.models import (
    Asset,
    Customer,
    Finding,
    Inspection,
    InspectionStatus as S,
    PriceItem,
    Report,
    Role,
    Site,
    User,
    utcnow,
)
from app.security import hash_password
from app.services.quoting import build_draft_quote

PASSWORD = "demo-password-1"

PRICES = [
    ("SPR-HEAD-STD", "Replace standard sprinkler head", "sprinkler", "each", "85.00", "22.00", "0.5"),
    ("SPR-HEAD-CONC", "Replace concealed sprinkler head + cover plate", "sprinkler", "each", "145.00", "48.00", "0.75"),
    ("SPR-ESCUTCHEON", "Replace missing escutcheon plate", "sprinkler", "each", "25.00", "4.00", "0.2"),
    ("SPR-GAUGE", "Replace pressure gauge", "sprinkler", "each", "120.00", "35.00", "0.5"),
    ("EXT-CO2-5", "Replace 5kg CO2 extinguisher", "extinguisher", "each", "260.00", "140.00", "0.25"),
    ("EXT-ABE-4.5", "Replace 4.5kg ABE dry powder extinguisher", "extinguisher", "each", "140.00", "62.00", "0.25"),
    ("EXT-SIGN", "Install extinguisher location sign", "signage", "each", "35.00", "8.00", "0.2"),
    ("EXIT-LED", "Replace exit sign with LED unit", "emergency lighting", "each", "220.00", "95.00", "1"),
    ("EMLIGHT-BATT", "Replace emergency light battery", "emergency lighting", "each", "75.00", "24.00", "0.5"),
    ("ALARM-SMOKE", "Replace photoelectric smoke detector", "fire alarm", "each", "165.00", "55.00", "0.75"),
    ("ALARM-BATT", "Replace fire panel backup batteries (pair)", "fire alarm", "pair", "290.00", "110.00", "1"),
    ("DOOR-CLOSER", "Replace fire door closer", "fire door", "each", "310.00", "120.00", "1.5"),
    ("HOSE-REEL-SVC", "Service and re-tag hose reel", "hose reel", "each", "60.00", "10.00", "0.5"),
    ("LABOUR-HR", "Additional labour", "labour", "hour", "110.00", "45.00", "1"),
]


def seed() -> None:
    db = SessionLocal()
    if db.scalar(select(func.count()).select_from(User)):
        raise SystemExit("Database already has users. seed-demo only runs on an empty database.")

    company = get_company(db)
    company.company_name = "Demo Fire Protection Co."
    company.phone = "(02) 9000 1234"
    company.address = "12 Example Street, Sydney NSW 2000"
    company.licence_number = "FP-123456"
    company.currency = "AUD"
    company.tax_rate = Decimal("0.10")
    company.quote_terms = "50% deposit on acceptance, balance on completion.\nPrices include parts and labour during business hours."
    company.sender_email = "office@demofire.example.com"

    users = {
        role: User(name=name, email=email, role=role.value, password_hash=hash_password(PASSWORD))
        for role, name, email in [
            (Role.owner, "Olivia Owner", "owner@demo.com"),
            (Role.office, "Oscar Office", "office@demo.com"),
            (Role.technician, "Tom Technician", "tech@demo.com"),
            (Role.viewer, "Vera Viewer", "viewer@demo.com"),
        ]
    }
    db.add_all(users.values())

    items = {}
    for code, name, cat, unit, price, cost, hours in PRICES:
        items[code] = PriceItem(code=code, name=name, category=cat, unit=unit, unit_price=Decimal(price), unit_cost=Decimal(cost), labour_hours=Decimal(hours))
    db.add_all(items.values())

    harbour = Customer(name="Harbour Tower Pty Ltd", contact_name="Sam Lee", email="facilities@harbourtower.example.com", phone="0400 000 001")
    westfield = Customer(name="Westside Medical Centre", contact_name="Dr Priya Nair", email="admin@westsidemedical.example.com")
    riverside = Customer(name="Riverside Apartments Strata", contact_name="Building Manager", email="manager@riverside.example.com")
    db.add_all([harbour, westfield, riverside])
    db.flush()

    s1 = Site(customer_id=harbour.id, name="Harbour Tower", address="1 Quay Street, Sydney NSW", access_notes="Sign in at concierge. Plant room key in lockbox 4821.")
    s2 = Site(customer_id=westfield.id, name="Westside Medical — Main Building", address="88 Clinic Road, Parramatta NSW")
    s3 = Site(customer_id=riverside.id, name="Riverside Apartments", address="5 River Lane, Ryde NSW", access_notes="Call building manager on arrival.")
    db.add_all([s1, s2, s3])
    db.flush()
    db.add_all(
        [
            Asset(site_id=s1.id, type="sprinkler system", location="Levels 1–12", make_model="Wet pipe"),
            Asset(site_id=s1.id, type="fire alarm panel", location="Ground floor lobby", make_model="Pertronic F120A"),
            Asset(site_id=s1.id, type="extinguisher", location="Each stairwell landing"),
            Asset(site_id=s2.id, type="emergency lighting", location="All corridors"),
            Asset(site_id=s3.id, type="hose reel", location="Basement car park"),
        ]
    )

    now = utcnow()
    tech = users[Role.technician]
    # 1. scheduled for today (technician's phone)
    db.add(Inspection(site_id=s3.id, technician_id=tech.id, type="six-monthly", scheduled_for=now + timedelta(hours=2)))
    db.add(Inspection(site_id=s2.id, technician_id=tech.id, type="annual", scheduled_for=now + timedelta(days=2)))

    # 2. AI draft waiting for review
    i2 = Inspection(site_id=s1.id, technician_id=tech.id, type="annual", status=S.draft_ready.value,
                    scheduled_for=now - timedelta(days=1), started_at=now - timedelta(hours=26), submitted_at=now - timedelta(hours=22),
                    summary="The annual inspection of Harbour Tower found five deficiencies. One critical item needs prompt attention: the fire panel backup batteries failed their load test, so the alarm system may not run during a power cut. Two corroded sprinkler heads and an expired extinguisher should be replaced soon.")
    db.add(i2)
    db.flush()
    db.add_all(
        [
            Finding(inspection_id=i2.id, location_text="Ground floor lobby — fire panel", category="fire alarm panel", severity="critical", source="ai", ai_confidence=0.93, needs_review=True,
                    description="Backup batteries failed the load test (voltage dropped below 21V within 5 minutes). The panel may not operate during a mains power failure.",
                    recommended_action="Replace both backup batteries and retest the panel.", price_item_id=items["ALARM-BATT"].id, technician_notes="batteries failed load test, swollen"),
            Finding(inspection_id=i2.id, location_text="Level 3 corridor near lift", category="sprinkler head", severity="major", source="ai", ai_confidence=0.88,
                    description="Sprinkler head shows heavy corrosion on the frame and deflector, which can stop it activating correctly.",
                    recommended_action="Replace the sprinkler head.", price_item_id=items["SPR-HEAD-STD"].id, quantity=Decimal("2"), technician_notes="two corroded heads L3 near lift"),
            Finding(inspection_id=i2.id, location_text="Stairwell B, level 7", category="extinguisher", severity="major", source="ai", ai_confidence=0.9,
                    description="Dry powder extinguisher is past its service date and the pressure gauge reads in the red zone.",
                    recommended_action="Replace the extinguisher.", price_item_id=items["EXT-ABE-4.5"].id),
            Finding(inspection_id=i2.id, location_text="Level 9 east exit", category="exit sign", severity="minor", source="ai", ai_confidence=0.55, needs_review=True,
                    description="Exit sign appears dim; the battery may not hold charge.",
                    recommended_action="Test the battery and replace if it fails.", technician_notes="exit sign dim? check"),
            Finding(inspection_id=i2.id, location_text="Level 5 lobby", category="sprinkler head", severity="minor", source="ai", ai_confidence=0.81,
                    description="Escutcheon plate missing around a ceiling sprinkler head.",
                    recommended_action="Fit a new escutcheon plate.", price_item_id=items["SPR-ESCUTCHEON"].id),
        ]
    )
    db.flush()
    build_draft_quote(db, i2)

    # 3. finished and sent last week
    i3 = Inspection(site_id=s2.id, technician_id=tech.id, type="six-monthly", status=S.sent.value,
                    scheduled_for=now - timedelta(days=8), started_at=now - timedelta(days=8), submitted_at=now - timedelta(days=8),
                    approved_at=now - timedelta(days=7), sent_at=now - timedelta(days=7), approved_by=users[Role.office].id,
                    summary="Emergency lighting tested across all corridors. Two units failed their 90-minute discharge test and need new batteries.")
    db.add(i3)
    db.flush()
    f3 = Finding(inspection_id=i3.id, location_text="Ground floor corridor", category="emergency lighting", severity="major", source="ai", ai_confidence=0.91,
                 description="Two emergency lights failed the 90-minute discharge test.", recommended_action="Replace batteries and retest.",
                 price_item_id=items["EMLIGHT-BATT"].id, quantity=Decimal("2"))
    db.add(f3)
    db.flush()
    from app.schemas import FindingOut

    db.add(Report(inspection_id=i3.id, version=1, approved_by=users[Role.office].id, sent_at=now - timedelta(days=7),
                  snapshot={"summary": i3.summary, "findings": [FindingOut.model_validate(f3).model_dump(mode="json")]}))
    q3 = build_draft_quote(db, i3)
    q3.status = "sent"
    q3.approved_at = now - timedelta(days=7)
    q3.sent_at = now - timedelta(days=7)
    db.commit()
    print("Demo data created. Logins (password: demo-password-1):")
    for u in users.values():
        print(f"  {u.role:<11} {u.email}")
