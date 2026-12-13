# 05. Development workflow

## First-time setup (web, worker, packages)

Requirements: Node 20+ (CI uses 20), pnpm 9.15 (`corepack enable`), Docker Desktop, git.

```bash
git clone git@github.com:abhishekdahiya298/GPS-Tracking.git
cd GPS-Tracking
git checkout main && git pull
corepack enable
pnpm install
cp .env.example .env        # fill in local values; never commit it
```

Fill at least: `RIO_DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET` (`openssl rand -base64 32`), `AUTH_URL=http://localhost:3000`, `TRACCAR_WEBHOOK_SECRET`, Postgres passwords. If 5432/6379 are taken, set `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT` and the URL ports.

### Start locally

> `scripts/start-local.*`, `stop-local.*`, `seed-demo.*`, `load-env.*`, `restore-db.sh`, `.vscode/tasks.json`, `apps/web/seed-demo-plans.mjs` and `apps/web/reset-local-password.mjs` were committed on 2026-12-02 (branch `docs/handover-and-agent-guides`). They contain no secrets; the seed and reset scripts refuse to run against a non-localhost database. `Claude outputs/` (local scratch, logins files) stays out of git via `.gitignore`. Two one-off helpers stay local and uncommitted: `apps/web/check-local-db.mjs` and `apps/web/load-local-sample-data.mjs`.

The one-step way (macOS): open the folder in VS Code and press **Cmd/Ctrl + Shift + B** (task "RIO GPS: Start local" → `scripts/start-local.sh`, or `.ps1` on Windows). It loads `.env`, starts Docker infra, waits for Postgres, installs, migrates and runs the web app. Docker Desktop must be running (the script tries to open it).

By hand:

```bash
docker compose -f infra/docker-compose.yml up -d postgres redis traccar
pnpm db:migrate
pnpm dev:web          # http://localhost:3000
```

Create a user: `pnpm --filter @rio-gps/web admin:create-user` (add `--super-admin` for a platform admin with no organization).

Demo data for every plan (local only): VS Code task "RIO GPS: Load demo data (all plans)" (`scripts/seed-demo.sh` → `apps/web/seed-demo-plans.mjs`). It refuses to run unless `RIO_DATABASE_URL` points at localhost. Logins go to `Claude outputs/demo-logins.txt` (created if missing; git-ignored); local demo password `Demo@2026`. Never commit anything from `Claude outputs/`. Reset a local password: `cd apps/web && node --env-file=../../.env reset-local-password.mjs <email>` (writes `Claude outputs/local-login.txt`).

Stop: VS Code task "RIO GPS: Stop Docker infra" or `scripts/stop-local.sh`.

## Checks (run before every push; CI runs the same)

```bash
pnpm typecheck
pnpm lint
pnpm test                                   # unit tests (core, web, traccar-client)
cd apps/web && TEST_DATABASE_URL=postgres://…/rio_test TEST_REDIS_URL=redis://localhost:6379 \
  pnpm test:integration                     # DB name must contain "test"; it is migrated and truncated
pnpm --filter @rio-gps/web build            # next build
```

Test counts at the last release (Nov 30): web unit 165, core 131, integration 363. A change that lowers these without a reason is a red flag.

Where tests go:
- Pure logic → `packages/core/src/*.test.ts` (vitest).
- Web helpers → `apps/web/src/lib/*.test.ts`.
- API and DB behaviour, tenancy, permissions → `apps/web/tests/integration/*.itest.ts`.
- Mobile → `apps/mobile/src/**/*.test.ts`.

## Working across Mac and Windows

Use a local Git clone on each machine. Open the task folder in VS Code, Antigravity, Claude or Codex. The branch follows the task and the same branch can travel between machines through GitHub. Keep `.env`, Docker data and dependencies local to each machine.

**Start a new task** from a clean working folder. Use a descriptive branch name. The commands below work in a Mac terminal and Windows PowerShell.

```sh
git status --short --branch
git fetch origin
git switch -c feat/tracker-health origin/main
```

For simultaneous tasks on one machine, give the second editor or agent its own working folder. For example, after fetching, run `git worktree add -b fix/billing-label ../GPS-Tracking-billing origin/main` and open that folder in the second editor. Worktrees share Git history. By default the app also shares port 3000 and the local Docker project, so run one local app stack at a time unless you intentionally isolate its ports and database.

**Hand off the same task.** Finish editing on the first machine, inspect `git diff`, stage only the intended paths, review `git diff --cached`, commit and run `git push -u origin HEAD`. Give the next person or agent the branch name, short commit SHA (`git rev-parse --short HEAD`), checks run and next step. Uncommitted edits and stashes stay on the first machine.

On the receiving machine, start with a clean working folder:

```sh
git fetch origin
git switch feat/tracker-health
git pull --ff-only
git status --short --branch
```

If both machines have commits and the fast-forward fails, keep both histories. Fetch, inspect `git log --oneline --left-right HEAD...@{upstream}` (quote the revision expression in PowerShell), then resolve overlaps on the feature branch and test before pushing. For simultaneous changes to the same migration or lockfile, agree which PR lands first and regenerate the dependent change against updated main.

