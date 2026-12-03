# 04. Timeline and releases

All dates 2026. Commits and PR numbers refer to `abhishekdahiya298/GPS-Tracking` unless marked as the website repo.

## Phases

| When | Phase | What shipped |
|---|---|---|
| Sep 4 | v0 scaffold | Monorepo, 7 tables, Traccar webhook ingest, SSE route, Docker infra |
| Sep 18–24 | First tracker | FTM880 …6115 end-to-end (device not registered → registered; no external power; Traccar 405 → `forward.type=json`; migrations never run on VPS). Commit `8710393` |
| Sep 24 – Oct 1 | Phase 10 A–J | Security/ops hardening, Better Auth + RBAC + audit, location history + APIs, SSE + MapLibre live map + playback, vehicles, CSP, team & users, Resend email, geofences & alerts, trip reports, onboarding, scheduled report emails, devices + maintenance, UI/UX modernisation, time zones (Canada/US, 12/24 h) |
| Oct 5–6 | Phase 11 | Reports (stops, idling, speeding, mileage), dashboard trends (daily stats), vehicle groups, renewal reminders, share links |
| Oct 6 | Phase 12 | Map statuses (Moving/Idling/Stopped/Offline), clustering, follow mode, vehicle types and icons, motion |
| Oct 7 | Phase 13 | Public website split to `rio-website` on Vercel; leads inbox |
| Oct 7 | Phase 14 | Two-step sign-in, bearer tokens for mobile, `/api/v1`, push device registration |
| Oct 9 → | Phase 15 | Mobile app (Expo): sign-in, vehicles, alerts, live map, trips |
| Oct 12 | Hardware | FTM880-Q2AB0 chosen |
| Oct 18–19 | Rollout prep | Bulk IMEI import (up to 200), FOTA plan |
| Oct 20–22 | Company / domains | RIO GPS INC.; riogps.com, app.riogps.com, tracker.riogps.com, Microsoft 365 |
| Oct 28–31 | Phase 26 | Broker Loads: loads, driver page, shipper page, loads map, load alerts (PR #2–#6) |
| Oct 30 | Website | SEO, solution pages, phone, pricing form chips |
| Oct 31 – Nov 1 | Phase 27 | Platform console, customer status, inventory, SIM cards (PR #8, #9) |
| Nov 1 | Phase 28 | Plans, modules, usage ledger, dashboards by plan, menu styles (PR #15–#17) |
| Nov 2 | Ops | GitHub Actions CI + Deploy with auto rollback (PR #18), host hardening (PR #20), Traccar retention, DO monitoring |
| Nov 8–10 | Stores | Apple and Google accounts; demo fleet simulator; iOS 1.0.0 submitted; app update gate (PR #22, #23) |
| Nov 10–12 | Mobile 1.1 | Design system, website-quality map, fleet sheet, SSE, push, Android release 1.1.0 (PR #24, #25) |
| Nov 12 | Mobile 1.2 | Colourful redesign (PR #26) — **closed**, replaced by the calm 2.0 design |
| Nov 14–16 | Mobile 2.0 / 2.1 | Calm design, Live Map first, Apple Maps on iPhone, 3D/photo pin icons, gliding markers, web dark mode and matching map (PR #27, #30–#32, #36–#38); iOS 2.1.0 submitted |
| Nov 18 | Status fix | Stale fix never shows Moving; "No GPS" badge (PR #39) |
| Nov 19–20 | Web polish | Drivers table and page, company map display settings, console tiles, Kingwo NT28E ports (PR #40–#47) |
| Nov 20–23 | Web redesign + freemium | New sign-in and screens (PR #49), forms/addresses/trip picker, Free Basic plan, limits, locks, self sign-up, trials (PR #52) |
| Nov 25 | Driver mode | Mobile 2.2.0 driver mode, background location, ask-to-turn-on-location push (PR #58, #59); Twilio toll-free |
| Nov 26 | Driver-first | Email code sign-in (PR #61), work requests (PR #62), broker loads to the app, browser link removed (PR #63), demo data (PR #64), onboarding (PR #65) |
| Nov 27 | Trackers | Live last-seen (PR #66), tracker diagnostics (PR #67), smart status + gliding + commands (PR #68) |
| Nov 28 | Drivers & paperwork | Drivers \| Loads, map driver cards, phone field, paperwork, driver lookup, plan options, long trip history (PR #70); build plan doc (PR #71); diagnostics fixes (PR #73) |
| Nov 29 | Trackers + web steps 3 | SIM usage + clock fix (PR #75), future-dated location fix (PR #76); web steps 3.1–3.6 combined in PR #83 (from draft PRs #72, #74, #77–#82), then PR #84–#87 |
| Nov 30 | Plans v2 | Two plans, 30-day trial, one-list side menu, Cameras (locked), driver documents (PR #88, #89); diagnostics wording (PR #90, Deploy #57) |
| Dec 1 | Cameras note | Cameras page says it is locked until dash cams are connected (PR #91, merged as e45aa89; check that Deploy ran) |
| Dec 2 | Handover | `docs/handover/`, CLAUDE.md files, AGENTS.md, README rewrite, local dev scripts committed |

## Production deploys since the pipeline (selection)

| Deploy | PR / commit | Note |
|---|---|---|
| #3 | 14e0508 | First automatic deploy (Nov 2) |
| #4 | d2a9bd5 | PR #22 + #23, app releases (Nov 10) |
| — | c251733 | PR #27 mobile 2 web parts (Nov 15) |
| — | fef211f | PR #30 web map polish (Nov 15) |
| — | a70a3ae | PR #38 photo pins (Nov 16) |
| #19, #20 | PR #43, #45 | Kingwo ports (Nov 19–20) |
| — | b53ed35 | PR #49 web redesign (Nov 23) |
| — | 722a82a | PR #52 freemium (Nov 23) |
| #43 | a645149 | PR #66 + #67 diagnostics (Nov 27) |
| — | run 46071332098 | PR #70 drivers & paperwork (Nov 28) |
| #48, #49 | PR #75, #76 | Nov 29 |
| 5 deploys | 88cfbce, 00be2ae, 3794670, bb1e2c2, 66bc9c1 | PR #83–#87 (Nov 29) |
| 2 deploys | 5239219, 1ca23ab | PR #88, #89 (Nov 30) |
| #57 | 08a41e4 | PR #90 (Nov 30) |

Rollback at any time: GitHub → Actions → Deploy → "rollback" (about 1 min).

## Migrations

| # | Name | Shipped with |
|---|---|---|
| 0000 | plain_slyde | v0 (7 tables) |
| 0001 | auth_and_rbac | Phase 10 B+C |
| 0002 | location_history | Phase 10 D+E |
| 0003 | geofences_alerts | Geofences & alerts |
| 0004 | report_schedules | Scheduled report emails |
| 0005 | devices_maintenance | Device management + maintenance |
| 0006 | org_unit_system | UI/UX modernisation |
| 0007 | org_user_time_zone | Time zones |
| 0008 | device_daily_stats | 11B dashboard trends |
| 0009 | vehicle_groups | 11C |
| 0010 | renewal_reminders | 11D |
| 0011 | share_links | 11E |
| 0012 | vehicle_type | Phase 12 |
| 0013 | leads | Phase 13 |
| 0014 | two_factor_push | Phase 14 |
| 0015 | broker_loads | Phase 26 |
| 0016 | loads_trackers_alerts | Phase 26 |
| 0017 | organization_status | Phase 27 |
| 0018 | inventory_sims | PR #9 |
| 0019 | sim_provider_sync | Hologram sync |
| 0020 | sim_provider_name | Hologram sync |
| 0021 | stats_engine_version | PR #15 trip fix |
| 0022 | plans_usage | PR #16 |
| 0023 | free_plan | PR #17 |
| 0024 | nav_theme | PR #17 |
| 0025 | app_releases | PR #22 |
| 0026 | push_quiet_hours | PR #24 |
| 0027 | platform_settings | Maps & addresses settings |
| 0028 | demo_accounts | Console demo flag |
| 0029 | drivers | PR #46 |
| 0030 | org_map_prefs | PR #47 |
| 0031 | vehicle_details_driver_history | PR #49 |
| 0032 | plans_signup | PR #52 |
| 0033 | driver_app | PR #58 |
| 0034 | driver_push | PR #58 |
| 0035 | driver_app_link | PR #62 |
| 0036 | load_paperwork | PR #70 |
| 0037 | plan_options | PR #70 |
| 0038 | plan_catalog | PR #83 |
| 0039 | invoices_lead_notes_load_customer | PR #83 |
| 0040 | load_route_distance | PR #83 |
| 0041 | plans_v2_trial | PR #88 |
| 0042 | driver_documents_plan_fixes | PR #89 |
| 0043–0047 | saved places, map usage, truck routing, Google place refs | Dec 2026 |
| 0048 | open_loads_driver_phone_idx | PR perf/mobile-load-test (driver list 1.8 s → 30 ms at 1,500 drivers) |

Next migration number: **0049**. Before you add one, pull `main` (the laptop clone may only have up to 0040).

## Mobile versions

| Version | Build | State |
|---|---|---|
| 1.0.0 | iOS build 1 | Approved; live in Canada, US, India |
| 1.1.0 | iOS build 2 (TestFlight); Android version code 4 | Android sent to Play production review Nov 11 (US + Canada) |
| 1.2.0 | — | Colourful design, never released (PR #26 closed) |
| 2.0.0 / 2.1.0 | iOS build 21 | 2.1.0 submitted to App Review Nov 16, auto-release on approval |
| 2.2.0 | — | Driver mode (PR #59); needs EAS build |
| 2.3.0 | — | Requests, driver record, paperwork scanner, phone field; never built |
| 2.4.0 | — | Never built |
| 3.0.0 | iOS TestFlight (Dec 3, 2026) | Mobile 3.0 design: fleet / driver / broker apps, vehicle rail map, Driver + Load, broker loads map; tested in the simulator, load-tested |

Check App Store Connect and Play Console for the real current store state before planning a release.
