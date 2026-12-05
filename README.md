# Fire Inspection System — Backend

AI-assisted inspection reports and repair quotes for fire protection companies.
A technician captures photos and voice notes on site; the system drafts the report and a
priced quote; the office reviews, approves and sends it the same day.

**Status:** backend v0.1. Build steps 1–6 from the plan are done (foundation, login and roles,
core records, inspections, AI pipeline, review and approval). Still to build: branded PDFs and
email sending (step 7), the web app (PWA), and follow-up reminder sending.

## Who can do what

| | Owner | Office | Technician | Viewer | Customer | Support (you) |
|---|---|---|---|---|---|---|
| Manage users | ✅ | — | — | — | — | — |
| Branding & settings | ✅ | view | — | view | — | view |
| Price list | ✅ | ✅ | optional view | view | — | view |
| Customers & sites | ✅ | ✅ | own jobs only | view | — | view |
| Schedule inspections | ✅ | ✅ | — | — | — | — |
| Capture findings | ✅ | ✅ | own jobs, until submitted | — | — | — |
| Review AI drafts | ✅ | ✅ | — | — | — | ✅ |
| Approve & send | ✅ | ✅ | — | — | — | — |
| See margins | ✅ | optional | — | ✅ | — | — |
| Accept / decline quotes | — | — | — | — | own only | — |
| Audit log | ✅ | — | — | — | — | ✅ |

- Permissions live in `backend/app/permissions.py`; every endpoint declares the one it needs.
- Technicians only ever see inspections assigned to them (other ids return 404).
- The owner can switch off support access (`platform_admin_allowed`), see margins for the
  office, and let technicians see prices, all in settings.
- The last active owner can't be demoted or disabled.

## Safety rules built in

- **AI never sets prices.** It may only pick a code from the client's price list; code checks
  the code exists and does all the maths. Unknown codes are dropped and flagged for a human.
- **A human approves everything.** Nothing is sent until the office approves. Approval is
  blocked while any finding is flagged (low confidence, critical, or unpriced).
- **Steps can't be skipped.** Status changes go through one transition table
  (`services/workflow.py`), e.g. a quote can't be sent before its report is approved.
- **Sent quotes never change.** Editing makes a new version; prices are copied onto lines.
- **AI failures never lose work.** Failed calls are logged; findings are flagged; the
  technician's original notes are kept.
- **Every action is in the audit log.** Logins, edits, approvals, sends, price changes.

## Stack

FastAPI · PostgreSQL · Redis + RQ worker · MinIO (S3) · faster-whisper · DeepSeek
(any OpenAI-compatible model) · Caddy (automatic HTTPS) · Docker Compose.

## Run the tests

```bash
cd backend
pip install -r requirements-dev.txt
# needs a Postgres database: postgresql://app:app@localhost:5432/app_test
pytest -q
```

56 tests cover each role's permissions, the full job from scheduling to customer acceptance,
AI guardrails (invented price codes, provider outages), offline sync and quote versioning.

## Deploy on your VPS (one stack per client)

**You need:** a VPS with 2–4 vCPU and 4–8 GB RAM, running Ubuntu with Docker installed, and two
DNS A records pointing at it (for example `inspections.clientdomain.com` and
`files.inspections.clientdomain.com`).

```bash
# 1. on the VPS
git clone <this repo> /opt/fire-inspection && cd /opt/fire-inspection/deploy
cp .env.example .env
nano .env        # fill in the domains and secrets (openssl rand -hex 32 for each), plus the AI key

# 2. start everything (migrations run automatically)
docker compose up -d --build

# 3. create the client's owner account and set their company name
docker compose exec api python -m scripts.manage create-owner --email owner@client.com --name "Jane Smith"
docker compose exec api python -m scripts.manage set-company --name "Acme Fire Protection"
# optional: your own support login
docker compose exec api python -m scripts.manage create-support --email you@yourdomain.com --name "Support"

# 4. check
curl https://inspections.clientdomain.com/api/health
```

Caddy gets HTTPS certificates automatically. API docs are at `/api/docs` when
`ENVIRONMENT` is not `production`.

**Backups:** add `deploy/backup.sh` to cron (instructions inside), copy the backups to a
second provider, and test a restore every month.

**Updates:** `git pull && docker compose up -d --build`. Migrations run before the API starts.

**Demo without an AI key:** set `AI_PROVIDER=fake` for a demo server.

## Rebranding for a new client

Nothing client-specific is in the code. For each client: a new VPS (or a new folder and
domain), its own `.env`, then `set-company`, upload the logo (`POST /api/v1/settings/logo`),
set the colours and terms (`PATCH /api/v1/settings`), and import their price list
(`POST /api/v1/price-items/import`, CSV or Excel with columns `code, name, unit_price` and
optional `category, unit, unit_cost, labour_hours`).

## Project layout

```
backend/
  app/
    main.py            app + routers
    config.py          settings from .env
    models.py          all tables
    permissions.py     roles → permissions
    deps.py            login check, permission check, ownership check
    routers/           auth, users, settings, customers & sites, price list,
                       inspections & findings, media, quotes, sync, dashboard, audit
    services/          workflow (status rules), quoting (all money maths)
    ai/                provider interface, prompts (versioned), pipeline, transcription
  alembic/             database migrations
  scripts/manage.py    server-side admin commands
  tests/
deploy/
  docker-compose.yml   postgres, redis, minio, migrate, api, worker, caddy
  Caddyfile            HTTPS + routing
  .env.example
  backup.sh
```

## API overview

All routes are under `/api/v1`.

- **auth:** `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/password`, `GET /auth/me`
- **users:** `GET/POST /users`, `PATCH /users/{id}`
- **settings:** `GET/PATCH /settings`, `POST /settings/logo`
- **customers:** `GET/POST /customers`, `PATCH /customers/{id}`, `GET/POST /sites`, `GET/POST /sites/{id}/assets`
- **price list:** `GET/POST /price-items`, `PATCH /price-items/{id}`, `POST /price-items/import`
- **inspections:** `GET/POST /inspections`, `GET/PATCH /inspections/{id}`, then
  `POST .../start · submit · review · approve · reopen · send · reprocess · build-quote`
- **findings:** `POST /inspections/{id}/findings`, `PATCH/DELETE .../findings/{fid}`
- **media:** `POST /media/upload-url` → upload to the signed URL → `POST /media/{id}/complete`,
  `GET /media/{id}/url`
- **quotes:** `GET /quotes`, `GET /quotes/{id}`, `POST .../lines`, `DELETE .../lines/{lid}`,
  `POST .../approve · send · new-version · decision`
- **sync:** `POST /sync/push`, `GET /sync/pull?since=`
- **dashboard and audit:** `GET /dashboard/summary`, `GET /audit`
