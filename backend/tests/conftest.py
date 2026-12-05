import os
import uuid

os.environ.update(
    DATABASE_URL=os.environ.get("TEST_DATABASE_URL", "postgresql+psycopg://app:app@localhost:5432/app_test"),
    AI_PROVIDER="fake",
    RUN_JOBS_INLINE="true",
    COOKIE_SECURE="false",
    JWT_SECRET="test-secret-test-secret-test-secret",
    ENVIRONMENT="test",
)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app import storage
from app.db import Base, SessionLocal, engine
from app.main import app
from app.models import Role, User
from app.security import hash_password

PASSWORD = "correct-horse-battery"


@pytest.fixture(scope="session", autouse=True)
def schema():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


@pytest.fixture(autouse=True)
def clean_db():
    yield
    with engine.begin() as c:
        tables = ", ".join(t.name for t in reversed(Base.metadata.sorted_tables))
        c.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))


@pytest.fixture(autouse=True)
def fake_storage(monkeypatch):
    files: dict[str, bytes] = {}
    monkeypatch.setattr(storage, "presign_put", lambda key, ct, expires=None: f"https://files.test/{key}?sig=put")
    monkeypatch.setattr(storage, "presign_get", lambda key, expires=None: f"https://files.test/{key}?sig=get")
    monkeypatch.setattr(storage, "head", lambda key: {"ContentLength": len(files[key])} if key in files else None)
    monkeypatch.setattr(storage, "get_bytes", lambda key: files[key])
    monkeypatch.setattr(storage, "put_bytes", lambda key, data, ct=None: files.__setitem__(key, data))
    monkeypatch.setattr(storage, "list_objects", lambda prefix: [(k, None) for k in files if k.startswith(prefix)])
    return files


@pytest.fixture
def client():
    return TestClient(app)


def make_user(role: Role, email: str | None = None, customer_id=None) -> User:
    db = SessionLocal()
    u = User(
        name=role.value.title(),
        email=email or f"{role.value}-{uuid.uuid4().hex[:6]}@example.com",
        password_hash=hash_password(PASSWORD),
        role=role.value,
        customer_id=customer_id,
    )
    db.add(u)
    db.commit()
    db.close()
    return u


def login(client: TestClient, user: User) -> dict:
    r = client.post("/api/v1/auth/login", json={"email": user.email, "password": PASSWORD})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def users():
    return {r: make_user(r) for r in (Role.owner, Role.office, Role.technician, Role.viewer, Role.platform_admin)}


@pytest.fixture
def headers(client, users):
    return {r: login(client, u) for r, u in users.items()}
