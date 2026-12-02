# RIO GPS

GPS fleet tracking for carriers, load tracking for brokers, and a free driver app, for Canada and the US. Multi-tenant SaaS by RIO GPS INC.

- App: https://app.riogps.com · Website: https://www.riogps.com (separate repo `rio-website`)
- **New here? Start with [docs/handover/00-START-HERE.md](docs/handover/00-START-HERE.md).** AI agents: read [CLAUDE.md](CLAUDE.md) / [AGENTS.md](AGENTS.md).

**Starting a task?** Use the [feature development guide](docs/handover/11-feature-development.md) to find its purpose, current code and tests.

## Stack

Next.js 15 · React 18 · TypeScript · pnpm workspaces · PostgreSQL 16 · Drizzle ORM · Redis · Better Auth · MapLibre · Traccar · Zod · Docker Compose · Caddy · GitHub Actions · Expo (React Native) for the phone app.

## Repository layout

```
apps/
  web/      Next.js app: customer app, platform console, public pages, API routes, background schedulers
  worker/   placeholder process (no jobs yet)
  mobile/   Expo app for iOS and Android (installs on its own with npm; see apps/mobile/README.md)
packages/
  core/             shared domain logic (RBAC, plans, trips, loads, status rules, phone, time zones)
  db/               Drizzle schema, migrations, client
  traccar-client/   Traccar webhook + REST wrapper (the only place Traccar's data model appears)
  config/           shared tsconfig/eslint base
infra/              docker-compose, Dockerfiles, Caddy, Traccar config, backups, deploy script
docs/               feature docs and docs/handover/ (history, decisions, runbooks)
scripts/            start/stop local, seed demo data (.sh for macOS, .ps1 for Windows)
```

## Run it locally

Quickest way:

1. Open Docker Desktop and wait until it says it's running. (If you forget, the script tries to open it for you.)
2. Open the GPS-Tracking folder in VS Code.
3. Press **Ctrl + Shift + B** (Cmd + Shift + B on a Mac). This runs `scripts/start-local.sh` (or `.ps1` on Windows): Docker infra → migrations → web app on http://localhost:3000.

By hand:

```bash
corepack enable
pnpm install
cp .env.example .env          # fill in local values; never commit it
docker compose -f infra/docker-compose.yml up -d postgres redis traccar
pnpm db:migrate
pnpm dev:web                  # http://localhost:3000
```

Demo data for every plan (local only): VS Code task "RIO GPS: Load demo data (all plans)".

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test
cd apps/web && TEST_DATABASE_URL=postgres://…/rio_test TEST_REDIS_URL=redis://localhost:6379 pnpm test:integration
pnpm --filter @rio-gps/web build
```

## Release

Pull request → CI → owner merges → GitHub Actions → **Deploy** (backup, migrations, health check, automatic rollback). Details: [docs/handover/05-development-workflow.md](docs/handover/05-development-workflow.md) and [docs/OPERATIONS.md](docs/OPERATIONS.md).
