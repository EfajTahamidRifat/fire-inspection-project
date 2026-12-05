from app.services.mailer import send_email
from scripts.manage import show_outbox


def test_outbox_lists_saved_emails_with_links(capsys):
    show_outbox()
    assert "Outbox is empty" in capsys.readouterr().out

    send_email(
        to="facilities@harbourtower.example.com",
        subject="Quote Q-2026-0001 from Demo Fire",
        text="Review and accept here: https://app.example.com/q/abc.def.ghi\nThanks",
        html="<p><a href='https://app.example.com/q/abc.def.ghi'>Review</a></p>",
    )
    show_outbox()
    out = capsys.readouterr().out
    assert "to facilities@harbourtower.example.com" in out
    assert "Quote Q-2026-0001 from Demo Fire" in out
    assert "-> https://app.example.com/q/abc.def.ghi" in out
    assert out.count("https://app.example.com/q/abc.def.ghi") == 1
