# AGENTS.md (Codex and other coding agents)

This repo's agent instructions live in `CLAUDE.md` files. They apply to every agent, not only Claude. Read them before editing:

1. `CLAUDE.md` (root): layout, commands, the non-negotiable rules.
2. The `CLAUDE.md` in the package you are changing: `apps/web`, `apps/mobile`, `packages/core`, `packages/db`, `infra`.
3. `docs/handover/00-START-HERE.md` and the numbered handover docs for history, decisions, architecture and open work.

Before editing, use the [feature development guide](docs/handover/11-feature-development.md) to select the relevant docs, implementation and tests. Follow its handoff steps when the task changes hands.

## The rules in one screen

- Branch from the latest `main`. One item per PR. Keep CI green: `pnpm typecheck && pnpm lint && pnpm test`, integration tests in `apps/web` (`pnpm test:integration` with a disposable `TEST_DATABASE_URL` whose name contains "test" and `TEST_REDIS_URL`), and `pnpm --filter @rio-gps/web build`.
- Migrations in `packages/db/drizzle` are **additive only**.
- Every query is tenant-scoped through `TenantContext` from the session; never trust an organization id from the client. Foreign ids return 404.
- Every API route: `assertSameOrigin` for writes → `requireTenantContext` → `requirePermission` → plan checks (`requireFeature`, `assertCanAdd`) → zod input → `lib/*` → `errorResponse` on error.
- Shared logic (status, trips, phone, loads ETA, plan features, RBAC) goes in `packages/core`, pure and unit-tested.
- `apps/mobile` is outside the pnpm workspace: `cd apps/mobile && npm ci && npm run typecheck && npm run lint && npm test`.
- Never commit secrets, `.env*` (except the two example files) or anything in `Claude outputs/` (git-ignored).
- Do not merge, deploy, touch production data, send tracker commands or change tracker configs. The owner does those after reviewing the PR.
- Plain-language UI copy; follow the approved design boards referenced in the issue or PR.
- When you close an item or make a decision, update `docs/handover/09-open-items-and-backlog.md` / `03-decisions-log.md` in the same PR.
