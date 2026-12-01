#!/bin/bash
# Starts RIO GPS locally on macOS: Docker infra (Postgres, Redis, Traccar) -> migrations -> Next.js dev server.
# Run from VS Code: Terminal > Run Build Task (Cmd+Shift+B), or:  bash scripts/start-local.sh
set -e
cd "$(dirname "$0")/.."
step() { printf "\n\033[1;36m==> %s\033[0m\n" "$1"; }

# Make Homebrew + Node (fnm) available even when started from a GUI app
export PATH="/opt/homebrew/bin:$PATH"
command -v node >/dev/null 2>&1 || { eval "$(fnm env --shell bash)"; fnm use default >/dev/null; }

step "Loading .env"
. scripts/load-env.sh

step "Checking Docker"
if ! docker info >/dev/null 2>&1; then
  open -a Docker || true
  echo "Waiting for Docker Desktop to start..."
  for i in $(seq 1 60); do sleep 3; docker info >/dev/null 2>&1 && break; done
  docker info >/dev/null 2>&1 || { echo "Docker is not running. Start Docker Desktop and run this task again."; exit 1; }
fi
echo "Docker OK"

step "Starting Postgres, Redis, Traccar"
docker compose -f infra/docker-compose.yml up -d postgres redis traccar

step "Waiting for Postgres to be healthy"
pg=$(docker compose -f infra/docker-compose.yml ps -q postgres)
h=""
for i in $(seq 1 60); do
  h=$(docker inspect -f '{{.State.Health.Status}}' "$pg")
  [ "$h" = "healthy" ] && break
  sleep 2
done
[ "$h" = "healthy" ] || { echo "Postgres did not become healthy (status: $h)"; exit 1; }
echo "Postgres healthy"

step "Installing dependencies (pnpm)"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
echo "node $(node -v) at $(command -v node)"
if ! command -v pnpm >/dev/null 2>&1; then
  if command -v corepack >/dev/null 2>&1; then corepack enable; fi
  command -v pnpm >/dev/null 2>&1 || npm install -g pnpm@9.15.0
fi
pnpm install

step "Applying database migrations"
pnpm db:migrate

step "Starting web app on http://localhost:3000  (Ctrl+C to stop)"
pnpm dev:web
