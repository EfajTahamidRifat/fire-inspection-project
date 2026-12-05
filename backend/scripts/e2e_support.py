"""Helpers for the browser end-to-end tests. Refuses to run in production.

  python -m scripts.e2e_support reset     # wipe everything and load the demo data
  python -m scripts.e2e_support outbox    # print emails saved in storage (JSON)
  python -m scripts.e2e_support link      # print the public link of the first sent quote
"""

import email
import email.policy
import json
import sys

from sqlalchemy import text

from app.config import get_settings


def _guard() -> None:
    if get_settings().environment == "production":
        sys.exit("Refusing to run e2e helpers in production")


def reset() -> None:
    from app import storage
    from app.db import Base, engine
    from scripts.seed_demo import seed

    with engine.begin() as c:
        tables = ", ".join(t.name for t in reversed(Base.metadata.sorted_tables))
        c.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    storage.ensure_bucket()
    s3 = storage._client()
    objs = s3.list_objects_v2(Bucket=get_settings().s3_bucket).get("Contents", [])
    for o in objs:
        s3.delete_object(Bucket=get_settings().s3_bucket, Key=o["Key"])
    seed()


def outbox() -> None:
    from app import storage

    s3 = storage._client()
    out = []
    for o in s3.list_objects_v2(Bucket=get_settings().s3_bucket, Prefix="outbox/").get("Contents", []):
        m = email.message_from_bytes(storage.get_bytes(o["Key"]), policy=email.policy.default)
        out.append(
            {
                "subject": m["Subject"],
                "to": m["To"],
                "text": m.get_body(("plain",)).get_content(),
                "attachments": [
                    {"name": p.get_filename(), "type": p.get_content_type(), "size": len(p.get_content()), "is_pdf": p.get_content()[:5] == b"%PDF-"}
                    for p in m.iter_attachments()
                ],
            }
        )
    print(json.dumps(out))


def link() -> None:
    from app.db import SessionLocal
    from app.models import Quote
    from app.services.delivery import quote_link

    db = SessionLocal()
    q = next(q for q in db.query(Quote).order_by(Quote.created_at).all() if q.status in ("sent", "viewed"))
    print(quote_link(q))


if __name__ == "__main__":
    _guard()
    {"reset": reset, "outbox": outbox, "link": link}[sys.argv[1]]()
