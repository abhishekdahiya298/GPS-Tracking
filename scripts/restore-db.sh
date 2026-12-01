#!/bin/bash
# Restore a pg_dumpall file (e.g. from the Windows laptop) into the local Docker Postgres.
# Usage: bash scripts/restore-db.sh [path/to/dump.sql]   (default: ~/Downloads/gps-db.sql)
set -e
cd "$(dirname "$0")/.."
DUMP="${1:-$HOME/Downloads/gps-db.sql}"
[ -f "$DUMP" ] || { echo "Dump not found: $DUMP"; exit 1; }
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
. scripts/load-env.sh

if ! docker info >/dev/null 2>&1; then
  open -a Docker || true
  echo "Waiting for Docker Desktop..."
  for i in $(seq 1 60); do sleep 3; docker info >/dev/null 2>&1 && break; done
fi

C="docker compose --env-file .env -f infra/docker-compose.yml"
$C stop traccar web worker >/dev/null 2>&1 || true
$C up -d postgres
for i in $(seq 1 60); do $C exec -T postgres pg_isready -U postgres >/dev/null 2>&1 && break; sleep 2; done

echo "Restoring $DUMP ..."
$C exec -T postgres psql -U postgres -d postgres -q -v ON_ERROR_STOP=0 < "$DUMP" 2>&1 \
  | grep -vE "already exists|does not exist|currently open database|current user cannot be dropped" | tail -20 || true

echo
echo "Tables in rio database:   $($C exec -T postgres psql -U postgres -d rio -tAc "select count(*) from information_schema.tables where table_schema='public'")"
echo "Tables in traccar database: $($C exec -T postgres psql -U postgres -d traccar -tAc "select count(*) from information_schema.tables where table_schema='public'")"
echo "Done. Start the app with: bash scripts/start-local.sh   (or Cmd+Shift+B in VS Code)"
