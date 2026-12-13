# 02. Architecture

## System at a glance

```
 Teltonika FTM880 / FTM164 ─┐  TCP 5027 (Codec 8 Extended, AVL ACK)
 Kingwo NT28E ──────────────┤  TCP 5095 (upro); 5015 JT808, 5023 GT06 also open
 Demo simulator (on server) ┘  127.0.0.1:5027
            │
            ▼
   Traccar 6.15 (container) ── its own DB "traccar" (RIO never reads it)
            │  forward.type=json, Authorization: Bearer TRACCAR_WEBHOOK_SECRET, retry 1s doubling ×8
            ▼
   RIO web (Next.js 15) POST /api/webhooks/traccar
     1. verify secret (constant time), rate limit
     2. zod-validate + normalize (knots→km/h, IMEI = externalDeviceId, ignition, motion, power)
     3. drop no-fix / 0,0 records (only last_seen moves; "seen" ping published)
     4. one DB transaction: insert location_history (dedupe_key, ON CONFLICT DO NOTHING)
        → conditional upsert current_locations (only strictly newer fix; a future-dated row is always replaced)
        → device last_seen
     5. after commit: Redis publish rio:org:<id>:locations / :seen ; loads follow vehicle positions
            │
            ▼
   Redis pub/sub ──► GET /api/locations/stream (SSE, session or bearer, heartbeat, Last-Event-ID)
            │                 │
            ▼                 ▼
   Web live map (MapLibre)    Mobile app (Expo) — SSE with polling fallback

 Driver phones (RIO GPS app, driver mode) ── POST /api/driver-app/report ──► loads, driver positions
 Public pages: /track#token (shipper), /share#token (vehicle), /driver-app, /d (legacy notice)
 Website www.riogps.com ── POST /api/leads (CORS allowlist)
```

All on one DigitalOcean droplet with Docker Compose: `postgres` (16), `redis` (7), `traccar`, `web`, `worker`, `reverse-proxy` (Caddy 2, TLS). Postgres, Redis, Traccar 8082 and web 3000 listen on 127.0.0.1 only. Public ports: 22, 80, 443, 5015, 5023, 5027, 5095 (DO Cloud Firewall `rio-gps-production`).

## Stack

| Layer | Choice |
|---|---|
| Monorepo | pnpm 9.15 workspaces, Node ≥ 20 (CI and images use Node 20), TypeScript 5.6 |
| Web | Next.js 15 (App Router, route handlers), React 18, Tailwind v4, Radix UI, react-hook-form + zod, TanStack Table, sonner, lucide icons |
| Maps (web) | MapLibre GL 5 + OpenFreeMap tiles (no key) |
| DB | PostgreSQL 16, Drizzle ORM 0.45 (migrations in `packages/db/drizzle`) |
| Auth | Better Auth 1.7.6 (Drizzle adapter, DB sessions, HttpOnly cookie; plugins `twoFactor` TOTP, `bearer` for mobile) |
| Realtime | Redis pub/sub → SSE |
| GPS server | Traccar 6.15.3 |
| Email | Resend |
| SMS | Twilio (optional; without it codes go by email and links are copied) |
| PDF | pdf-lib (load paperwork packets) |
| Mobile | Expo SDK 57, React Native, expo-router, MapLibre RN 11.5 and react-native-maps (Apple Maps on iOS), expo-location / task-manager (background), expo-notifications |
| Proxy | Caddy 2 (CSP with nonce, HSTS, security headers, SSE tuning) |
| CI/CD | GitHub Actions: `ci.yml` (every PR / push to main), `deploy.yml` (manual) |

## Repository layout

