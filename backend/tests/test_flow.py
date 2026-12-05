"""The full job, end to end: schedule -> technician captures -> AI drafts -> office reviews,
approves, sends -> customer accepts. Plus the safety rules along the way."""

import hashlib
import uuid

from app.ai import pipeline
from app.ai.provider import AIProvider, AIResponse
from app.db import SessionLocal
from app.models import Finding, Role
from tests.conftest import login, make_user

API = "/api/v1"
CSV = b"code,name,category,unit,unit_price,unit_cost\nSPR-HEAD,Replace sprinkler head,sprinkler,each,85.00,20.00\nEXT-6KG,Replace 6kg extinguisher,extinguisher,each,140,60\n"


def setup_job(client, headers, users):
    h_owner = headers[Role.owner]
    r = client.post(f"{API}/price-items/import", files={"file": ("prices.csv", CSV, "text/csv")}, headers=h_owner)
    assert r.json() == {"created": 2, "updated": 0, "errors": []}
    cust = client.post(f"{API}/customers", json={"name": "Harbour Tower Pty Ltd", "email": "fm@harbour.example.com"}, headers=h_owner).json()
    site = client.post(f"{API}/sites", json={"customer_id": cust["id"], "name": "Harbour Tower", "address": "1 Quay St"}, headers=h_owner).json()
    insp = client.post(
        f"{API}/inspections",
        json={"site_id": site["id"], "technician_id": str(users[Role.technician].id)},
        headers=headers[Role.office],
    ).json()
    return cust, site, insp


def test_full_flow(client, headers, users, fake_storage):
    cust, site, insp = setup_job(client, headers, users)
    h_tech, h_office = headers[Role.technician], headers[Role.office]
    iid = insp["id"]

    # technician on site
    assert client.post(f"{API}/inspections/{iid}/start", headers=h_tech).json()["status"] == "in_progress"
    fid = str(uuid.uuid4())
    r = client.post(
        f"{API}/inspections/{iid}/findings",
        json={"id": fid, "location_text": "Level 3 corridor", "technician_notes": "corroded sprinkler head near lift"},
        headers=h_tech,
    )
    assert r.status_code == 201

    photo = b"\xff\xd8fake-jpeg"
    up = client.post(
        f"{API}/media/upload-url",
        json={"inspection_id": iid, "finding_id": fid, "kind": "photo", "content_type": "image/jpeg",
              "size_bytes": len(photo), "checksum_sha256": hashlib.sha256(photo).hexdigest()},
        headers=h_tech,
    ).json()
    # submit is blocked until the upload finishes
    assert client.post(f"{API}/inspections/{iid}/submit", headers=h_tech).status_code == 409
    key = up["upload_url"].split("files.test/")[1].split("?")[0]
    fake_storage[key] = photo
    assert client.post(f"{API}/media/{up['media_id']}/complete", headers=h_tech).json()["uploaded"] is True

    # submit -> AI pipeline runs (inline in tests, fake model)
    r = client.post(f"{API}/inspections/{iid}/submit", headers=h_tech)
    assert r.status_code == 200
    detail = client.get(f"{API}/inspections/{iid}", headers=h_office).json()
    assert detail["status"] == "draft_ready", detail.get("error")
    f = detail["findings"][0]
    assert f["source"] == "ai" and f["severity"] == "major" and f["price_item_id"]
    assert detail["summary"]

    # technician can no longer edit after submitting
    assert client.patch(f"{API}/inspections/{iid}/findings/{fid}", json={"description": "x"}, headers=h_tech).status_code == 403

    # the draft quote was priced from the price list, not by AI
    quotes = client.get(f"{API}/quotes", headers=h_office).json()
    assert len(quotes) == 1 and quotes[0]["total"] == "85.00"
    qid = quotes[0]["id"]

    # office reviews and approves
    assert client.post(f"{API}/inspections/{iid}/review", headers=h_office).status_code == 200
    # quote can't be sent before the report is approved
    assert client.post(f"{API}/quotes/{qid}/approve", headers=h_office).status_code == 200
    assert client.post(f"{API}/quotes/{qid}/send", headers=h_office).status_code == 409
    assert client.post(f"{API}/inspections/{iid}/approve", headers=h_office).json()["status"] == "approved"
    assert client.post(f"{API}/inspections/{iid}/send", headers=h_office).json()["status"] == "sent"
    assert client.post(f"{API}/quotes/{qid}/send", headers=h_office).json()["status"] == "sent"

    # customer portal: sees it, it becomes "viewed", accepts it
    customer = make_user(Role.customer, customer_id=cust["id"])
    h_cust = login(client, customer)
    assert len(client.get(f"{API}/quotes", headers=h_cust).json()) == 1
    assert client.get(f"{API}/quotes/{qid}", headers=h_cust).json()["status"] == "viewed"
    assert client.post(f"{API}/quotes/{qid}/decision", json={"accept": True}, headers=h_cust).json()["status"] == "accepted"
    # customer can't see costs
    assert client.get(f"{API}/quotes/{qid}", headers=h_cust).json()["cost_total"] is None

    # owner sees margin on the dashboard
    dash = client.get(f"{API}/dashboard/summary", headers=headers[Role.owner]).json()
    assert dash["quotes"]["accepted_this_month"] == "85.00"
    assert dash["quotes"]["gross_margin_this_month"] == "65.00"

    # every step left an audit trail
    actions = {a["action"] for a in client.get(f"{API}/audit?limit=500", headers=headers[Role.owner]).json()}
    for a in ("inspection.submitted", "inspection.approved", "quote.sent", "quote.accepted"):
        assert a in actions


