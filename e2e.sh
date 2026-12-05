#!/usr/bin/env bash
# Runs the browser end-to-end tests against the full stack on this machine.
# Needs: PostgreSQL (user app/app), Redis, Python deps (backend/requirements-dev.txt + moto[server]),
#        Node deps (web: npm install && npx playwright install chromium).
#   ./e2e.sh            run everything
#   ./e2e.sh office     run only specs matching "office"
set -euo pipefail
ROOT=$(cd "$(dirname "$0")" && pwd)
export DATABASE_URL=${E2E_DATABASE_URL:-postgresql+psycopg://app:app@localhost:5432/app_e2e}
export REDIS_URL=redis://localhost:6379/1
export S3_ENDPOINT_URL=http://localhost:5001 S3_PUBLIC_ENDPOINT_URL=http://localhost:5001 S3_ACCESS_KEY=test S3_SECRET_KEY=test S3_BUCKET=inspections
export AI_PROVIDER=fake COOKIE_SECURE=false ENVIRONMENT=e2e PUBLIC_APP_URL=http://localhost:4173
export JWT_SECRET=e2e-only-secret-e2e-only-secret-e2e LOGIN_MAX_FAILURES=5
PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT

psql "${DATABASE_URL/+psycopg/}" -c "select 1" >/dev/null 2>&1 || \
  psql postgresql://app:app@localhost:5432/postgres -c "CREATE DATABASE app_e2e" >/dev/null
redis-cli -n 1 flushdb >/dev/null

moto_server -p 5001 >/tmp/e2e-moto.log 2>&1 & PIDS+=($!)
sleep 2
cd "$ROOT/backend"
alembic upgrade head >/dev/null
python3 -c "
import boto3; c=boto3.client('s3',endpoint_url='http://localhost:5001',aws_access_key_id='test',aws_secret_access_key='test',region_name='us-east-1')
c.create_bucket(Bucket='inspections')
c.put_bucket_cors(Bucket='inspections',CORSConfiguration={'CORSRules':[{'AllowedOrigins':['*'],'AllowedMethods':['PUT','GET'],'AllowedHeaders':['*']}]})"
uvicorn app.main:app --port 8000 >/tmp/e2e-api.log 2>&1 & PIDS+=($!)
rq worker --url "$REDIS_URL" default >/tmp/e2e-worker.log 2>&1 & PIDS+=($!)

cd "$ROOT/web"
npm run build >/dev/null
npx vite preview --port 4173 --strictPort >/tmp/e2e-web.log 2>&1 & PIDS+=($!)
for i in $(seq 1 30); do curl -sf localhost:4173/api/health >/dev/null && break; sleep 1; done

npx playwright test "$@"
