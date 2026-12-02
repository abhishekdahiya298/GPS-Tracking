# 09. Open items and backlog (as of 2026-12-01)

Update this file when an item closes. "Owner" items need someone with the accounts, money or legal authority; a developer cannot do them.

## Do first

| # | Item | Who | Notes |
|---|---|---|---|
| 1 | Switch the laptop to `main` and pull | Dev | Laptop is on `test/all-in-one` |
| 1b | Review and merge the PR from branch `docs/handover-and-agent-guides` (handover docs, CLAUDE.md / AGENTS.md, README, local dev scripts, `.vscode/tasks.json`, seed/reset helpers, `Claude outputs/` added to `.gitignore`). Docs and scripts only: no app code, no migration, no Deploy needed | Owner | Pushed 2026-12-02 |
| 2 | Production check of PR #89 / #90: menu locks in place, Cameras lock, 2-plan Settings page, driver documents, trip history, diagnostics wording | Dev + owner | Not checked after deploy |
| 3 | Put **RIO GPS Demo** back on RIO Fleet (Console → Customers → RIO GPS Demo → Plan) | Owner | Left on RIO Fleet Free after a test on Nov 30; App Review uses this account |
| 4 | Check invoice drafts: companies moved to RIO Fleet / Broker now carry $50 / $100 | Owner | Migration 0041 |
| 5 | Mobile **2.3.0** EAS builds (iOS + Android), test driver mode + paperwork on real phones, update store privacy for background location | Owner + dev | See [08](08-mobile-app.md) |
| 6 | Trailer 203 GNSS failure: swap the unit (choose a real spare; 6307 is registered to BROTHERHOOD), RMA with Teltonika ticket 647138 | Owner | |
| 7 | Truck 205 battery 8.3 V and Truck 203 power 5.7 V | Owner / mechanic | |

## Configuration the owner must set

- **Twilio:** when toll-free verification is approved, add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM=+18778522108` to `/opt/rio-gps/.env`, restart web + worker. Turns on SMS codes and texted invites.
- **`RIO_GEOAPIFY_KEY`** on the server: road distances, ETA, type-ahead address suggestions, better addresses. Without it, street type-ahead uses OpenStreetMap Photon (fair use, fine for low volume) and rows show the nearest town from our own list (A50).
- Console → Sign-up & upgrades: phone, WhatsApp and email shown on every lock screen.
- Console → Plans: broker load allowance and per-load price when decided; review Free plan limits.
- Console → Maps & addresses: default map icons (Photo pin).
- Microsoft DKIM for riogps.com. Bing Webmaster Tools. Google Business Profile.
- Legal review of privacy policy, terms and SMS terms; driver consent wording for background location.
- Apple: organization conversion (case 30000008736187); change the demo account password; add abhishekdahiya298@gmail.com in App Store Connect / TestFlight.
- Buy DO Spaces for paperwork documents (move off the Docker volume).
- Choose a payment provider (Stripe vs Helcim + Rotessa) for autopay.
- Optional: staging server; GitHub branch protection + required reviewers on `production`.

## Product backlog (built in design, not in code)

- **A36 broker → carrier requests** (RIO-to-RIO: broker requests a carrier by company code; carrier accepts and picks truck + driver).
- ELD connections (Motive, Samsara) as a location source for brokers.
- Carrier-visible feed "your driver took an outside load" (today only an audit entry).
- Driver ↔ dispatch messages (D11); driver photo, emergency contact.
- Location-off and low-battery alerts to carriers; load-assigned push.
- Cameras (dash cams): menu item exists, locked; integration not chosen.
- Invoices: PDF and email; billing for per-trailer and per-driver prices; autopay.
- Full-page `/loads/new` and `/loads/:id/edit` still use the old place search and browser date box (the popups are the main path).
- Mobile: sign-up by role + plan locks, in-app account deletion, owner-app driver screens O1–O8.
- Trailer power / battery tiles in the app; store battery voltage and GPS signal in history.
- IFTA mileage by state/province; customer API keys; zone enable/disable; report types in scheduled emails.
- Mileage report from `device_daily_stats` for long all-vehicle ranges.

## Technical backlog

- Move schedulers out of web into the worker (needed before running two web instances).
- Slim Docker images (Next standalone output, production-only dependencies).
- Tracker port monitoring: done in-app (2026-12-03, `lib/tracker-watch.ts`): platform admins get an email when every real tracker is silent 20 min, and when they are back. A paid outside TCP check is still optional.
- `/share` should send `Referrer-Policy: no-referrer` (a later header layer overrides it; defence in depth only).
- Tracker security: config password, SMS password, authorised numbers on every unit; TLS later.
- FTM880 firmware path from Teltonika; FTM880s to a v2 send period review.
- Bump GitHub Actions to Node 24-based versions (deprecation warning).
- Backfill `vehicle_id` on FTM880 history before 2026-09-24 18:10 (needs owner approval).
- Kingwo NT28E: move SIM 6883580 link in RIO from the old Trailer 206 tracker; tune `HC` intervals if it goes into service.
- Hardware follow-ups: dead trailer batteries (202, 207), Trailer 206 needs a SIM, 8 customer units not installed, 16 stock FTM164s need the v2 config before install.
- Demo simulator branch `feat/demo-sim` is not merged to `main` (runs on the server from the branch).
- 13 old demo alerts on Load DEMO-104 to clean up.
