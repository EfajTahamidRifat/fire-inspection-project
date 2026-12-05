from app.models import Role
from tests.conftest import PASSWORD, login, make_user

API = "/api/v1"


def test_login_and_me(client):
    u = make_user(Role.office)
    h = login(client, u)
    r = client.get(f"{API}/auth/me", headers=h)
    assert r.status_code == 200
    body = r.json()
    assert body["user"]["role"] == "office"
    assert "quote.approve" in body["permissions"]
    assert "user.manage" not in body["permissions"]


def test_wrong_password_and_lockout(client):
    u = make_user(Role.viewer)
    for _ in range(5):
        r = client.post(f"{API}/auth/login", json={"email": u.email, "password": "nope-nope-nope"})
        assert r.status_code == 401
    # now locked, even with the right password
    r = client.post(f"{API}/auth/login", json={"email": u.email, "password": PASSWORD})
    assert r.status_code == 429


def test_unknown_email_same_error(client):
    r = client.post(f"{API}/auth/login", json={"email": "ghost@example.com", "password": "whatever-whatever"})
    assert r.status_code == 401 and r.json()["detail"] == "Wrong email or password"


def test_no_token_rejected(client):
    assert client.get(f"{API}/inspections").status_code == 401
    assert client.get(f"{API}/inspections", headers={"Authorization": "Bearer junk"}).status_code == 401


def test_refresh_rotation_and_reuse_detection(client):
    u = make_user(Role.office)
    login(client, u)
    first = client.cookies.get("refresh_token")
    r = client.post(f"{API}/auth/refresh")
    assert r.status_code == 200
    second = client.cookies.get("refresh_token")
    assert second and second != first

    # someone replays the old (stolen) token -> every session is ended
    client.cookies.set("refresh_token", first, path="/api/v1/auth")
    r = client.post(f"{API}/auth/refresh")
    assert r.status_code == 401
    client.cookies.set("refresh_token", second, path="/api/v1/auth")
    assert client.post(f"{API}/auth/refresh").status_code == 401


def test_logout_revokes(client):
    u = make_user(Role.office)
    login(client, u)
    token = client.cookies.get("refresh_token")
    assert client.post(f"{API}/auth/logout").status_code == 204
    client.cookies.set("refresh_token", token, path="/api/v1/auth")
    assert client.post(f"{API}/auth/refresh").status_code == 401


def test_disabled_user_blocked(client, headers, users):
    h_office = headers[Role.office]
    r = client.patch(f"{API}/users/{users[Role.office].id}", json={"active": False}, headers=headers[Role.owner])
    assert r.status_code == 200
    assert client.get(f"{API}/inspections", headers=h_office).status_code == 401