def test_technician_only_sees_own_jobs(client, headers, users):
    _, site, insp = setup_job(client, headers, users)
    other = make_user(Role.technician)
    h_other = login(client, other)
    assert client.get(f"{API}/inspections/{insp['id']}", headers=h_other).status_code == 404
    assert client.get(f"{API}/inspections", headers=h_other).json() == []
    assert client.get(f"{API}/sites", headers=h_other).json() == []
    assert len(client.get(f"{API}/inspections", headers=headers[Role.technician]).json()) == 1


def test_technician_cannot_approve_or_send(client, headers, users):
    _, _, insp = setup_job(client, headers, users)
    h = headers[Role.technician]
    assert client.post(f"{API}/inspections/{insp['id']}/approve", headers=h).status_code == 403
    assert client.post(f"{API}/inspections/{insp['id']}/send", headers=h).status_code == 403


def test_customer_cannot_see_other_customers(client, headers, users):
    cust, _, _ = setup_job(client, headers, users)
    other_cust = client.post(f"{API}/customers", json={"name": "Other Co"}, headers=headers[Role.owner]).json()
    h = login(client, make_user(Role.customer, customer_id=other_cust["id"]))
    assert client.get(f"{API}/quotes", headers=h).json() == []
    assert client.get(f"{API}/inspections", headers=h).status_code == 403


def test_cannot_skip_workflow_steps(client, headers, users):
    _, _, insp = setup_job(client, headers, users)
    # can't submit a job that was never started
    assert client.post(f"{API}/inspections/{insp['id']}/submit", headers=headers[Role.technician]).status_code == 409


class BogusCodeAI(AIProvider):
    """An AI that tries to invent a price code."""

    name, model = "bogus", "bogus-1"

    def complete_json(self, prompt, images=None):
        if "PRICE LIST" in prompt:
            return AIResponse({"matches": [{"finding_ref": "1", "code": "MADE-UP-999", "quantity": 1, "confidence": 0.99}]}, self.model, 0, 0, 1)
        if "Return ONLY JSON in this shape" in prompt:
            return AIResponse({"findings": [{"category": "x", "description": "d", "severity": "minor", "recommended_action": "a", "confidence": 0.95}]}, self.model, 0, 0, 1)
        return AIResponse({"summary": "ok"}, self.model, 0, 0, 1)


