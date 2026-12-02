# RIO GPS: handover, start here

Last updated: 2026-12-01. Written for a new developer, Codex, or another AI model that will keep building this project.

Read the documents in this order:

| # | Document | What it covers |
|---|---|---|
| 00 | **START-HERE** (this file) | What RIO GPS is, where things live, the rules |
| 01 | [Product and business](01-product-and-business.md) | Company, customers, plans and prices, domains, accounts |
| 02 | [Architecture](02-architecture.md) | System diagram, stack, repo layout, data model, how each feature works |
| 03 | [Decisions log](03-decisions-log.md) | Every owner and technical decision, with date and reason |
| 04 | [Timeline and releases](04-timeline-and-releases.md) | Phases, PRs, deploys and migrations from day 1 |
| 05 | [Development workflow](05-development-workflow.md) | Local setup, tests, branches, CI, deploy, mobile builds |
| 06 | [Operations runbook](06-operations-runbook.md) | Production server, backups, deploy and rollback, Traccar, monitoring |
| 07 | [Hardware and trackers](07-hardware-and-trackers.md) | Tracker models, config files, FOTA, SIMs, the installed fleet |
| 08 | [Mobile app](08-mobile-app.md) | Expo app: structure, versions, store status, builds |
| 09 | [Open items and backlog](09-open-items-and-backlog.md) | What is unfinished, what is next, who must act |
| 10 | [Glossary and doc index](10-glossary-and-doc-index.md) | Terms, and the status of every older project doc |

For day-to-day development, use the [feature development guide](11-feature-development.md) to find the docs, code and tests for your task.

The repo also has these files at `CLAUDE.md`, `AGENTS.md` (for Codex), and `CLAUDE.md` in `apps/web`, `apps/mobile`, `packages/core`, `packages/db` and `infra`. They hold the short rules an agent needs while editing code. This handover set holds the history and the reasons.

---

## What RIO GPS is

RIO GPS is a multi-tenant SaaS for **GPS fleet tracking and load tracking** in Canada and the US.

- **Carriers (fleets)** see their trucks and trailers live on a map. Each truck or trailer has a Teltonika or Kingwo GPS tracker. They also get trip history, reports, alerts and zones, maintenance, drivers, and loads for their own drivers.
- **Brokers** track loads with any driver's phone (the RIO GPS driver app) or with a carrier's tracker. They send shipper tracking links and collect paperwork (BOL, POD).
- **Drivers** use the free RIO GPS phone app. They accept work requests from carriers and load requests from brokers, share location while signed in, and scan paperwork.
- **The platform owner (RIO GPS INC.)** runs everything from a platform console: customers, trackers, SIM cards, plans and billing, leads, and tracker diagnostics.

Owner and business: **RIO GPS INC.**, Brampton, Ontario (CBCA corp. 1756384-1). The developer and repo owner is Abhishek Dahiya (GitHub `abhishekdahiya298`). Deepak Kumar (1st VP) is the company signatory on store, Twilio and Microsoft accounts.

## Where everything lives

| Thing | Where |
|---|---|
| App code | GitHub `abhishekdahiya298/GPS-Tracking` (private), branch `main` |
| Public website | GitHub `abhishekdahiya298/rio-website` (Next.js static, Vercel) → https://www.riogps.com |
| Web app (production) | https://app.riogps.com (old alias https://gps.riocaliforniainc.com still works) |
| Tracker endpoint | `tracker.riogps.com` (TCP 5027 Teltonika; 5015 / 5023 / 5095 Kingwo) |
| Server | DigitalOcean droplet `GPS-TRACKER` (id 600726719, NYC1, 142.93.200.222), app in `/opt/rio-gps` |
| Backups | Nightly + before every deploy, encrypted, off-site to DO Spaces bucket `rio-gps-backups-rc26` |
| Mobile app | `apps/mobile` (Expo). iOS and Android, bundle id `com.riogps.app`. EAS project `rio-gps` (Expo account `abhidahiya77`) |
| Designs | Web canvas https://claude.ai/artifact/PM21ByRuX73w7yJpKEDxuU and mobile canvas https://claude.ai/artifact/JSTj1HGQ9UzYWJewc5Etcd. Board ids like A01, A09L, C22, M3, D12 refer to these |
| Owner's laptop clone | macOS `/Users/abhishek/Projects/rio/GPS-Tracking` (earlier Windows `C:\projects\GPS-Tracking`) |
| Project notes | The claude.ai project "GPS TRACKING" (`claude/*.md` dated logs; this `handover/` set) |

## Current state (2026-12-01)

- **Production is live and stable.** Last deploys: PR #88 / #89 (plans v2, trial, driver documents; migrations 0041 and 0042) on 30 Nov, and PR #90 (diagnostics wording) on 30 Nov, Deploy #57. PR #91 (Cameras page "locked" note) was merged to `main` on 1 Dec (`e45aa89`).
- **The laptop clone is on branch `test/all-in-one`**, not `main`. Run `git checkout main && git pull` before starting work. (The laptop's git remote is SSH; from the Claude workspace only HTTPS reaches GitHub.)
- **Real customers:** Rio Panjeta Trucking (the owner's own carrier, about 9 trackers in trucks and trailers) plus a few onboarded carriers whose trackers are not installed yet. Demo companies exist for store review and sales.
- **Mobile:** iOS 1.0.0 is live (Canada, US, India). iOS 2.1.0 was submitted 16 Nov. Android 1.1.0 was sent to Play production review on 11 Nov. Code is at 2.3.0 (driver mode, requests, paperwork) and needs a new EAS build.
- **Plans for sale:** RIO Fleet ($50/month) and RIO Broker ($100/month), each with a Free plan. New companies get a 30-day trial. Prices are hidden from customers.

The full open list is in [09](09-open-items-and-backlog.md).

## The rules (follow these on every change)

These rules came out of three months of work with the owner. They are not optional.

1. **Inspect before you change.** Read the code and the relevant doc first. Small steps, one PR per item.
2. **Migrations are additive only.** New tables, new nullable columns, new defaults. Never drop or rename a column that running code reads. Old code must still run against the new schema, because rollback swaps the image, not the database.
3. **Every query is tenant-scoped.** `organizationId` comes from the session (`TenantContext`), never from the request body, query or headers. Foreign ids answer 404.
4. **Every API checks a permission** (`packages/core/src/rbac.ts`) and, where relevant, the plan feature (`requireFeature`, `assertCanAdd`).
5. **PostgreSQL is the truth.** Redis is only for pub/sub, rate limits and caches. Traccar is only reached through its webhook and REST API; RIO never reads Traccar's database.
6. **Tests with every change:** `pnpm typecheck`, `pnpm lint`, unit tests, integration tests (disposable DB), and `next build`. CI runs the same on every PR.
7. **Nothing reaches production without the owner saying so.** The owner merges PRs and runs GitHub Actions → Deploy.
8. **No secrets in git.** Check `git status` and the diff before each commit. A real Resend key once got into `.env.example` and was caught before the push. Never commit `.env*` (except the two `.example` files) or anything in the `Claude outputs/` folder (git-ignored; it holds local logins and scratch).
9. **Design first, then build.** UI work follows the canvas boards. The owner approves the design, then it is built.
10. **Plain words in the UI.** Short sentences, no jargon (for example "No signal", not "Offline"; "Send to driver", not "Driver link"). Times are in the company's time zone. Units are per company (default miles and mph).
11. **Device configs are risky.** A bad tracker config can silence a truck. Test one unit first, then the group. See [07](07-hardware-and-trackers.md).
