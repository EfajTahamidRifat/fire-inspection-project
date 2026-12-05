"""Password reset, rescheduling/reassigning/cancelling, job emails, editing/deleting records,
search and paging."""

import email
import email.policy
from datetime import datetime, timedelta, timezone

from app.models import Role
from tests.conftest import PASSWORD, login, make_user
from tests.test_flow import API, setup_job


def _mails(files, prefix=""):
    out = [email.message_from_bytes(v, policy=email.policy.default) for k, v in files.items() if k.startswith("outbox/")]
    return [m for m in out if m["Subject"].startswith(prefix)]


# ---------- passwords ----------
def test_change_password(client):
    u = make_user(Role.office)
    h = login(client, u)
    assert client.post(f"{API}/auth/password", json={"current_password": "wrong-wrong-wrong", "new_password": "brand-new-pass-1"}, headers=h).status_code == 400
    assert client.post(f"{API}/auth/password", json={"current_password": PASSWORD, "new_password": "brand-new-pass-1"}, headers=h).status_code == 204
    assert client.post(f"{API}/auth/login", json={"email": u.email, "password": PASSWORD}).status_code == 401
    assert client.post(f"{API}/auth/login", json={"email": u.email, "password": "brand-new-pass-1"}).status_code == 200


def test_forgot_and_reset_password(client, fake_storage):
    u = make_user(Role.technician)
    # unknown email: same answer, no email sent
    assert client.post(f"{API}/auth/forgot", json={"email": "ghost@example.com"}).status_code == 204
    assert client.post(f"{API}/auth/forgot", json={"email": u.email}).status_code == 204
    assert client.post(f"{API}/auth/forgot", json={"email": u.email}).status_code == 204  # throttled: no 2nd email
    mails = _mails(fake_storage, "Reset your password")
    assert len(mails) == 1 and mails[0]["To"] == u.email
    token = mails[0].get_body(("plain",)).get_content().split("/reset/")[1].split()[0]

    assert client.post(f"{API}/auth/reset", json={"token": token, "new_password": "short"}).status_code == 422
    assert client.post(f"{API}/auth/reset", json={"token": token, "new_password": "reset-password-1"}).status_code == 204
    assert client.post(f"{API}/auth/login", json={"email": u.email, "password": "reset-password-1"}).status_code == 200
    # the link works only once
    assert client.post(f"{API}/auth/reset", json={"token": token, "new_password": "another-pass-22"}).status_code == 400
    assert client.post(f"{API}/auth/reset", json={"token": "junk", "new_password": "another-pass-22"}).status_code == 400


def test_reset_unlocks_a_locked_account(client, fake_storage):
    u = make_user(Role.viewer)
    for _ in range(5):
        client.post(f"{API}/auth/login", json={"email": u.email, "password": "nope-nope-nope"})
    assert client.post(f"{API}/auth/login", json={"email": u.email, "password": PASSWORD}).status_code == 429
    client.post(f"{API}/auth/forgot", json={"email": u.email})
    token = _mails(fake_storage, "Reset")[0].get_body(("plain",)).get_content().split("/reset/")[1].split()[0]
    client.post(f"{API}/auth/reset", json={"token": token, "new_password": "unlocked-pass-1"})
    assert client.post(f"{API}/auth/login", json={"email": u.email, "password": "unlocked-pass-1"}).status_code == 200


# ---------- scheduling ----------
def test_assigning_a_job_emails_the_technician(client, headers, users, fake_storage):
    setup_job(client, headers, users)
    mails = _mails(fake_storage, "New job")
    assert len(mails) == 1 and mails[0]["To"] == users[Role.technician].email
    assert "/jobs/" in mails[0].get_body(("plain",)).get_content()


def test_reschedule_reassign_and_cancel(client, headers, users, fake_storage):
    _, _, insp = setup_job(client, headers, users)
    iid, h = insp["id"], headers[Role.office]
    other = make_user(Role.technician)

    when = (datetime.now(timezone.utc) + timedelta(days=3)).replace(microsecond=0).isoformat()
    assert client.patch(f"{API}/inspections/{iid}", json={"scheduled_for": when}, headers=h).status_code == 200
    assert len(_mails(fake_storage, "Job moved")) == 1

    assert client.patch(f"{API}/inspections/{iid}", json={"technician_id": str(other.id)}, headers=h).json()["technician_id"] == str(other.id)
    assert any(m["To"] == other.email for m in _mails(fake_storage, "New job"))
    # the old technician no longer sees it, the new one does
    assert client.get(f"{API}/inspections/{iid}", headers=headers[Role.technician]).status_code == 404
    assert client.get(f"{API}/inspections/{iid}", headers=login(client, other)).status_code == 200
    # technicians can't reschedule
    assert client.patch(f"{API}/inspections/{iid}", json={"scheduled_for": when}, headers=login(client, other)).status_code == 403

    assert client.post(f"{API}/inspections/{iid}/cancel", headers=h).json()["status"] == "cancelled"
    assert len(_mails(fake_storage, "Job cancelled")) == 1
    assert client.patch(f"{API}/inspections/{iid}", json={"scheduled_for": when}, headers=h).status_code == 409
    assert client.post(f"{API}/inspections/{iid}/cancel", headers=headers[Role.technician]).status_code == 403


