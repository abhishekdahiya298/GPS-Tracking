# 10. Glossary and index of older docs

## Glossary

| Term | Meaning |
|---|---|
| Organization / company / customer | A tenant. Carrier, broker or both |
| Carrier / fleet | Company with its own trucks, trailers and drivers (RIO Fleet plan) |
| Broker | Company that moves loads with other people's drivers and carriers (RIO Broker plan) |
| Super admin / platform admin | RIO GPS staff; uses the platform console `/admin`; never a member of a customer |
| View as customer | Audited way for a super admin to see a customer's screens |
| Tracker / device / GPS device | Hardware unit with an IMEI (`gps_devices`) |
| Stock | Tracker registered but not assigned to a customer (stores nothing) |
| Assignment | Link between a tracker and a vehicle/trailer (`device_assignments`), one open per tracker |
| Fix | A position with valid GNSS. No-fix records only update "last seen" |
| Stale fix | Latest fix older than 3900 s while the tracker still reports → "No GPS" |
| No signal | Truck whose tracker stopped reporting while it still had truck power (was "Offline") |
| Power cut | Truck whose power to the tracker is gone (under 8 V): standing on the tracker's own battery, or silent after it ran out |
| Parked (unhooked) | Silent trailer, shown at its last place |
| Moving / Idling / Stopped | Speed > threshold / ignition on and still / ignition off |
| Load | A shipment with pickup and delivery stops, followed by a tracker or a driver's phone |
| Work request | Carrier asks a driver to join; driver accepts in the app |
| Load request | Broker sends a load to a driver's phone; driver accepts |
| Independent driver | Driver with no company; lives in hidden org `rio-gps-drivers` |
| Paperwork / packet | Load documents (BOL, POD, photos) and the PDF sent on delivery |
| Shipper link | Public `/track#token` page for one load |
| Share link | Public `/share#token` page for one vehicle, with expiry |
| Feature lock / limit | Plan rule: feature shown with a lock or hidden; numeric caps (trucks, drivers, loads/month, history days) |
| Trial | 30 days of the paid plan for new sign-ups, then the Free plan |
| FOTA WEB | Teltonika's cloud service for remote config and firmware |
| TCT | Teltonika Configurator (desktop tool that builds `.cfg` files) |
| Codec 8 Extended / Codec 12 | Teltonika data protocol / command protocol |
| `web_connect` | Teltonika command that makes the unit check in to FOTA now |
| Board ids (A01, A09L, C22, M3, D12, O5, W0, S1…) | Artboards on the web (A = customer app, C = console, L = login) and mobile (M = owner app, D = driver, O = owner driver screens, S = sign-up, W = welcome) design canvases |

## Status of the older project docs (`claude/*.md`)

These are dated working logs. They are kept for history. When a log and this handover disagree, **this handover wins**; when two logs disagree, the newer one wins.

