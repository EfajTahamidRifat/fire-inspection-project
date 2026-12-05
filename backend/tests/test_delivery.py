"""PDFs, emails, the customer's email link, follow-ups and expiry."""

import email
import email.policy
from datetime import timedelta

from app.db import SessionLocal
from app.models import FollowUp, Quote, Role, utcnow
from app.services.delivery import process_due_follow_ups, quote_link_token
from tests.test_flow import API, setup_job


def _ready_to_send(client, headers, users):
    cust, site, insp = setup_job(client, headers, users)
    h_tech, h_office = headers[Role.technician], headers[Role.office]
    iid = insp["id"]
    client.post(f"{API}/inspections/{iid}/start", headers=h_tech)
    client.post(f"{API}/inspections/{iid}/findings", json={"technician_notes": "corroded head", "location_text": "L3"}, headers=h_tech)
    client.post(f"{API}/inspections/{iid}/submit", headers=h_tech)
    client.post(f"{API}/inspections/{iid}/review", headers=h_office)
    client.post(f"{API}/inspections/{iid}/approve", headers=h_office)
    qid = client.get(f"{API}/quotes", headers=h_office).json()[0]["id"]
    client.post(f"{API}/quotes/{qid}/approve", headers=h_office)
    return iid, qid


def _outbox(files):
    return [email.message_from_bytes(v, policy=email.policy.default) for k, v in files.items() if k.startswith("outbox/")]


def test_report_and_quote_pdfs_render(client, headers, users, fake_storage):
    iid, qid = _ready_to_send(client, headers, users)
    h = headers[Role.office]
    url = client.get(f"{API}/inspections/{iid}/report-pdf", headers=h).json()["url"]
    key = url.split("files.test/")[1].split("?")[0]
    assert fake_storage[key][:5] == b"%PDF-"
    url = client.get(f"{API}/quotes/{qid}/pdf", headers=h).json()["url"]
    assert fake_storage[url.split("files.test/")[1].split("?")[0]][:5] == b"%PDF-"
    # technicians can't download reports
    assert client.get(f"{API}/inspections/{iid}/report-pdf", headers=headers[Role.technician]).status_code == 403


def test_sending_emails_report_and_quote(client, headers, users, fake_storage):
    iid, qid = _ready_to_send(client, headers, users)
    h = headers[Role.office]
    client.post(f"{API}/inspections/{iid}/send", headers=h)
    client.post(f"{API}/quotes/{qid}/send", headers=h)
    mails = [m for m in _outbox(fake_storage) if not m["Subject"].startswith("New job")]
    subjects = sorted(m["Subject"] for m in mails)
    assert len(subjects) == 2
    assert subjects[0].startswith("Fire safety inspection report") and subjects[1].startswith("Quote Q-")
    for m in mails:
        assert m["To"] == "fm@harbour.example.com"
        assert any(p.get_content_type() == "application/pdf" for p in m.iter_attachments())
    quote_mail = next(m for m in mails if m["Subject"].startswith("Quote"))
    assert "/q/" in quote_mail.get_body(("plain",)).get_content()


def test_customer_without_email_blocks_send(client, headers, users):
    iid, qid = _ready_to_send(client, headers, users)
    cust_id = client.get(f"{API}/customers", headers=headers[Role.owner]).json()[0]["id"]
    client.patch(f"{API}/customers/{cust_id}", json={"name": "Harbour Tower Pty Ltd", "email": None}, headers=headers[Role.owner])
    assert client.post(f"{API}/quotes/{qid}/send", headers=headers[Role.office]).status_code == 409


def test_public_link_view_and_accept(client, headers, users, fake_storage):
    iid, qid = _ready_to_send(client, headers, users)
    h = headers[Role.office]
    db = SessionLocal()
    token = quote_link_token(db.get(Quote, __import__("uuid").UUID(qid)))
    db.close()
    # not visible before it is sent
    assert client.get(f"{API}/public/quotes/{token}").status_code == 404
    client.post(f"{API}/inspections/{iid}/send", headers=h)
    client.post(f"{API}/quotes/{qid}/send", headers=h)

    page = client.get(f"{API}/public/quotes/{token}").json()
    assert page["status"] == "viewed" and page["total"] == "85.00" and page["company_name"]
    assert client.get(f"{API}/public/quotes/{token}/pdf").status_code == 200
    r = client.post(f"{API}/public/quotes/{token}/decision", json={"accept": True, "name": "Sam Lee"})
    assert r.json() == {"status": "accepted"}
    # can't decide twice
    assert client.post(f"{API}/public/quotes/{token}/decision", json={"accept": False, "name": "Sam Lee"}).status_code == 409
    audit = client.get(f"{API}/audit?action=quote.accepted", headers=headers[Role.owner]).json()
    assert audit[0]["after"]["name"] == "Sam Lee"
    # tampered or junk tokens are rejected
    assert client.get(f"{API}/public/quotes/{token[:-3]}abc").status_code == 404


def test_follow_ups_and_expiry(client, headers, users, fake_storage):
    iid, qid = _ready_to_send(client, headers, users)
    h = headers[Role.office]
    client.post(f"{API}/inspections/{iid}/send", headers=h)
    client.post(f"{API}/quotes/{qid}/send", headers=h)
    before = len(_outbox(fake_storage))

    db = SessionLocal()
    for fu in db.query(FollowUp).all():
        fu.due_at = utcnow() - timedelta(minutes=1)
    db.commit()
    assert process_due_follow_ups() == 2
    assert len(_outbox(fake_storage)) == before + 2
    assert process_due_follow_ups() == 0  # not sent twice

    q = db.get(Quote, __import__("uuid").UUID(qid))
    q.valid_until = (utcnow() - timedelta(days=1)).date()
    db.commit()
    process_due_follow_ups()
    db.refresh(q)
    assert q.status == "expired"
    db.close()


def test_public_branding(client, headers):
    client.patch(f"{API}/settings", json={"company_name": "Acme Fire", "primary_color": "#0055AA"}, headers=headers[Role.owner])
    b = client.get(f"{API}/public/branding").json()
    assert b["company_name"] == "Acme Fire" and b["primary_color"] == "#0055AA"
