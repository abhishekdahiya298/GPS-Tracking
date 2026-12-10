# 03. Decisions log

Newest first inside each area. "Owner" = decided by the business owner. "Tech" = engineering decision accepted by the owner. A later decision overrides an earlier one in the same row group; superseded ones are kept and marked so you know why things look the way they do.

## Product and business

| Date | Decision | Why / notes |
|---|---|---|
| 2026-12-10 | **Stop times always in the stop's zone with its abbreviation.** Appointments, pickup times, ETAs, arrived/left and delivered times read "Thu, Dec 10 · 10:30 AM EST" or "Today · 10:30 AM EST" (core `stopTime` / `stopWhen` / `stopClockText`) on web, emails, packet, owner/broker app, driver app and pushes. The viewer's or company's clock is only ever a small extra line ("7:30 AM PST your time", core `viewerTime`), never instead. A passed appointment the load hasn't reached makes the load Late ("Missed 10:30 AM EST appt · 1 h 12 min ago", core `appointmentStatus`), and the company gets one alert and the driver one push per stop (missed alerts only within 12 h). | Rio Panjeta Trucking, load 4903116-1: the same Swedesboro NJ appointment read 10:30 in the driver app and 7:30 (no zone) in the owner app; the driver missed it and the load stayed green "In transit". |
| 2026-12-10 | A driver sign-in belongs to one company row by a fixed rule: an accepted company with an open load for the driver, else one that assigned them a truck, else the only accepted company, else the driver's own account, else the first company accepted, else the oldest pending request. | Tech. Was "most recently updated", so any profile edit changed the header company, Call dispatch and where documents went (bug M1). `chooseSessionRow`. |
| 2026-12-10 | Documents a driver adds in the app belong to the driver: kept on their own record and shared with every company they accepted. Companies see them but can't remove them; the driver can add, replace and remove them. | Owner wants drivers to update documents from the app (overrides "view-only" for driver documents). Company-added documents stay with that company. |
| 2026-12-10 | Nothing about the driver (email, licence, documents) reaches a company that only asked (pending). Accepting shares the driver's email and licence. | Tech, matches the app's request card copy (bug M5). |
| 2026-12-10 | Fuel receipts: a carrier's own loads on carrier plans and on full plans that include GPS (RIO Complete, GPS + Loads). Broker-only plans and outside loads never. | Clarifies the 2026-12-07 row (bug M9); same rule as the driver's truck documents. |
| 2026-12-10 | Demo driver numbers (+1 xxx 555-01xx) get their sign-in code in the API answer only outside production, or when `RIO_DEMO_DRIVER_CODES=1`. The platform's "Test driver numbers" list keeps working everywhere. | Tech. Anyone could sign in as a demo number on production (bug L2). Put store-review numbers on the test list. |
| 2026-12-07 | Appointment entry and display use the stop’s coordinates and the time zone at the appointment date. Store UTC. | A dispatcher and a driver can work in different zones. Dashboard day grouping still follows company preferences. |
| 2026-12-07 | Separate driver phones and assigned hardware on the web live map. | Driver pins use only the driver’s own phone. Dispatch and trip tracking keep their existing sources. The roster defaults to Active and exposes All records and reversible Archived status. |
| 2026-12-07 | Fuel receipts are private load expenses for a carrier’s own linked drivers. | Reuse document storage and the offline upload queue. Exclude fuel from shipment counts, events, PDFs and emails. Broker, outside and unclassified plans cannot use this feature. |
| 2026-12-06 | Multi-stop loads keep the first pickup and final delivery fields. Additional pickups and deliveries are ordered between them. | Local implementation for review. GPS must visit each intermediate stop before automatic completion. The dispatcher retains manual completion. |
| 2026-11-30 | Only two plans for sale: **RIO Fleet $50/mo** (carriers) and **RIO Broker $100/mo**, each with a Free plan. Prices hidden ("Ask for price"). | Owner. Simpler offer. Older plans turned off; all companies moved (migration 0041). |
| 2026-11-30 | New companies get the paid plan of their type free for **30 days**, then Free. Nothing is deleted or blocked after the trial. Free history 90 days, paid 365. | Owner. Engagement first, upsell later. |
| 2026-12-10 | Cameras in the menu follows the plan like every other item: open when the plan includes `cameras`, locked when Console → Plans locks it. | Web bug 22: RIO Complete (nothing locked) showed Cameras with a lock. Partly replaces the 30 Nov row below; **needs the owner's OK** with the PR. |
| 2026-11-30 | Carriers don't get the Live loads map. Cameras shows locked in the menu (dash cams not built). Locked items keep their place in the menu. | Owner. Cameras part changed 2026-12-10 (above). |
| 2026-11-30 | Broker load allowance and per-load price = 0 for now. | Owner sets later in Console → Plans. |
| 2026-11-29 | Sign-up plan follows the role: fleet / owner-operator → RIO Fleet (Free), broker → RIO Broker (Free). Customers keep seeing their estimated bill. | Owner. |
| 2026-11-29 | Lead stages New → Contacted → Demo booked → Trial → Won / Lost, with notes. Invoice status draft / sent / paid / void per customer per month. | Owner. Manual invoicing until a payment provider is chosen. |
| 2026-11-29 | Loads get a "Customer · their ref" field; cancelling asks for a reason. | Owner. |
| 2026-11-28 | Three plan families (Fleet, Loads, Complete) with Loads in menu per plan. | **Superseded** by the 30 Nov two-plan decision. |
| 2026-11-28 | **Drivers are free forever** (they are the distribution network). | Owner. |
| 2026-11-28 | Load paperwork per company: each item Off / Optional / Required; scanner first; time and place stamped; missing items never block a load; PDF packet emailed on delivery to configurable recipients. | Owner. |
| 2026-11-28 | Brokers see only documents of their own loads. No carrier → broker sharing feature. | Owner. Many brokers aren't on RIO. |
| 2026-11-28 | Driver lookup by phone on New load to skip SMS when the driver is already on the app; full name only if worked with before, else "First L."; rate-limited. | Owner idea, saves SMS cost. |
| 2026-11-28 | Phone numbers: Canada/US only, +1, 10 digits, area code and exchange start 2–9, stored E.164; one shared schema (`@rio-gps/core/phone`). | Owner. |
| 2026-11-26 | **Driver-first model:** any driver joins free with a phone number; carriers send work requests, brokers send load requests; nothing is shared until the driver accepts; driver can leave any time; driver's carrier is notified when the driver takes an outside load. **No browser driver link.** | Owner. Replaces the browser driver page (`/d#token`). |
| 2026-11-26 | Until Twilio is approved, sign-in codes go to the driver's email on file, or the company sends a one-tap app link. No bypass. | Tech. A bypass would let anyone sign in as a driver. |
| 2026-11-25 | Driver location is shared all the time while signed in (family-locator style); no on-duty / off-duty. Phone battery shown everywhere. No driver web login. | Owner. |
| 2026-11-25 | Twilio toll-free number +1 (877) 852-2108 bought; dispatcher must tick "driver agreed to receive a text"; texts end with "Reply STOP to opt out." | Owner / compliance. |
| 2026-11-21 | "Don't give much in free; every plan is configurable by the super admin." | Owner. |
| 2026-11-20 | Freemium with self sign-up (fleet, operator, broker). Phase 1 upgrade by contacting RIO; phase 2 automatic billing. | Owner. |
| 2026-11-01 | Plans per organization gate modules. Over the load allowance: allow and bill extra. Manual invoices first. Archived/test customers never billed. | Owner. Partly superseded by plans v2. |
| 2026-10-29 | Pricing suggestion $19.99 truck / $14.99 trailer per month, 12-month term; hardware owned by RIO GPS. | Suggestion only, never confirmed. Superseded. |
| 2026-10-28 | Build the broker Loads product inside the same web app first; driver mode in the mobile app after the app is published. | Owner. |
| 2026-10-19 | Rollout of 100 trackers: one master config through Teltonika FOTA WEB + bulk IMEI import in RIO; no per-unit USB or SMS. | Owner. |
| 2026-10-07 | Public website is a separate project (Vercel); the app has no public marketing pages. | Tech. Different deploy cadence, free hosting. |
| 2026-10-05 | Phase 11 scope: close FleetHunt gaps that need no new hardware. Out of scope: ELD, dash cams, fuel/engine data, IFTA. | Owner. |
| 2026-09-30 | RIO California default time zone America/Toronto; units per organization, default miles/mph. | Owner. |

