"""Sends email over SMTP from the client's own address. If SMTP isn't configured yet
(demo or staging), the message is saved to storage under outbox/ instead of being lost."""

import smtplib
import ssl
import uuid
from email.message import EmailMessage
from email.utils import make_msgid

from app import storage
from app.config import get_settings


def send_email(
    to: str,
    subject: str,
    html: str,
    text: str,
    attachments: list[tuple[str, bytes, str]] | None = None,
    reply_to: str | None = None,
    from_name: str | None = None,
) -> str:
    s = get_settings()
    msg = EmailMessage()
    sender = s.smtp_from or (f"{from_name} <no-reply@localhost>" if from_name else "no-reply@localhost")
    msg["From"] = sender
    msg["To"] = to
    msg["Subject"] = subject
    msg["Message-ID"] = make_msgid()
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    for filename, data, ctype in attachments or []:
        maintype, subtype = ctype.split("/", 1)
        msg.add_attachment(data, maintype=maintype, subtype=subtype, filename=filename)

    if not s.smtp_host:
        key = f"outbox/{uuid.uuid4()}.eml"
        storage.put_bytes(key, bytes(msg), "message/rfc822")
        return f"saved:{key}"

    with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=30) as smtp:
        if s.smtp_starttls:
            smtp.starttls(context=ssl.create_default_context())
        if s.smtp_user:
            smtp.login(s.smtp_user, s.smtp_password)
        smtp.send_message(msg)
    return f"sent:{msg['Message-ID']}"