```
apps/
  web/        Next.js app: UI + every API route + background schedulers (instrumentation-node.ts)
    src/app/(app)/       customer app pages (dashboard, map, vehicles, drivers, loads, trips, alerts, geofences,
                          maintenance, reports, settings, devices)
    src/app/(auth)/      login, signup, forgot/reset password, no-access
    src/app/(platform)/  platform console /admin/* (customers, trackers, sims, plans, billing, leads, drivers,
                          signup, maps, app releases, activity, settings, tracker diagnostics)
    src/app/api/         ~130 route handlers (also served under /api/v1/* for mobile)
    src/app/track|share|driver-app|d   public pages
    src/lib/             server logic (one file per domain: loads.ts, drivers.ts, plans.ts, ingest*.ts, …)
    src/components/      UI (components/app/* shared kit: list-kit, status-chip, page-tabs, charts, nav)
    tests/integration/   *.itest.ts against a real Postgres + Redis
    scripts/             create-user.ts, backfill-history.ts
  worker/     placeholder process (no queues yet; all schedulers run inside web)
  mobile/     Expo app (NOT in the pnpm workspace; own npm lockfile)
packages/
  core/       pure domain logic shared by web and mobile: rbac, plan-features, trips, activity, alerts, loads,
              freshness, phone, timezones, units, geo, gps, renewals, maintenance, schedule, channels, app-version
  db/         Drizzle schema (src/schema/*.ts), migrations (drizzle/0000…0042), migrate.ts
  traccar-client/  the ONLY place Traccar's data model appears: webhook payload schema, REST client, sendCommand
  config/     shared tsconfig and eslint base
infra/
  docker-compose.yml, docker/ (web/worker Dockerfiles, daemon.json), Caddyfile
  traccar/    traccar.xml.template, entrypoint, retention timer (30 days of Traccar positions)
  postgres/   init-databases.sh (rio + traccar DBs), register-device.sql
  backup/     pg-backup.sh + systemd timer (nightly, off-site to Spaces)
  deploy/     rio-deploy (server deploy/rollback script), install.sh, ssh-setup.sh
  host/       setup.sh (Docker daemon, swap, retention timer)
  demo-sim/   (branch feat/demo-sim, running on the server) Codec 8E simulator for the demo fleet
docs/         feature docs (LOADS, PLATFORM, REPORTS, OPERATIONS, DEPLOYMENT, DISASTER_RECOVERY, …) and docs/handover/
scripts/      start-local / stop-local / seed-demo (.sh for macOS, .ps1 for Windows), load-env, restore-db
```

## Multi-tenancy and access

- Every customer table has `organization_id` (directly or through a device or vehicle).
- `TenantContext` (from the session) carries organization, role, permissions, modules and `lockedFeatures`. Every repository function takes it and filters by organization. Foreign ids answer 404.
- Permissions are a fixed list in `packages/core/src/rbac.ts` (`ROLE_PERMISSIONS` per role). Plan features remove permissions through `FEATURE_PERMISSIONS` in `plan-features.ts`.
- Platform admins (`users.is_super_admin`) are not members of customers. "View as customer" is audited.
- Customer status: active, **suspended** (no sign-in, alerts, emails or public links; positions still stored), **archived** (also stops storing positions and billing). Soft delete only.
- Audit log (`audit_logs`) for security and admin actions (sign-in steps, member changes, device moves, tracker commands, driver accepted an outside load, …).
- CSRF: same-origin checks (`assertSameOrigin`); bearer requests must carry no Origin, Cookie or Referer.
- Rate limits in Redis (fail open with a log) and a `rate_limits` table.

## Data model (main tables)

| Area | Tables |
|---|---|
| Identity | `users`, `accounts`, `sessions`, `verifications`, `two_factors`, `memberships`, `organizations`, `audit_logs`, `phone_codes` |
| Devices | `gps_providers`, `gps_devices` (IMEI unique; organization nullable = stock), `device_assignments` (vehicle or trailer, one open per device), `sim_cards` |
| Positions | `current_locations` (one per device), `location_history` (numeric(10,7) coords, dedupe_key unique), `device_daily_stats` + `daily_stats_state` (derived, rebuildable) |
| Fleet | `vehicles` (type, plate, VIN, details), `vehicle_groups`, `vehicle_group_members`, `drivers`, `driver_assignments`, `driver_documents` (0042) |
| Alerts | `geofences`, `alert_rules`, `alert_rule_state`, `alert_events`, `push_devices` (quiet hours) |
| Maintenance | `maintenance_items`, `maintenance_records`, `renewal_reminders` |
| Reports | `report_schedules` |
| Sharing | `share_links` (SHA-256 of token only) |
| Loads | `loads`, `load_events`, `load_pings`, `load_documents`, `paperwork_settings` |
| Driver app | `driver_app_sessions`, `driver_app_status`, `driver_invites` |
| Plans / billing | `plans`, `subscriptions`, `billable_trackers`, `billable_loads`, `invoices` |
| Platform | `platform_settings`, `leads`, `app_releases` |

