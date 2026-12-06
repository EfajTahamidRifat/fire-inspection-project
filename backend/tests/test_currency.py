"""The owner picks the currency; each quote keeps the currency it was created in."""

import uuid

from app.currencies import money_formatter
from app.db import SessionLocal
from app.models import Quote, Role
from app.services.delivery import quote_link_token
from tests.test_delivery import _outbox, _ready_to_send
from tests.test_flow import API


def test_money_formatting_per_currency():
    assert money_formatter("AED")("1250.5") == "AED 1,250.50"
    assert money_formatter("USD")("1250.5") == "$1,250.50"
    assert money_formatter("GBP")("99") == "£99.00"
    assert money_formatter("JPY")("1250.5") == "¥1,251"  # no decimals
    assert money_formatter("KWD")("12.5") == "KWD 12.500"  # three decimals
    assert money_formatter("ZAR")("-40") == "-ZAR 40.00"


def test_owner_chooses_any_iso_currency(client, headers):
    h = headers[Role.owner]
    assert client.patch(f"{API}/settings", json={"currency": "AED"}, headers=h).status_code == 200
    assert client.get(f"{API}/settings", headers=h).json()["currency"] == "AED"
    assert client.patch(f"{API}/settings", json={"currency": "sar"}, headers=h).json()["currency"] == "SAR"
    assert client.patch(f"{API}/settings", json={"currency": "XYZ"}, headers=h).status_code == 422
    assert client.patch(f"{API}/settings", json={"currency": "AED"}, headers=headers[Role.office]).status_code == 403


def test_quotes_keep_their_currency_when_the_owner_changes_it(client, headers, users, fake_storage):
    owner, office = headers[Role.owner], headers[Role.office]
    client.patch(f"{API}/settings", json={"currency": "AUD"}, headers=owner)
    iid, qid = _ready_to_send(client, headers, users)
    assert client.get(f"{API}/quotes/{qid}", headers=office).json()["currency"] == "AUD"

    client.patch(f"{API}/settings", json={"currency": "AED"}, headers=owner)
    # the quote already made stays in AUD everywhere: staff view, customer link, email and PDF
    assert client.get(f"{API}/quotes/{qid}", headers=office).json()["currency"] == "AUD"
    client.post(f"{API}/inspections/{iid}/send", headers=office)
    client.post(f"{API}/quotes/{qid}/send", headers=office)
    db = SessionLocal()
    token = quote_link_token(db.get(Quote, uuid.UUID(qid)))
    db.close()
    assert client.get(f"{API}/public/quotes/{token}").json()["currency"] == "AUD"
    mail = next(m for m in _outbox(fake_storage) if m["Subject"].startswith("Quote"))
    assert "Total: $85.00" in mail.get_body(("html",)).get_content()

    # a quote made after the change uses the new currency
    tech = headers[Role.technician]
    site_id = client.get(f"{API}/inspections/{iid}", headers=office).json()["site_id"]
    iid2 = client.post(f"{API}/inspections", json={"site_id": site_id, "technician_id": str(users[Role.technician].id)}, headers=office).json()["id"]
    client.post(f"{API}/inspections/{iid2}/start", headers=tech)
    client.post(f"{API}/inspections/{iid2}/findings", json={"technician_notes": "corroded head", "location_text": "L4"}, headers=tech)
    client.post(f"{API}/inspections/{iid2}/submit", headers=tech)
    newest = [q for q in client.get(f"{API}/quotes", headers=office).json() if q["id"] != qid]
    assert len(newest) == 1 and newest[0]["currency"] == "AED"


def test_web_app_offers_the_same_currencies_as_the_server():
    import re
    from pathlib import Path

    from app.currencies import CURRENCIES

    ts = (Path(__file__).resolve().parents[2] / "web/src/currencies.ts").read_text()
    listed = set(re.findall(r'"([A-Z]{3})"', ts.split("] as const")[0]))
    assert listed == set(CURRENCIES)
    common = set(re.findall(r'"([A-Z]{3})"', ts.split("COMMON_CURRENCIES = [")[1].split("]")[0]))
    assert common <= set(CURRENCIES)
