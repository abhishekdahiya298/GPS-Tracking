# apps/web: Next.js app (UI + API + schedulers)

Root rules in `/CLAUDE.md` apply. Architecture: `docs/handover/02-architecture.md`.

## Where things are

- `src/app/(app)/*` customer pages, `(auth)/*` sign-in/sign-up, `(platform)/admin/*` platform console (super admins only), public pages `track/`, `share/`, `driver-app/`, `d/`.
- `src/app/api/**/route.ts` route handlers. Mobile calls them as `/api/v1/*` (rewrite in `next.config.mjs`; auth stays at `/api/auth/*`).
- `src/lib/*.ts` server logic, one file per domain (`loads.ts`, `drivers.ts`, `driver-app.ts`, `plans.ts`, `entitlements.ts`, `ingest*.ts`, `tracker-diagnostics*.ts`, `paperwork.ts`, …). Files ending `-model.ts` are pure and unit-tested.
- `src/components/app/*` shared UI kit: `list-kit.tsx` (FilterTiles, IconCell, RowActions), `status-chip.tsx`, `page-tabs.tsx`, `plan/plan-ui.tsx`, `charts.tsx` (dependency-free), nav config.
- `src/instrumentation-node.ts` starts the schedulers (alerts, loads, reports, maintenance, daily stats, Hologram sync, usage, paperwork). One web instance is assumed.
- `tests/integration/*.itest.ts` real Postgres + Redis (`TEST_DATABASE_URL`, `TEST_REDIS_URL`; DB name must contain "test").
- `scripts/create-user.ts` (`pnpm --filter @rio-gps/web admin:create-user --email … --org … | --super-admin`), `scripts/backfill-history.ts`.

## Route handler pattern

```ts
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);                         // all writes (CSRF); bearer requests pass with no Origin/Cookie/Referer
    const ctx = await requireTenantContext(request);   // organization from the session, never from input
    requirePermission(ctx, "vehicles.update");         // packages/core rbac
    // plan rules where relevant (lib/entitlements.ts):
    //   requireFeature(ctx, "reports")  → FEATURE_LOCKED
    //   await assertCanAdd(ctx.organizationId, "vehicles")  → 403 LIMIT_REACHED (limits: vehicles, drivers, members, trackers, loadsPerMonth)
    const input = parseOrThrow(Schema, await readJson(request));  // zod
    const result = await doThing(ctx, input, requestMeta(request)); // lib/*, tenant-scoped, audited if sensitive
    return NextResponse.json({ result }, { status: 201 });
  } catch (err) {
    return errorResponse(err, { route: "thing.create" });   // shared error codes + plain sentences
  }
}
```

Platform console routes use `lib/admin-guard.ts` / `lib/admin-route.ts` (`platformWrite`) and are super-admin only.

## Rules specific to web

- Every new API needs an integration test covering: happy path, missing permission (403), other organization's id (404), and plan lock/limit if it applies.
- Public endpoints (`/api/share/view`, `/api/track/*`, `/api/leads`, sign-up) are rate-limited and return identical answers for unknown/expired tokens. Tokens are hashed (SHA-256) in the DB and travel in the URL fragment or POST body, never in a request URL.
- Ingest (`/api/webhooks/traccar`, `lib/ingest*.ts`) is the hottest path. Don't add slow work there; keep it one transaction, publish to Redis after commit, keep no-fix and backlog handling as is (see `ingest-history.itest.ts`).
- Times: store UTC; render in the effective zone (user override → organization). Units per organization.
- UI: plain words, status colours from `status-chip.tsx` STATUS_THEME, dialogs over lists (no page jumps), forms fit 1366×768, light and dark mode, `prefers-reduced-motion` respected. CSP uses a nonce (`lib/csp.ts`); no inline scripts without it.
- Addresses: `lib/reverse-geocode.ts` (cached); road distance `lib/road-distance.ts` (Geoapify when `RIO_GEOAPIFY_KEY` is set).
- Local-only helpers: `seed-demo-plans.mjs` (VS Code task "Load demo data") and `reset-local-password.mjs` refuse non-localhost databases and write their logins to the git-ignored `Claude outputs/`. Never point them at production.