Migrations: `0000_plain_slyde` … `0042_driver_documents_plan_fixes`. The list with dates is in [04](04-timeline-and-releases.md#migrations).

## How the main features work

### Live positions and status
- Statuses: **Moving**, **Idling** (ignition on, still), **Stopped**, **Power cut** (trucks), **No signal** (was "Offline"), plus **Parked (unhooked)** for silent trailers and **No GPS** when the latest fix is stale but the tracker still reports.
- Freshness rules in `packages/core/src/freshness.ts`: a fix older than `GPS_DEVICE_OFFLINE_THRESHOLD_SECONDS` (3900 s) is stale. A parked vehicle is flagged only after `GPS_PARKED_OFFLINE_SECONDS` (16200 s = 4 h 30 min, because parked trackers sleep and report every 4 h). Driving and silent for 15 min → No signal.
- Power: `externalPowerV` from Teltonika IO 800 / 66 or Traccar `power`, stored with the current location (reports without a position, sent by sleeping trackers, update only this value). **Power cut** (since 2026-12-09) is a status of its own for trucks: vehicle voltage under 8 V (`POWER_CUT_VOLTS`) while standing, and kept after the tracker falls silent, because its battery ran out. "No signal" is left for a truck that stops reporting while it still had power (dead zone, tracker or SIM fault). Trailers at 0 V are just unhooked. Console diagnostics: under 8 V problem, 8–11.8 V "Truck battery low". One rule for every screen: `packages/core/src/vehicle-status.ts` (`vehicleLiveState`); the Vehicles list repeats it in SQL (`lib/fleet-list.ts`) and `fleet-list.itest.ts` checks they agree.
- The web map glides markers between reported points (queued linear motion at the recorded pace). Icon styles: photo pin (default), Live 3D, pin, circle, square; company default in `organizations.map_prefs`, personal override in the browser.
- On the live web map, Live 3D uses WebGL2 vehicle meshes over the visible MapLibre symbols. MapLibre owns positioning, clustering, labels and pointer interaction. The 3D view also enables the models temporarily for other marker styles. The browser uses the directional images if WebGL2 is unavailable. The models turn between reported fixes and do not snap the route to a road.
- Map settings stores explicit browser overrides for icon size, labels, groups of nearby markers, shortcuts, auto-follow and zones. Other choices inherit the company defaults. Above 60 vehicles, enabled clusters stay together through zoom 14. Individual markers start as dots, then show icons from zoom 12 and labels from zoom 14. Selecting a vehicle opens above the cluster threshold. Nearby shows up to four off-screen vehicles on request.

### Trips and reports
- `packages/core/src/trips.ts` (`TRIP_ENGINE_VERSION` 3): a point counts as driving when ignition is on **or** speed ≥ 5 km/h. A trip needs ≥ 200 m and ≥ 5 km/h. Stops ≥ 5 min; gaps of 20 min split trips.
- `activity.ts`: stops, idling, speeding, mileage per local day. Reports: Trips, Stops, Idling, Speeding, Mileage, CSV, emailed on a schedule.
- `device_daily_stats` is rebuilt every 10 min from new history rows (watermark) and on time-zone change; dashboards read it.
- Long history ranges over 20,000 points return a simplified line of real points.

### Alerts
Rule types: speeding, device offline, geofence enter/exit, ignition on/off, plus load alerts (late, no signal, paused, arrived, delivered). Delivered by email (Resend) and push (Expo), with per-phone quiet hours. Scheduler in web (`startAlertScheduler`).

### Loads
- Statuses: invited → tracking → at_pickup → in_transit → at_delivery → delivered (also cancelled, declined). Arrival radius 250 m–5 km; exit at 1.2× radius; fixes worse than 500 m are ignored for status.
- Followed by a **truck tracker** (vehicle mode) or the **driver's phone** (driver app). Truck tracker first, phone as backup.
- ETA: road distance (Geoapify when `RIO_GEOAPIFY_KEY` is set, else straight line × 1.3) at 80 km/h; late > 15 min after appointment. No ETA when the last ping is older than 12 h or more than 6,000 km away.
- Shipper link `/track#token` shows status, ETA, appointments and last position, never the driver's name or phone.
- Paperwork: per-company list (BOL, seal photo, POD, …) each Off / Optional / Required; driver scans in the app; files in Docker volume `documents-data` (`/data/documents`, in the nightly backup); PDF packet emailed on delivery; reminders to the driver. Missing paperwork never blocks a load.
- Billing counts a load once when tracking starts (`billable_loads`).

### Drivers (driver-first model, 26 Nov)
- A driver owns their account (phone + 6-digit code; email code until Twilio works). One `drivers` row per company, linked by phone number.
- Carrier adds a driver → **work request** → driver accepts → carrier sees the driver's location whenever the driver is signed in. No on-duty switch.
- Broker sends a load to a phone → **load request** → driver accepts → broker sees that load only, until delivered.
- Independent drivers live in a hidden organization `rio-gps-drivers` (`app_link = self`).
- `drivers.app_link`: pending / active / declined / left / self.
- The browser driver link was removed; `/d` now says "Your load is in the RIO GPS app".
- Driver lookup on New load says whether a number is on the app (full name only if the company has worked with the driver). Rate-limited.

### Plans and entitlements
- `packages/core/src/plan-features.ts`: FEATURES, FEATURE_GROUPS, LIMITS, FEATURE_PERMISSIONS, `DEFAULT_MENU_LAYOUT`.
- `apps/web/src/lib/entitlements.ts`: `assertCanAdd` (403 `LIMIT_REACHED`), `requireFeature` (`FEATURE_LOCKED`), `historyStartLimit`.
- Side menu per plan (Top / More / Off, Lock / Hide) stored in `plans.options.menuLayout`; built by `buildNav`.
- Trials: `subscriptions.trial_ends_at`; an expired trial ends on the next request and drops to the plan's Free version.

### Platform console
Overview, Customers (current / suspended / archived), Trackers (stock → assign → move → return → retire; history stays with the customer it was recorded for), SIM cards (Hologram sync, usage and cost), Plans (cards, matrix, side menu, trial), Usage & billing, Leads (stages New → Contacted → Demo booked → Trial → Won / Lost, notes), All drivers, Sign-up & upgrades, Maps & addresses, Mobile app releases (latest / required version), Activity log.

### Tracker diagnostics (`/admin/trackers/<id>`)
Verdict and health checks (connection, GPS, power, battery, signal), hourly timeline, raw recent reports from Traccar, and **Ask the tracker**: allowlisted Teltonika commands over Traccar (getgps, getinfo, getstatus, battery, getver, getio, getparam settings check against the standard config, getrecord, web_connect to install a FOTA task now, cpureset with confirm). Max 10 commands per tracker per minute; audited. The live ingest path is not touched.

### Schedulers (run inside the web process)
`startAlertScheduler`, `startLoadScheduler` (60 s, advisory lock), `startReportScheduler`, `startMaintenanceScheduler` (also renewals), `startDailyStatsScheduler` (10 min), `startHologramSyncScheduler`, `startUsageScheduler`, `startPaperworkScheduler`. One web instance is assumed; passes are idempotent.

### Mobile API
The app calls `/api/v1/*` (rewritten to `/api/*`, except auth which uses `/api/auth/*`) with a bearer token from Better Auth (`set-auth-token` header). Driver endpoints are under `/api/driver-app/*` (requests, loads, paperwork, report, me, stats, companies/:id/leave, push, phone start/verify, invite, signout). Old app versions are gated by `app_releases` (426 → "Update required").

### Addresses
Reverse geocoding on the server (`lib/reverse-geocode.ts`, cached 30 days at ~11 m) through Nominatim by default; Geoapify or Google when their keys are set (Console → Maps & addresses). Type-ahead address suggestions need Geoapify.

## Environment variables (names only)

Required: `RIO_DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET`, `AUTH_URL`, `TRACCAR_WEBHOOK_SECRET`. Traccar REST: `TRACCAR_API_URL`, `TRACCAR_API_USER`, `TRACCAR_API_PASSWORD`. Optional: `AUTH_ALIAS_URLS`, `RIO_DOMAIN`, `RIO_DOMAIN_ALIASES`, `PUBLIC_SITE_ORIGINS`, `RESEND_API_KEY`, `EMAIL_FROM`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `HOLOGRAM_API_KEY`, `HOLOGRAM_ORG_ID`, `HOLOGRAM_PRICE_PER_SIM_CENTS`, `HOLOGRAM_PRICE_PER_MB_CENTS`, `RIO_GEOAPIFY_KEY`, `RIO_GOOGLE_MAPS_KEY`, `DOCUMENTS_DIR`, `GPS_DEVICE_OFFLINE_THRESHOLD_SECONDS`, `GPS_PARKED_OFFLINE_SECONDS`, `MAX_HISTORY_RANGE_DAYS`, `SSE_*`, `ALERTS_SCHEDULER_ENABLED`. Templates: `.env.example`, `.env.production.example`. Validation at start-up in `apps/web/src/lib/env.ts`.

## Known technical debt

- The worker container is still a placeholder; schedulers live in web (single-instance assumption).
- Docker images copy the whole repo with dev dependencies (web ~3 GB). A Next standalone production stage would shrink them.
- No staging server.
- No Postgres row-level security (tenant isolation is in the repository layer and tested).
- Kingwo NT28E history rows recorded before PR #75 are 8 h ahead (device sends UTC+8 labelled UTC).
- Trips for the FTM880 before 2026-09-24 18:10 have no `vehicle_id` (backfill needs owner approval).