| Doc | Status |
|---|---|
| ftm880-diagnosis-2026-09-23 | History. First tracker bring-up |
| phase10-inspection-and-plan | History. Original gaps and design decisions (still the basis of ingest, tenancy) |
| phase10-status | History. Phase 10 deploys; owner decisions on auth/maps/backups/email |
| phase11-plan-reports-and-fleet-tools | History. Phases 11–14 |
| phase15-mobile-app-status | Superseded by 08-mobile-app |
| hardware-decision-2026-10-12 | Partly current (model choice, trailer wiring). Unit table superseded by 07 |
| rollout-plan-2026-10-19 | History. Price suggestion superseded |
| company-legal-entity | Current (company facts, Twilio status) |
| domains-2026-10-22 | Current |
| phase26-broker-loads-plan | Partly superseded: browser driver page removed (driver-first model) |
| seo-2026-10-30 | Current for the website |
| phase27-platform-console | Current (console decisions) |
| phase28-plans-and-billing | Superseded by plans-v2-trial (plans); usage ledger still current |
| data-usage-2026-11-02 | History; lowdata-v1 superseded by v2 configs |
| deploy-pipeline-2026-11-02 | Current |
| server-audit-2026-11-02 | Current baseline |
| store-accounts-2026-11-08 | Partly superseded by ios-submission and 08 |
| demo-fleet-2026-11-10 | Current (simulator) |
| ios-submission-2026-11-10 | History (1.0.0) |
| phase29-mobile-v1.1-plan / -status | History |
| android-release-2026-11-11 | Current for Play state |
| mobile-v1.2-colour-redesign-2026-11-12 | Superseded (design rejected, PR #26 closed) |
| fota-device-groups-2026-11-14 | Partly current (groups); configs superseded by v2 |
| mobile-v2-redesign-status-2026-11-14 | Current design direction |
| mobile-2-development-2026-11-15, release-2.1.0, live-3d-map, photo-pins-deploy, ios-2.1.0-submission | History of mobile 2.x |
| web-desktop-polish-2026-11-19 | History |
| nt28e-trailer-tracker-2026-11-19 | Current for Kingwo setup |
| freemium-signup-plan-2026-11-20 | Mechanics current; plan names superseded by plans-v2 |
| web-redesign-development-2026-11-21 | History |
| driver-tracking-design-2026-11-25, mobile-canvas-2026-11-25 | Partly superseded by driver-requests-model |
| mobile-2.2.0-driver-mode-2026-11-25 | History |
| driver-requests-model-2026-11-26 | **Current** driver model |
| trailer-203-gps-fault-2026-11-27 | Evidence for RMA |
| tracker-diagnostics-2026-11-27 | Current |
| ftm880-config-standard-2026-11-27 | v1 detail; v2 is current |
| tracker-v2-configs-and-smart-status-2026-11-27 | Current configs |
| tracker-audit-2026-11-27 / -28, fleet-fix-and-sim-usage-2026-11-29 | Superseded by tracker-check-2026-11-30 |
| plans-paperwork-decisions-2026-11-28 | Paperwork, phone, broker decisions current; plan families superseded |
| release-2026-11-28-drivers-paperwork | History |
| build-plan-2026-11-28-local | Done (shipped Nov 29); also in repo `docs/BUILD-PLAN-2026-11-28.md` |
| local-demo-data-2026-11-28 | Current (local seed) |
| web-build-steps-3.1-3.6, release-2026-11-29-web-steps-3 | History |
| plans-v2-trial-2026-11-30 | **Current** plans |
| tracker-check-2026-11-30 | **Current** fleet state |

## Repo docs (`docs/`)

| File | Status |
|---|---|
| `docs/handover/*` | This set (current) |
| `ARCHITECTURE.md` | Updated to point here; the v0 text was out of date |
| `OPERATIONS.md`, `DEPLOYMENT.md`, `DISASTER_RECOVERY.md` | Current runbooks |
| `PLATFORM.md`, `LOADS.md`, `REPORTS.md`, `REPORT_EMAILS.md`, `ALERTS.md`, `SHARE_LINKS.md`, `RENEWALS.md`, `VEHICLE_GROUPS.md`, `TIME_ZONES.md`, `USERS_AND_ACCESS.md`, `LOCATIONS_API.md`, `DEVICES_AND_MAINTENANCE.md`, `ADMIN.md` | Feature docs; LOADS.md still describes the browser driver link in places (removed Nov 26) |
| `NT28E_ONBOARDING.md` | Current for Kingwo |
| `FMM230_ONBOARDING.md` | Obsolete (FMM230 rejected) |
| `UI-UX-*.md` | History of the Sept UI work; current design is on the canvases |
| `BUILD-PLAN-2026-11-28.md` | Done |

## Design and planning artifacts (claude.ai)

- Web design canvas: https://claude.ai/artifact/PM21ByRuX73w7yJpKEDxuU (pages: Start here, Customer app, Platform console & design language)
- Mobile design canvas: https://claude.ai/artifact/JSTj1HGQ9UzYWJewc5Etcd
- Mobile 2.0 audit / design system / verification plan: https://claude.ai/artifact/CfGsrKA2dPfPPPE7SAyLFP, https://claude.ai/artifact/Ld6DYoWEyqy9D4eDTFWhmN, https://claude.ai/artifact/G23b4ukKNxsrXn12DUaFij
- Rollout playbook (100 trackers): https://claude.ai/code/artifact/4f8d7fab-6212-485f-971c-cc093c8efec9
- Plans and pricing client doc (Oct, prices superseded): https://claude.ai/artifact/Lt4qRvFdvPSQR5SVVffZVX
- Installation guide PDF in the project: `RIO-GPS-FTM880-Installation-Guide.pdf`
