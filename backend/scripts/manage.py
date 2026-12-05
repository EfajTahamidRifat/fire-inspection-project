"""Server-side admin commands (run inside the api container).

  python -m scripts.manage create-owner   --email a@b.com --name "Jane Smith"
  python -m scripts.manage create-support --email you@yours.com --name "Support"
  python -m scripts.manage set-company    --name "Acme Fire Protection"
  python -m scripts.manage init-storage

Passwords are asked for interactively, never passed on the command line."""

import argparse
import getpass
import sys

from sqlalchemy import select

from app.db import SessionLocal
from app.deps import get_company
from app.models import Role, User
from app.security import MIN_PASSWORD_LENGTH, hash_password


def _ask_password() -> str:
    pw = getpass.getpass("Password: ")
    if len(pw) < MIN_PASSWORD_LENGTH:
        sys.exit(f"Password must be at least {MIN_PASSWORD_LENGTH} characters")
    if pw != getpass.getpass("Repeat password: "):
        sys.exit("Passwords don't match")
    return pw


def create_user(email: str, name: str, role: Role) -> None:
    db = SessionLocal()
    email = email.lower()
    if db.scalar(select(User).where(User.email == email)):
        sys.exit("A user with that email already exists")
    db.add(User(email=email, name=name, role=role.value, password_hash=hash_password(_ask_password())))
    db.commit()
    print(f"Created {role.value}: {email}")


def main() -> None:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    for cmd in ("create-owner", "create-support"):
        sp = sub.add_parser(cmd)
        sp.add_argument("--email", required=True)
        sp.add_argument("--name", required=True)
    sc = sub.add_parser("set-company")
    sc.add_argument("--name", required=True)
    sub.add_parser("init-storage")
    a = p.parse_args()

    if a.cmd == "create-owner":
        create_user(a.email, a.name, Role.owner)
    elif a.cmd == "create-support":
        create_user(a.email, a.name, Role.platform_admin)
    elif a.cmd == "set-company":
        db = SessionLocal()
        get_company(db).company_name = a.name
        db.commit()
        print(f"Company name set to {a.name}")
    elif a.cmd == "init-storage":
        from app.storage import ensure_bucket

        ensure_bucket()
        print("Storage bucket ready")


if __name__ == "__main__":
    main()
