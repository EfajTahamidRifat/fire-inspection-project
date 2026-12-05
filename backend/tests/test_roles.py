"""Checks the permission matrix end to end: who can do what."""

import pytest

from app.models import Role

API = "/api/v1"
O, OF, T, V, PA = Role.owner, Role.office, Role.technician, Role.viewer, Role.platform_admin


def _customer(client, h):
    return client.post(f"{API}/customers", json={"name": "Harbour Tower"}, headers=h)


@pytest.mark.parametrize(
    "role,expected",
    [(O, 200), (OF, 403), (T, 403), (V, 403), (PA, 403)],
)
def test_manage_users(client, headers, role, expected):
    assert client.get(f"{API}/users", headers=headers[role]).status_code == expected


@pytest.mark.parametrize("role,expected", [(O, 200), (OF, 403), (T, 403), (V, 403), (PA, 403)])
def test_change_branding(client, headers, role, expected):
    r = client.patch(f"{API}/settings", json={"company_name": "Acme Fire"}, headers=headers[role])
    assert r.status_code == expected


@pytest.mark.parametrize("role,expected", [(O, 200), (OF, 200), (T, 403), (V, 200), (PA, 200)])
def test_view_settings(client, headers, role, expected):
    assert client.get(f"{API}/settings", headers=headers[role]).status_code == expected


@pytest.mark.parametrize("role,expected", [(O, 201), (OF, 201), (T, 403), (V, 403), (PA, 403)])
def test_edit_price_list(client, headers, role, expected):
    r = client.post(f"{API}/price-items", json={"code": f"X-{role.value}", "name": "Head", "unit_price": "45.00"}, headers=headers[role])
    assert r.status_code == expected


@pytest.mark.parametrize("role,expected", [(O, 201), (OF, 201), (T, 403), (V, 403), (PA, 403)])
def test_manage_customers(client, headers, role, expected):
    assert _customer(client, headers[role]).status_code == expected


@pytest.mark.parametrize("role,expected", [(O, 200), (OF, 403), (T, 403), (V, 403), (PA, 200)])
def test_audit_log(client, headers, role, expected):
    assert client.get(f"{API}/audit", headers=headers[role]).status_code == expected


@pytest.mark.parametrize("role,expected", [(O, 200), (OF, 200), (T, 403), (V, 200), (PA, 200)])
def test_dashboard(client, headers, role, expected):
    assert client.get(f"{API}/dashboard/summary", headers=headers[role]).status_code == expected


def test_platform_admin_can_be_switched_off(client, headers):
    assert client.get(f"{API}/settings", headers=headers[PA]).status_code == 200
    client.patch(f"{API}/settings", json={"platform_admin_allowed": False}, headers=headers[O])
    assert client.get(f"{API}/settings", headers=headers[PA]).status_code == 403


def test_cannot_create_platform_admin_from_app(client, headers):
    r = client.post(
        f"{API}/users",
        json={"name": "x", "email": "x@example.com", "password": "long-enough-pass", "role": "platform_admin"},
        headers=headers[O],
    )
    assert r.status_code == 422


def test_last_owner_protected(client, headers, users):
    r = client.patch(f"{API}/users/{users[O].id}", json={"role": "office"}, headers=headers[O])
    assert r.status_code == 409


def test_margins_hidden_from_office_unless_allowed(client, headers):
    client.post(f"{API}/price-items", json={"code": "H1", "name": "Head", "unit_price": "45", "unit_cost": "12"}, headers=headers[O])
    office_view = client.get(f"{API}/price-items", headers=headers[OF]).json()
    assert office_view[0]["unit_cost"] is None
    assert client.get(f"{API}/price-items", headers=headers[O]).json()[0]["unit_cost"] == "12.00"
    client.patch(f"{API}/settings", json={"office_sees_margins": True}, headers=headers[O])
    assert client.get(f"{API}/price-items", headers=headers[OF]).json()[0]["unit_cost"] == "12.00"


def test_technician_prices_toggle(client, headers):
    assert client.get(f"{API}/price-items", headers=headers[T]).status_code == 403
    client.patch(f"{API}/settings", json={"technicians_see_prices": True}, headers=headers[O])
    assert client.get(f"{API}/price-items", headers=headers[T]).status_code == 200