def test_submitted_jobs_cannot_be_rescheduled(client, headers, users):
    _, _, insp = setup_job(client, headers, users)
    iid = insp["id"]
    client.post(f"{API}/inspections/{iid}/start", headers=headers[Role.technician])
    client.post(f"{API}/inspections/{iid}/findings", json={"technician_notes": "x"}, headers=headers[Role.technician])
    client.post(f"{API}/inspections/{iid}/submit", headers=headers[Role.technician])
    r = client.patch(f"{API}/inspections/{iid}", json={"technician_id": str(users[Role.owner].id)}, headers=headers[Role.office])
    assert r.status_code == 409
    assert client.post(f"{API}/inspections/{iid}/cancel", headers=headers[Role.office]).status_code == 409


# ---------- records ----------
def test_edit_and_delete_site_and_asset(client, headers, users):
    cust, site, insp = setup_job(client, headers, users)
    h = headers[Role.office]
    r = client.patch(f"{API}/sites/{site['id']}", json={"name": "Harbour Tower East", "access_notes": "Code 1234"}, headers=h)
    assert r.json()["name"] == "Harbour Tower East"
    a = client.post(f"{API}/sites/{site['id']}/assets", json={"type": "extinguisher", "location": "L1"}, headers=h).json()
    assert client.patch(f"{API}/sites/{site['id']}/assets/{a['id']}", json={"type": "extinguisher", "location": "L2"}, headers=h).json()["location"] == "L2"
    assert client.delete(f"{API}/sites/{site['id']}/assets/{a['id']}", headers=h).status_code == 204
    assert client.get(f"{API}/sites/{site['id']}/assets", headers=h).json() == []
    # can't delete a site or customer with an open job
    assert client.delete(f"{API}/sites/{site['id']}", headers=h).status_code == 409
    assert client.delete(f"{API}/customers/{cust['id']}", headers=h).status_code == 409
    client.post(f"{API}/inspections/{insp['id']}/cancel", headers=h)
    assert client.delete(f"{API}/customers/{cust['id']}", headers=h).status_code == 204
    assert client.get(f"{API}/customers", headers=h).json() == []
    assert client.get(f"{API}/sites", headers=h).json() == []
    # technicians/viewers can't edit
    assert client.patch(f"{API}/sites/{site['id']}", json={"name": "x"}, headers=headers[Role.viewer]).status_code == 403


# ---------- search & paging ----------
def test_search_and_paging(client, headers, users):
    h = headers[Role.office]
    cust, site, _ = setup_job(client, headers, users)
    other = client.post(f"{API}/customers", json={"name": "Riverside Strata"}, headers=h).json()
    s2 = client.post(f"{API}/sites", json={"customer_id": other["id"], "name": "Riverside", "address": "5 River Ln"}, headers=h).json()
    for _ in range(3):
        client.post(f"{API}/inspections", json={"site_id": s2["id"]}, headers=h)

    r = client.get(f"{API}/inspections?limit=2&offset=0", headers=h)
    assert len(r.json()) == 2 and r.headers["X-Total-Count"] == "4"
    assert len(client.get(f"{API}/inspections?limit=2&offset=2", headers=h).json()) == 2
    assert client.get(f"{API}/inspections?q=river", headers=h).headers["X-Total-Count"] == "3"
    assert client.get(f"{API}/inspections?q=Harbour%20Tower%20Pty", headers=h).headers["X-Total-Count"] == "1"
    assert client.get(f"{API}/inspections?status=scheduled,in_progress", headers=h).headers["X-Total-Count"] == "4"
    assert [c["name"] for c in client.get(f"{API}/customers?q=river", headers=h).json()] == ["Riverside Strata"]
    assert client.get(f"{API}/quotes?q=nothing-matches", headers=h).json() == []
