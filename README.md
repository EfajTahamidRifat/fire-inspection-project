# Fire Inspection System

AI-assisted inspection reports and repair quotes for fire protection companies.
A technician captures photos and voice notes on site, even with no signal. The AI drafts the
report and a priced quote. The office reviews, approves and emails it the same day, and the
customer approves the quote from a link.

**Status:** v0.3, full stack, open source ([AGPL-3.0](#license)). Backend, web app (office,
technician phone app that works offline, customer portal), branded PDFs, email sending,
follow-up reminders, any currency, and Docker deployment for one VPS per company.

| Office review | Technician phone (works offline) | Customer approval |
|---|---|---|
| ![](docs/screenshots/03-review-draft.png) | ![](docs/screenshots/technician-phone.png) | ![](docs/screenshots/14-customer-link.png) |

## What each person sees

- **Office / owner (desktop):** dashboard, review queue, AI draft review with photos and
  voice-note transcripts, price matching, approve and send, quotes, customers & sites
  (add, edit, archive, with equipment), price list import, team (incl. sending reset links),
  settings (branding, access toggles), audit log.
- **Scheduling:** list with search and paging, a weekly calendar (filter by technician,
  click a day to schedule), reschedule / reassign / cancel. Technicians get an email for
  every new, moved or cancelled job.
- **Everyone:** My account (change password), "Forgot password?" reset by email
  (one-time link, expires in 1 hour, also unlocks a locked account).
- **Technician (phone, installable app):** my jobs, start inspection, add findings with
  photos (auto-compressed) and voice notes, general notes, submit. Everything is saved on the
  phone first and uploads when there's signal.
- **Customer:** an emailed link to view, download and approve or decline the quote, with
  no login needed. Optional customer-portal logins too.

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

FastAPI · PostgreSQL · Redis + RQ worker · RustFS (S3-compatible storage) · faster-whisper · DeepSeek
(any OpenAI-compatible model) · Caddy (automatic HTTPS) · Docker Compose.

## Run it locally

```bash
# backend (needs Postgres + Redis running locally)
cd backend && pip install -r requirements-dev.txt
export DATABASE_URL=postgresql+psycopg://app:app@localhost:5432/app AI_PROVIDER=fake COOKIE_SECURE=false
alembic upgrade head && python -m scripts.manage seed-demo
uvicorn app.main:app --port 8000 &   rq worker default &

# web app
cd web && npm install && npm run dev        # http://localhost:5173
```

`seed-demo` creates a demo company with logins `owner@demo.com`, `office@demo.com`,
`tech@demo.com`, `viewer@demo.com` (password `demo-password-1`), customers, sites, a fire
protection price list and inspections at different stages. It only runs on an empty database.
Use it on a demo server for sales calls.

## Tests

```bash
cd backend && pytest -q      # 75 API tests (needs Postgres: app_test database)
cd web && npm run build      # type-check + build
./e2e.sh                     # 53 browser tests against the full running stack
```

`./e2e.sh` starts everything (API, worker, S3 stand-in, built web app), resets the demo data
for each test file, and drives Chrome through every role:

| Spec | What it proves |
|---|---|
| `01-auth` | wrong password message, no account probing, each role's home page, session survives reload, logout, lockout after 5 attempts |
| `02-roles` | exact menu per role, technicians and office blocked from pages they shouldn't open, viewer is read-only, cost visibility toggle |
| `03-office-review` | AI draft with flags and confidence, PDF preview, approval blocked until flagged findings are checked, editing updates the quote, report + quote emailed with PDFs and the approval link, sent quotes locked, revisions |
| `04-technician` | phone screen: start job, photo + recorded voice note, **no signal: keeps capturing, survives a reload**, syncs when back online, submits, office gets the AI draft with photos and voice note |
| `05-customer` | approve from the email link (name recorded in audit log), decline, tampered link rejected, customer-portal login sees only their own quotes |
| `07-account` | change own password, wrong current password, forgot password → email link → new password (works once), no email for unknown addresses, owner sends a reset link |
| `08-scheduling` | reassign (new technician emailed and sees it, old one doesn't), reschedule ("Job moved" email), cancel, weekly calendar with technician filter and click-to-schedule, search |
| `09-records` | edit site + equipment, remove equipment, customers with open jobs can't be archived, viewers see no edit buttons |
| `06-owner-admin` | add a technician and schedule them a job, disabling locks someone out immediately, price list import with bad rows, rebranding (name, colour, logo), support-access switch, office adds customer → site → equipment → schedules |

CI runs all three on every push.

The backend tests cover every role's permissions, the full job from scheduling to customer
acceptance, AI guardrails (invented price codes, provider outages), offline sync, quote
versioning, real PDF rendering, email sending, the public quote link, follow-ups and expiry.
The web app was also driven end to end in a real browser: office review → approve → send,
technician capture on a phone screen including going offline mid-inspection, customer
approval from the emailed link, and live rebranding.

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

**Updates:** run `deploy/deploy.sh` on the VPS (pulls from GitHub, rebuilds, checks health).
Migrations run before the API starts.

**Auto-deploy from GitHub:** after every push to `main`, CI runs all tests and then the `deploy`
job runs `deploy.sh` on the VPS over SSH. On the VPS, add a key that can *only* run that script:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/gha_deploy -N "" -C "github-actions-deploy"
echo "command=\"/opt/fire-inspection/deploy/deploy.sh\",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty $(cat ~/.ssh/gha_deploy.pub)" >> ~/.ssh/authorized_keys
```

Then set three repository secrets: `VPS_HOST` (server IP), `VPS_HOST_KEY` (output of
`cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub`) and `VPS_SSH_KEY` (contents of
`~/.ssh/gha_deploy`). Without them the deploy job skips itself.

**Demo without an AI key:** set `AI_PROVIDER=fake` for a demo server, then
`docker compose exec api python -m scripts.manage seed-demo`.

**Email:** set `SMTP_*` in `.env` (the client's mailbox or a service like Postmark or Brevo).
Until then, emails are saved in storage under `outbox/` instead of being sent.

The web app is built automatically into the Caddy image (`deploy/Caddy.Dockerfile`).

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
  app/templates/        report and quote PDF templates (one per client if needed)
web/                   React + TypeScript installable web app (PWA)
  src/pages/           office screens, tech/ (phone capture), portal/ (customer)
  src/offline/         on-phone storage, sync engine, camera + voice capture
deploy/
  docker-compose.yml   postgres, redis, storage (RustFS, S3-compatible), migrate, api, worker, scheduler, caddy (+ web app)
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
- **documents:** `GET /inspections/{id}/report-pdf`, `GET /quotes/{id}/pdf`
- **public (no login):** `GET /public/branding`, `GET /public/quotes/{token}`,
  `POST /public/quotes/{token}/decision`, `GET /public/quotes/{token}/pdf`

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to run the
tests, and [SECURITY.md](SECURITY.md) to report a vulnerability privately.

## License

Copyright (C) 2026 Dewan Efaj Tahamid Rifat.

This program is free software: you can redistribute it and/or modify it under the terms of the
GNU Affero General Public License as published by the Free Software Foundation, either version 3
of the License, or (at your option) any later version. See [LICENSE](LICENSE).

In short: you can use, change and self-host it for free. If you run a modified version for other
people over a network, you must offer them your source code too (set `VITE_SOURCE_URL` so the
login page links to it).

**Need a hosted, branded setup or a licence without the AGPL terms?** Contact
[efajtahamid@gmail.com](mailto:efajtahamid@gmail.com).