**Line endings.** Git applies `.gitattributes` on checkout. Source files and Unix scripts use LF on both systems. Windows batch files use CRLF. Leave each machine's global Git settings alone. Existing modified files need individual diff review before a checkout refresh. Use the normal feature PR and owner release process below.

## Branches, PRs and releases

1. Branch from the latest `main`: `feat/<thing>`, `fix/<thing>`, `docs/<thing>`.
2. One item per PR. Write the PR description in plain words: what changed, migrations, how it was tested, anything the owner must do.
3. CI must be green.
4. **The owner merges** and runs **Actions → Deploy → Run workflow (main, "deploy")**. It takes about 14 minutes: access check, CI, image build, server deploy with backup, migration, health check, automatic rollback on failure.
5. After a deploy, check https://app.riogps.com/api/health/ready and the changed pages (use "View as customer" from the console for customer screens).

Stacked PRs are fine for big work (the Nov 29 steps 3.1–3.6 were stacked, then merged as one PR #83).

### One working folder (from 2026-12-13)

- Keep **one** project folder per computer (`~/Projects/rio/GPS-Tracking`), and start every change from the latest `main`: `git fetch && git switch -c feat/<thing> origin/main`. Commit often to that branch, open the PR, merge, then `git switch --detach origin/main` (or pull) before the next change. A branch lives hours or a few days, not a week.
- **Never leave work uncommitted for long.** If you must switch, commit to the branch ("WIP" is fine) or stash. On 2026-12-13 a week of uncommitted work on an old branch nearly undid newer work on `main` when it was copied into a branch; it is kept on `backup/local-work-2026-12-13`.
- A **second folder** (git worktree) only while two things truly run at once, and remove it after. Codex keeps its own copies under `~/.codex/worktrees/`; `main` can be checked out in only one of them, so the project folder sits on `origin/main` detached between changes.
- Store-build launch configs (iPhone TestFlight, Android .aab) run in the project folder and **stop unless it is clean and exactly on `origin/main`**, so a store build is always what was merged. `.vscode/launch.json` is excluded locally (`.git/info/exclude`), so the configs survive branch switches.

## Coding conventions

- TypeScript strict. Zod for every input. Server-only modules import `server-only`.
- Business logic that web and mobile share goes in `packages/core` (pure, no I/O, unit-tested).
- Route handlers: get the `TenantContext`, check the permission, check plan features/limits, call a `lib/*` function, return typed JSON. Errors use the shared error codes (`VALIDATION_ERROR`, `NOT_FOUND`, `LIMIT_REACHED`, `FEATURE_LOCKED`, …) with plain sentences (`lib/validation-message.ts`).
- Migrations: edit `packages/db/src/schema/*.ts`, run `pnpm db:generate`, read the SQL, keep it additive, give it a clear name, add a backfill only if it is safe and idempotent. Migrations run automatically during Deploy.
- UI: reuse `components/app/*` (list-kit, status-chip, page-tabs, plan-ui, charts). Dialogs over lists rather than page jumps; forms fit 1366×768 without scrolling (960 px forms, 480 px confirms). Light and dark mode. Respect `prefers-reduced-motion`.
- Copy: short plain sentences; company time zone and units; "No signal", "Send to driver", "Waiting for the driver to accept".
- Never log secrets, tokens or full share/load tokens. Tokens are stored as SHA-256.

## Mobile app workflow

```bash
cd apps/mobile
npm ci                       # never npm install (it rewrites the lockfile)
npm run typecheck && npm run lint && npm test
npx expo start               # dev; the map needs a development build, not Expo Go
EXPO_PUBLIC_API_URL=http://<laptop-ip>:3000 npx expo start   # point at a local server
```

Store builds run on Expo's servers (no Mac needed):

```bash
npx eas-cli build -p ios --profile production --auto-submit
npx eas-cli build -p android --profile production --auto-submit
```

- Version in `app.json` (`expo.version`); build numbers auto-increment on EAS (`appVersionSource: remote`).
- A new native module means a new store build (no over-the-air update).
- Expo login: account `abhidahiya77`, use password login (email-code login fails for this account).
- EAS free plan has a limited number of iOS builds per month; don't waste them.
- After a store version is live, set Latest (and Required only when old versions must stop) in Console → Mobile app.

## Website workflow

Separate repo `rio-website`. Next.js static, Tailwind v4. Push to its `main` → Vercel deploys. Keep claims honest (no features that aren't built).

## Working with AI agents in this repo

- Agents read `CLAUDE.md` / `AGENTS.md` at the root and in each package.
- Agents must not merge, deploy, change production data, type passwords, or change tracker configs without the owner's explicit go-ahead in chat.
- When the owner's laptop is the only machine with GitHub credentials, the agent prepares the branch and the owner pushes.
- Record any decision or finding worth keeping as a dated note in the claude.ai project (`claude/<topic>-<date>.md`) and update [09](09-open-items-and-backlog.md) when an item closes.
