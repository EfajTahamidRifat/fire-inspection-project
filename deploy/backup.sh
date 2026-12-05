#!/usr/bin/env bash
# Nightly backup: database dump + files. Run from cron on the VPS:
#   15 3 * * * cd /opt/fire-inspection/deploy && ./backup.sh >> backup.log 2>&1
# Then copy ./backups off the server (rclone to another provider), and TEST A RESTORE monthly.
set -euo pipefail
STAMP=$(date +%Y%m%d-%H%M%S)
DEST=./backups/$STAMP
mkdir -p "$DEST"
docker compose exec -T postgres pg_dump -U app -d app --format=custom > "$DEST/db.dump"
docker compose run --rm -v "$(pwd)/$DEST:/backup" --entrypoint sh storage-init -c \
  "cp -r /data /backup/files" >/dev/null
find ./backups -maxdepth 1 -type d -mtime +30 -exec rm -rf {} +
echo "backup ok: $DEST"
