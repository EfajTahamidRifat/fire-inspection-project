"""Server-side admin commands (run inside the api container).

  python -m scripts.manage create-owner   --email a@b.com --name "Jane Smith"
  python -m scripts.manage create-support --email you@yours.com --name "Support"
  python -m scripts.manage set-company    --name "Acme Fire Protection"
  python -m scripts.manage init-storage
  python -m scripts.manage seed-demo       (empty database only: demo company + logins)
  python -m scripts.manage run-scheduler   (follow-ups + quote expiry, runs forever)
  python -m scripts.manage outbox [-n 10]  (emails saved instead of sent while SMTP_HOST is empty)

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


def show_outbox(n: int = 10) -> None:
    """Print the newest saved emails: when, to, subject, and every link in them."""
    import email
    import email.policy
    import re

    from app import storage

    items = storage.list_objects("outbox/")[-n:]
    if not items:
        print("Outbox is empty (or SMTP is set up, so emails were really sent).")
        return
    for key, when in reversed(items):
        msg = email.message_from_bytes(storage.get_bytes(key), policy=email.policy.default)
        body = msg.get_body(preferencelist=("plain", "html"))
        text = body.get_content() if body else ""
        stamp = when.strftime("%Y-%m-%d %H:%M") if hasattr(when, "strftime") else ""
        print(f"{stamp}  to {msg['To']}\n  {msg['Subject']}")
        for url in dict.fromkeys(re.findall(r"https?://[^\s\"'<>)]+", text)):
            print(f"  -> {url}")
        print()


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
    sub.add_parser("run-scheduler")
    sub.add_parser("seed-demo")
    so = sub.add_parser("outbox")
    so.add_argument("-n", type=int, default=10)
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
    elif a.cmd == "seed-demo":
        from scripts.seed_demo import seed

        seed()
    elif a.cmd == "run-scheduler":
        import time

        from app.services.delivery import process_due_follow_ups

        print("Scheduler running: follow-up reminders and quote expiry every 10 minutes")
        while True:
            try:
                n = process_due_follow_ups()
                if n:
                    print(f"sent {n} follow-up(s)", flush=True)
            except Exception as e:  # keep running; errors show in docker logs
                print(f"scheduler error: {e}", flush=True)
            time.sleep(600)
    elif a.cmd == "outbox":
        show_outbox(a.n)
    elif a.cmd == "init-storage":
        from app.storage import ensure_bucket

        ensure_bucket()
        print("Storage bucket ready")


if __name__ == "__main__":
    main()
