# RIO GPS: guide for AI coding agents and new developers

RIO GPS is a multi-tenant SaaS for GPS fleet tracking (carriers) and load tracking (brokers) in Canada and the US, plus a free driver phone app. Production: https://app.riogps.com. Owner: RIO GPS INC.

**Read first:** `docs/handover/00-START-HERE.md` (history, decisions, architecture, runbooks, open items). Package-level rules are in `CLAUDE.md` files in `apps/web`, `apps/mobile`, `packages/core`, `packages/db` and `infra`.

**Starting a feature or fix?** Follow the [feature development guide](docs/handover/11-feature-development.md) before editing. Trace current behavior and capture the user outcome, reason and verification in the PR.

## Layout

```
apps/web        Next.js 15 app: UI, ~130 API routes, background schedulers (src/instrumentation-node.ts)
apps/worker     placeholder process (no jobs yet)
apps/mobile     Expo app (NOT in the pnpm workspace; npm ci)
packages/core   pure shared logic (rbac, plan-features, trips, loads, freshness, phone, timezones…)
packages/db     Drizzle schema + migrations (drizzle/0000…)
packages/traccar-client  the only place Traccar's data model appears
infra           docker-compose, Caddy, Traccar config, backup, deploy script, host setup
docs            feature docs + docs/handover/
scripts         start-local / stop-local / seed-demo (.sh macOS, .ps1 Windows)
```

Data path: tracker → Traccar (TCP 5027 Teltonika, 5095 Kingwo) → `POST /api/webhooks/traccar` → Postgres (`location_history`, `current_locations`) → Redis pub/sub → SSE `/api/locations/stream` → web map / mobile app.

## Commands

```bash
pnpm install
docker compose -f infra/docker-compose.yml up -d postgres redis traccar   # or VS Code build task "RIO GPS: Start local"
pnpm db:migrate
pnpm dev:web                      # http://localhost:3000
pnpm typecheck && pnpm lint && pnpm test
cd apps/web && TEST_DATABASE_URL=postgres://…/rio_test TEST_REDIS_URL=redis://localhost:6379 pnpm test:integration
pnpm --filter @rio-gps/web build
pnpm db:generate                  # after editing packages/db/src/schema
```

Node 20+, pnpm 9.15. Integration tests need a disposable DB whose name contains "test". VS Code tasks (`.vscode/tasks.json`) wrap `scripts/start-local.*`, `seed-demo.*` and `stop-local.*`. `Claude outputs/` is local scratch and git-ignored.

## Rules (non-negotiable)

1. **Inspect before changing.** Small steps, one item per PR, branch from the latest `main` (`feat/…`, `fix/…`). Give simultaneous tasks separate branches and working folders. When continuing the same task on another machine, follow the [Git handoff steps](docs/handover/05-development-workflow.md#working-across-mac-and-windows).
2. **Migrations are additive only.** No dropping/renaming columns that running code reads. Rollback swaps images, not the DB. Next number: check `packages/db/drizzle/` on the latest `main` (0042 was the last one on 2026-11-30).
3. **Tenant scoping.** `organizationId` comes from the session `TenantContext`, never from client input. Foreign ids → 404.
4. **Every API route checks a permission** (`packages/core/src/rbac.ts`) and, where relevant, plan features/limits (`requireFeature`, `assertCanAdd` in `apps/web/src/lib/entitlements.ts`).
5. **Postgres is the source of truth.** Redis = pub/sub, rate limits, caches. Never query Traccar's database; use its webhook and REST API through `packages/traccar-client`.
6. **Tests with every change**: unit (`*.test.ts`), integration (`apps/web/tests/integration/*.itest.ts`) for API/DB/tenancy behaviour. Keep CI green.
7. **No production action without the owner's explicit OK**: merging, running Deploy, changing production data, tracker configs or commands, store submissions.
8. **No secrets in git.** Check `git status` and the diff before every commit. Never commit `.env*` (except `.env.example`, `.env.production.example`), anything in `Claude outputs/` (git-ignored local scratch with logins), or keys (FCM, deploy key).
9. **UI follows the approved design canvases** (board ids like A01, A09L, C22, M3, D12). Plain-language copy ("No signal", "Send to driver"). Company time zone and units. Dialogs fit 1366×768 without scrolling. Light + dark mode.
10. **Shared logic goes in `packages/core`** (pure, unit-tested) so web and mobile agree.

## Domain quick facts

- Roles: `ORG_ADMIN`, `FLEET_MANAGER`, `DISPATCHER`, `VIEWER`. Platform admins (`users.is_super_admin`) are never org members; they use audited "View as customer".
- Plans: RIO Fleet ($50/mo), RIO Broker ($100/mo), each with a Free plan; 30-day trial for new sign-ups; all limits, locks, menu layout and prices are set in Console → Plans (`plans.options`, `packages/core/src/plan-features.ts`).
- Statuses: Moving, Idling, Stopped, Power cut (trucks, under 8 V), No signal, Parked (unhooked), No GPS (stale fix). One rule: `packages/core/src/vehicle-status.ts`. Thresholds in `packages/core/src/freshness.ts` and env (`GPS_DEVICE_OFFLINE_THRESHOLD_SECONDS` 3900, `GPS_PARKED_OFFLINE_SECONDS` 16200).
- Trips: driving = ignition on OR speed ≥ 5 km/h (`TRIP_ENGINE_VERSION` 3).
- Loads follow a truck tracker first, the driver's phone as backup. Drivers accept work/load requests in the app; there is no browser driver link any more.
- Mobile uses `/api/v1/*` (rewritten to `/api/*`) with a bearer token; driver endpoints are `/api/driver-app/*`.

## Where to record things

When you finish an item or make a decision, update `docs/handover/09-open-items-and-backlog.md` (and `03-decisions-log.md` for decisions) in the same PR.
