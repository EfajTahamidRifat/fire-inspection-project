#!/usr/bin/env bash
# Update this server to the latest code on GitHub (main) and restart what changed.
# Run by hand:          /opt/fire-inspection/deploy/deploy.sh
# Run by GitHub Actions: its SSH key can ONLY run this script (see README, "Auto-deploy").
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> $(date '+%F %T') pulling latest code"
git pull --ff-only

cd deploy
echo "==> building and restarting (migrations run first)"
docker compose up -d --build --remove-orphans

echo "==> checking health"
DOMAIN=$(grep '^APP_DOMAIN=' .env | cut -d= -f2)
for i in $(seq 1 30); do
  if curl -fsS "https://$DOMAIN/api/health" >/dev/null 2>&1; then
    docker image prune -f >/dev/null
    echo "==> deploy ok: $(git rev-parse --short HEAD) is live at https://$DOMAIN"
    exit 0
  fi
  sleep 5
done
echo "!! health check failed. Recent API logs:"
docker compose logs --tail 40 api
exit 1