## Architecture and engineering

| Date | Decision | Why / notes |
|---|---|---|
| 2026-12-10 | Background senders (alert, maintenance, renewal, scheduled report emails, alert pushes) check the plan with `planAllows`; a locked feature sends nothing. Identical manual packet sends within 30 s are refused (409). The Alerts page uses `/api/locations/stream?only=alerts` (alerts.read, no locations.read). "Seen" on alerts stays company-wide; the copy says so. | Tech. Bug hunt 2026-12-10 (items 1, 3, 7, 17). Keeping the SSE path avoids a Caddy change; per-user "seen" needs a new table and was not asked for by the owner. |
| 2026-12-10 | `requirePermission` answers **FEATURE_LOCKED** (403, `details.feature`) when the role may do something but the plan locks the feature; a role without the permission still gets the generic 403. | Alert rules, zones, maintenance and trackers said "You do not have access" on Free plans while reports said "Not in your plan" (web bug 27). One place (`lib/authz.ts`) instead of `requireFeature` in every route. |
| 2026-12-10 | Upsell only when a **higher plan** exists (`isHigherPlan` in `@rio-gps/core/plan-features`: opens something locked today, takes nothing away; a narrower menu counts only when it opens a locked feature). `PlanAccessDto.canUpgrade` drives the top-bar badge, menu card, dashboard "Not in your plan" card and Plan & billing "Request upgrade". | RIO Complete showed two Upgrade buttons (web bug 22). |
| 2026-12-10 | "Forgot password": 20 an hour per IP (Better Auth rule) **and** 5 per 15 minutes per email address (`lib/password-reset-limit.ts`, counted in `rate_limits`). Same answer for real and unknown addresses. | 3 per 5 minutes per IP blocked offices behind one NAT (web bug 29). |
| 2026-12-10 | The console's **customer scope** is one SQL rule (`lib/customer-scope.ts`): never the hidden "RIO GPS drivers" company; "Hide demo accounts" also drops demo companies. Overview, customer list and plan stats use it. | Overview said 14 active customers, the list 13 (web bug 23). |
| 2026-12-10 | A load counts as a driver's **current load only once accepted** (or tracked by their truck). A load still waiting for the driver's yes is a **request** (`request` on `GET /api/drivers`; "Request sent · PO-4470" on Drivers lists, web and app). | Drivers said "driving PO-4470" while Loads said "Waiting for driver · No truck" (sim bug 17). One rule now: `status = 'invited'` (phone, not accepted) is never the driver's load. |
| 2026-12-10 | "Where now" text: town distances always in the **company's units** (`@rio-gps/core/place-text` `townText(town, unit)`, unit required), and **never raw coordinates** to customers: street address, else nearest town, else "Location received" with the time. | Lists mixed "6 mi NE" and "11 km N" (by the truck's country) and showed "41.9584, -86.2955" when the address lookup failed (sim bugs 16, 21). Coordinates still open Maps / Share links; they are just not shown as the place. |
| 2026-12-06 | Use a shared six-character password minimum for company and driver accounts. | Six-digit passwords are accepted. Longer passwords remain valid. Verification codes keep their own rules. |
| 2026-12-03 | Phone health alerts are **load alerts**: "location off" and "phone battery low (15 %)" fire once per change, only while the driver has an active phone-tracked load, to the company that sent it (carrier or broker). Not while off duty (no load), to avoid noise. Location off is emailed; low battery is in-app + push. Truck-tracked loads now notify the driver ("new load … your truck's tracker follows it"). | Backlog "location-off and low-battery alerts; load-assigned push". |
| 2026-12-03 | Maps: Standard package free for everyone (OpenFreeMap web, Apple Maps iPhone, Google Maps SDK Android, open-data search, saved places that learn where trucks stop). Google package per customer (Google tiles on web through MapLibre, Google Maps on both phones, Google place search). Truck routes from HERE as an add-on, free for all for now. All paid lookups metered per company/person/driver (`map_usage`); prices, caps and "free until" per customer; charges on the monthly statement. | Owner asked for good, smooth, affordable maps, truck routing, configurable by super admin and chargeable later. Google's terms keep Google results on Google maps and Google coordinates ≤ 30 days (`google_place_refs` job); HERE results kept ≤ 30 days. Google truck routing is US-48 only with limited access, so HERE. |
| 2026-12-02 | Place names without an outside service: our own list of ~26,700 US/CA/MX towns (GeoNames, CC BY 4.0) in `lib/towns.ts`. Rows say "Near London, ON" / "8 km W of Woodstock, ON" when the street-address service is off, slow or failing; coordinates only as a last resort. Pickup/delivery type-ahead shows towns at once, then streets from Geoapify (key set) or OpenStreetMap Photon (no key). | Owner saw coordinates locally (address service off by default). Set `RIO_GEOAPIFY_KEY` in production for street type-ahead at volume; Photon is a fair-use fallback. |
| 2026-11-28 | Paperwork files on a private Docker volume (`documents-data`), in the nightly backup. Move to DO Spaces later ($5/month, owner to buy). | Tech. |
| 2026-11-27 | Parked vehicles flagged only after 4 h 30 min; "Offline" renamed "No signal"; offline alerts parked-aware. | Tech. Trackers sleep and report every 4 h when parked. |
| 2026-11-27 | Tracker commands from the console are an allowlist only; restart needs confirmation; audited; 10/min per tracker. | Tech. Remote commands can break a unit. |
| 2026-11-18 | Never show Moving/Idling from a stale fix; "No GPS" badge when heartbeats arrive without a fix. | Tech (PR #39). |
| 2026-11-15 | Status colours (contrast-checked): moving #136c35, idling #a3470a, stopped #ad1f1f, parked #6526d1, offline #4b5563. Same in web, app and designs. | Owner approved. |
| 2026-11-14 | Calm design: white/light, navy and blue brand, colour only for status, no gradients or 3D icon tiles. Live Map is the first screen in the app. Apple Maps on iPhone, MapLibre on Android. | Owner. Replaced the colourful 1.2 design (PR #26 closed). |
| 2026-11-14 | Address provider: Geoapify recommended behind a `geocoder` adapter. | Recommended; key not yet set in production. |
| 2026-11-02 | No Coolify / Kamal. GitHub Actions CI + one-click Deploy workflow with automatic rollback, server script behind a restricted SSH key. | Tech. One server with raw TCP tracker ports; a PaaS layer adds risk for little gain. |
| 2026-11-02 | Traccar positions kept 30 days (retention timer); RIO's own history is the long-term store. | Tech. |
| 2026-11-01 | Usage ledger never removes a counted load or tracker; months in the customer's time zone. | Tech. Anti-gaming. |
| 2026-10-31 | Platform admins are never organization members; enter customers through audited "View as". Customer suspend/archive are soft and restorable; no purge in the app. | Owner + tech. |
| 2026-10-31 | Tracker lifecycle: stock → assign → move → return → retire; history stays with the customer it was recorded for. One SIM per tracker. | Owner + tech. |
| 2026-10-27 | Mobile bundle id `com.riogps.app` for both stores (cannot change after release). | Owner. |
| 2026-10-09 | Mobile stack: Expo (React Native) + TypeScript in `apps/mobile`, shared `packages/core`, `/api/v1` + bearer token, MapLibre, Expo push. Mobile not in the pnpm workspace. | Owner + tech. React Native's tree broke the web type check inside the workspace. |
| 2026-10-07 | Share links: 256-bit token, only its hash stored, token in the URL fragment, mandatory expiry (24 h default, 30 days max), field allowlist pinned by a test. | Tech. First unauthenticated page with location data. |
| 2026-09-25 | Two-step sign-in via Better Auth TOTP + backup codes; no "trust this device". | Tech. |
| 2026-09-24 | Auth: **Better Auth** (Drizzle adapter, DB sessions). Maps: **MapLibre + OpenFreeMap**. Backups: **DO Spaces**. Email: **Resend**. | Owner. |
| 2026-09-24 | Coordinates `numeric(10,7)`; history dedupe key = sha256(device, fixTime, lat, lon, speed, course, ignition); ingest in one transaction, Redis publish after commit (Postgres is the truth). | Tech. |
| 2026-09-24 | Users are global accounts with `memberships(user, org, role)`; super admin is a platform flag; one repository layer takes `TenantContext`; RLS deferred. | Tech. |
| 2026-09-24 | No BullMQ yet; worker stays thin. | Tech. Add a queue only when needed. |
| 2026-09-04 | Standalone product: no code, DB or deploy shared with the RIO TMS. Traccar behind a webhook boundary; IMEI is the external id; `gps_providers` is a table so other providers can be added. | Tech (v0). |

## Hardware

| Date | Decision | Why / notes |
|---|---|---|
| 2026-11-30 | Trailer 203 (FTM164 …7552) GNSS failed: swap with a spare and RMA (Teltonika ticket 647138). | Evidence: 0 satellites 20 min after a cold start while driving. |
| 2026-11-29 | Teltonika firmware 3.7.3 on all FTM164s through FOTA (Teltonika's advice). FTM880 stays on 2.1.4 until Teltonika gives a path. | Tech. |
| 2026-11-27 | Standard config files v2: `RIO-GPS-FTM880-v2.cfg` (trucks), `RIO-GPS-FTM164-truck-v2.cfg`, `RIO-GPS-FTM164-trailer-v2.cfg`. Push to one unit first. | Tech + owner. See [07](07-hardware-and-trackers.md). |
| 2026-11-14 | FOTA device groups Trucks and Trailers, with separate configs. | Trailers run on battery when unhooked. |
| 2026-11-08 | Low-data config (60 s / 1000 m / 25°, no speed-change rule) cuts SIM data from 2–4 MB to ~0.5 MB per driving day. | Cost. |
| 2026-10-31 | FTM164 accepted as a second model (big battery, good for trailers). | Tech. |
| 2026-10-12 | **Teltonika FTM880-Q2AB0** (North American version) for trucks and trailers; never Q3AB0 (EU only). FMM230 rejected (no IC / PTCRB listed). Trailers wired to the 7-way blue (auxiliary) pin. Other brands paused. | Owner. |
| 2026-11-19 | Kingwo NT28E accepted for testing (upro protocol, port 5095). | Owner. |
| 2026-10-22 | New units always point to `tracker.riogps.com:5027`. | Domain move to riogps.com. |
| 2026-12-09 | "Power cut" is a vehicle status (trucks only): voltage under 8 V while standing, and it stays after the tracker goes silent. "No signal" only when a truck with power stops reporting. | Owner: a truck with a tracker should say Moving, Idling, Stopped or Power cut; "No signal" for a truck whose battery was switched off looked like a RIO fault. On 9 Dec, TRUCK-15 and TRUCK-205 were silent because their truck power was gone; TRUCK-202 was a real tracker fault and stays "No signal". |
| 2026-12-09 | Vehicles: tracker status and driver-phone status are separate. A truck without a tracker shows "Driver's phone · …", never a tracker status; tracker counts are trackers only. | Owner: the GPS tracker is the paid, more accurate product; phone tracking through the driver app is the free start (drivers to be charged after the trial through plan limits). Mixing them hid what a tracker adds and made phone gaps look like tracker faults. |
| 2026-12-09 | Drivers page: a driver whose truck tracker is reporting gets Driving / Stopped from the truck, never "No signal" from a quiet phone. The phone decides only when the truck has no tracker or the tracker is silent. The live map's "On phones" view stays phone-only. | Owner: "trackers send signal but the app shows No signal". TRUCK-203's tracker reported "just now" while LA QUITA's row said "No signal · 3 h 53 min" because her phone had gone quiet. The tracker is the paid, more accurate source. |
| 2026-12-10 | Every page that shows a tracker uses one status rule (core `vehicleLiveState`, SQL `trackerStateSql`): Vehicles, GPS devices, live map, dashboard map, platform console. "No GPS" and "No truck power" are notes beside the status, never a status. | Owner saw three different statuses for the same tracker on three pages. |
| 2026-12-10 | The owner app opens company files (driver, vehicle, load documents) with a short ticket: the app POSTs to the file's own route with its bearer token and opens `GET …?ticket=` in the in-app browser. The ticket names one file, lasts 90 s and stops working when the sign-in ends or the person leaves the company. | Tech. The in-app browser can't send the bearer header, and a new native viewer would need a store build. Same pattern as the driver app's truck documents and fuel receipts. The app shows documents view-only; adding stays on the website. |
| 2026-12-10 | A speeding alert fires once per episode: it re-arms only after 2 minutes below the limit − 8 km/h (5 mph), or a slow point 15 minutes after the alert. Zone alerts ignore positions within 50 m of the edge (a fifth of a small zone). | One company had 12,316 alerts from speed wobbling around the limit; the rule dialog promises "not repeatedly". |
| 2026-12-10 | A tracker that reports without a GPS position is Stopped (or Power cut), not No signal, on every surface (core `trackerLiveState`); the dashboard shows a Power cut tile when any truck has one, so tiles always add up to the total. | Tiles, donut and map chips disagreed on a real customer. |

## Process (how the owner wants work done)

- 2026-12-02: Track line endings in Git for Mac, Windows and Docker. Use one branch per task and hand off pushed commits when changing machines.

- Inspect first; small phases; one PR per item; typecheck, lint, tests and diff review per phase.
- Additive migrations only; tenant-scoped queries; RBAC on every API.
- Design on the canvas → owner approves → build → owner tests locally or on production → owner merges and runs Deploy.
- Claude agents could not push, merge or deploy (safety rules); the owner did those. A human developer or Codex with credentials follows the normal GitHub flow but still needs the owner's go-ahead for production.
- 2026-12-02: Developers and coding agents use the feature index to trace current behavior before editing. Update feature intent and verification alongside behavior changes so the next contributor can find the reason in Git.
- Store submissions, legal attestations, passwords and payments are always done by the owner.

- **2026-12-09 · Company documents are office-only.** A rate confirmation shows prices the driver should not see, so company documents are a separate kind of load document that is never returned to the driver app, and each one is opt-in for the load packet (default off) so nothing internal is emailed by accident.