def test_ai_cannot_invent_price_codes(client, headers, users, monkeypatch):
    _, _, insp = setup_job(client, headers, users)
    h = headers[Role.technician]
    iid = insp["id"]
    client.post(f"{API}/inspections/{iid}/start", headers=h)
    client.post(f"{API}/inspections/{iid}/findings", json={"technician_notes": "dented extinguisher"}, headers=h)
    monkeypatch.setattr(pipeline, "get_provider", lambda: BogusCodeAI())
    client.post(f"{API}/inspections/{iid}/submit", headers=h)

    db = SessionLocal()
    f = db.query(Finding).filter(Finding.inspection_id == uuid.UUID(iid)).one()
    assert f.price_item_id is None and f.needs_review is True
    db.close()
    # and approval is blocked until a human prices/reviews it
    h_office = headers[Role.office]
    client.post(f"{API}/inspections/{iid}/review", headers=h_office)
    assert client.post(f"{API}/inspections/{iid}/approve", headers=h_office).status_code == 409


class BrokenAI(AIProvider):
    name, model = "broken", "broken-1"

    def complete_json(self, prompt, images=None):
        raise TimeoutError("provider down")


def test_ai_failure_never_loses_work(client, headers, users, monkeypatch):
    _, _, insp = setup_job(client, headers, users)
    h = headers[Role.technician]
    iid = insp["id"]
    client.post(f"{API}/inspections/{iid}/start", headers=h)
    client.post(f"{API}/inspections/{iid}/findings", json={"technician_notes": "missing signage"}, headers=h)
    monkeypatch.setattr(pipeline, "get_provider", lambda: BrokenAI())
    client.post(f"{API}/inspections/{iid}/submit", headers=h)
    detail = client.get(f"{API}/inspections/{iid}", headers=headers[Role.office]).json()
    # AI calls failed -> findings flagged for a human, the technician's notes are kept
    assert detail["status"] == "draft_ready"
    assert detail["findings"][0]["needs_review"] is True
    assert detail["findings"][0]["technician_notes"] == "missing signage"


def test_sync_push_is_idempotent(client, headers, users):
    _, _, insp = setup_job(client, headers, users)
    h = headers[Role.technician]
    iid = insp["id"]
    client.post(f"{API}/inspections/{iid}/start", headers=h)
    fid, change = str(uuid.uuid4()), str(uuid.uuid4())
    batch = {"changes": [{"change_id": change, "entity": "finding", "op": "upsert", "inspection_id": iid,
                          "data": {"id": fid, "technician_notes": "offline note", "location_text": "Basement"}}]}
    first = client.post(f"{API}/sync/push", json=batch, headers=h).json()
    again = client.post(f"{API}/sync/push", json=batch, headers=h).json()
    assert first["applied"] == 1 and again["duplicates"] == 1
    pulled = client.get(f"{API}/sync/pull", headers=h).json()
    assert [f["id"] for f in pulled["findings"]] == [fid]
    assert all("unit_price" not in p for p in pulled["price_items"])


def test_editing_sent_quote_makes_new_version(client, headers, users):
    cust, site, insp = setup_job(client, headers, users)
    h_tech, h_office = headers[Role.technician], headers[Role.office]
    iid = insp["id"]
    client.post(f"{API}/inspections/{iid}/start", headers=h_tech)
    client.post(f"{API}/inspections/{iid}/findings", json={"technician_notes": "head"}, headers=h_tech)
    client.post(f"{API}/inspections/{iid}/submit", headers=h_tech)
    qid = client.get(f"{API}/quotes", headers=h_office).json()[0]["id"]
    client.post(f"{API}/inspections/{iid}/review", headers=h_office)
    client.post(f"{API}/inspections/{iid}/approve", headers=h_office)
    client.post(f"{API}/quotes/{qid}/approve", headers=h_office)
    client.post(f"{API}/quotes/{qid}/send", headers=h_office)
    # sent quotes are locked
    assert client.post(f"{API}/quotes/{qid}/lines", json={"description": "Call-out", "quantity": "1", "unit_price": "50"}, headers=h_office).status_code == 409
    v2 = client.post(f"{API}/quotes/{qid}/new-version", headers=h_office).json()
    assert v2["version"] == 2 and v2["status"] == "draft" and v2["number"]
    r = client.post(f"{API}/quotes/{v2['id']}/lines", json={"description": "Call-out", "quantity": "1", "unit_price": "50"}, headers=h_office)
    assert r.json()["subtotal"] == "135.00"
    # the original sent version is unchanged
    assert client.get(f"{API}/quotes/{qid}", headers=h_office).json()["subtotal"] == "85.00"
