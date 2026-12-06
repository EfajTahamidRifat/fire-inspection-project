# Contributing

Thanks for helping. Bug reports, fixes and new features are all welcome.

## Before you start

- **Small fix?** Open a pull request directly.
- **New feature or bigger change?** Open an issue first, so we can agree on the approach before you spend time on it.
- **Security problem?** Don't open a public issue. See [SECURITY.md](SECURITY.md).

## Run it locally

You need Python 3.13, Node 22, PostgreSQL 16 and Redis 7. See "Run it locally" in the [README](README.md).
Set `AI_PROVIDER=fake` to work without an AI key.

## Tests

Every pull request runs these in GitHub Actions. Please run them before you push:

```bash
cd backend && pytest -q      # API tests (needs a Postgres database called app_test)
cd web && npm run build      # type-check + build
./e2e.sh                     # browser tests against the full stack, every role
```

Add a test with your change: an API test in `backend/tests/` for server behaviour, and a browser
test in `web/e2e/` when it changes what someone sees or does.

## Ground rules the code keeps

- **The AI never sets prices or money.** It may only suggest a price list code. All money maths is in code.
- **Nothing reaches a customer without a person approving it.**
- **Sent quotes and reports never change.** Edits make a new version.
- **Permissions are checked on the server**, not only hidden in the UI (`backend/app/permissions.py`).
- **Every change that matters goes in the audit log.**
- **Plain language in the UI.** Short sentences, no jargon, written for a busy office manager or a technician on a phone.

## Database changes

Change the models in `backend/app/models.py`, then add an Alembic migration in
`backend/alembic/versions/`. It must upgrade existing data safely and downgrade cleanly; CI runs
`alembic upgrade head && alembic downgrade base`.

## Licence

By contributing, you agree that your contribution is licensed under the
[GNU AGPL-3.0-or-later](LICENSE), the same licence as the project.
