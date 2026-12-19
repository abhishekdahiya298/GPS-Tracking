# 09. Open items and backlog (as of 2026-12-17)

## App: compact lists like the owner's reference, all of a driver's loads, simpler truck paperwork · 2026-12-20 (PR feat/app-compact; app build + small web change, no migration)

- Owner (19 Dec): headers took half the phone; loads looked messy; driver history cut at 20; truck documents mixed documents and invoices. He sent a reference picture.
- Driver + Load and Vehicles: navy band (logo, company, bell) with the screen's tabs and counts (Drivers | Loads, Vehicles | Cameras) and "+ New load"; one row of search + Filters (When and Sort for loads, Kind for vehicles); underlined filter words with counts (the rest under More). `src/components/listHeader.tsx`.
- Loads are two-line rows (`src/loads/LoadListRow.tsx`): route + status chip, then load # · driver and one fact (`loadRowSide`: ETA, No signal, Location off, Delivered Dec 11…). Details on the load's page; its map now opens with "Show on map".
- Office driver page: the newest 5 loads as rows and "View all N loads" → `driver-detail/loads/[id]` (by month, search). Web: `GET /api/drivers/{id}/record?loads=N` (max 500) and `loadsTotal`; another company's driver id now answers 404 (it returned an empty record).
- Driver app: "My miles" button beside the Loads title. Truck documents in two tabs: Documents (company's, view only) and Invoices & receipts (one Add button).
- Owner review (20 Dec, 00:50): loads back to cards like the driver cards (status edge and soft wash, avatar, route, status + one fact, load # · truck · driver, where it is now); cards on the page background; "More" is a small button with how many filters it hides (no sideways scroll). Lists load in pages: `GET /api/loads?filter=ended&limit=30&offset=N` returns `total` (open loads still all at once); a driver's history asks 30 more as you scroll.
- Driver app (20 Dec): truck card has two separate entries: "Truck documents" (company's, view only) and "Receipts & invoices" (`app/driver/truck-invoices.tsx`: the list, Add at the bottom). Done tab shows every delivered load (`GET /api/driver-app/loads?done=1&limit&offset`, `more`), with search and 7 days / 30 days / All. Load cards in the driver app have the status wash. My reports: load miles and "Your loads" first, "See all my loads" opens Done.
- Owner review (20 Dec, 01:25): no initials circle on load cards; status button top-right (driver app: tap to change status, `src/driver/StageButton.tsx`); filters are small icon chips like the Map page (`FilterChip compact`) with a fixed "More"; locations wrap to two lines instead of "…"; the driver's Done filters stay fixed while the list scrolls.
- Local test data: `apps/web/local-more-loads.mjs` (git-excluded): Harjit's driver login and 45 past loads (T-5000…).

## Compact lists, columns sized to their content, Miles on each driver · 2026-12-19 (PR feat/compact-lists; web + app build for the app parts, no migration)

- Owner: rows, chips and headers were too tall on laptops (Loads ~190 px a row on a 1470 px screen). Below 1536 px wide: page header, filter tiles, table toolbar and side menu are smaller; tables start in Compact (people can still pick Comfortable).
- Loads: each stop is two lines (place, then town · time), pickup/delivery numbers one line each with the full text on hover, "x of y done" left to the progress bar. Drivers: the load's route is town → town on one line.
- Columns sized to what they hold (2026-12-19): Devices (Status, Last seen), Team (Role, Last active, Status), Loads (ETA wider, Docs narrow). Checked at 1280/1366/1470 px with no sideways scroll.
- Driver page (web): new **Miles** tab (30-day loaded / empty / loads / on time, "Open miles statement", the load history); `?tab=miles` opens it.
- Owner app: driver screen's Miles card has **See miles by week or month** → new screen `driver-detail/miles/[id]` (same periods, arrows and day list as the driver's My miles, from `GET /api/drivers/{id}/miles`). The view is shared: `src/driver/MilesView.tsx`.
- Open: needs an app build for the app part; check on the simulator with an office account.

## Driver app: My reports in the company's units, Done shows loads only · 2026-12-19 (PR fix/driver-reports-miles; web + app build, no migration)

- My reports followed the phone's area code for own driver accounts (a 416 number → km) while My miles used the company's units (miles): `/api/driver-app/stats` now uses the sign-in company's units, like My miles.
- Loads → Done shows only the delivered loads again (the "This week" miles card is gone; My miles is in Me / Today).

## Vehicles page: Documents / Invoices tabs, year-first expiry calendar, tidier table for small laptops · 2026-12-19 (PR open on feat/vehicle-docs-invoices; web only, no migration)

- **Paperwork button in the vehicle table** opens one dialog with two tabs, like a load keeps fuel receipts apart: **Documents** (registration, insurance, permits; the driver sees them) and **Invoices** (repair and service invoices and receipts with cost, the existing `vehicle_service_records`). The vehicle page's paperwork tab is unchanged.
- **Expiry and due dates pick the year first** (`DateField yearFirst`): year grid → month grid → day, so a 2027 expiry isn't saved as 2026. Used for vehicle and driver document expiry, licence expiry and renewal due dates. Other date fields keep the plain calendar.
- **Vehicle table** (owner, local review): Status · speed is a narrow stacked cell (status chip, speed with a gauge icon under it, "—" when not live); "Last seen · tracker" became **Last seen** (time + "GPS tracker · …1015", full name and IMEI on hover; "Driver's phone" or "No device" otherwise) and hides below 760 px; Driver · location takes the free width so addresses fit. On laptops under 1536 px the VIN tag hides (still on hover and in search), the filter tiles and toolbar get smaller so they stay on one row at 1280 px. Status filter tiles shrink below xl on every list page (shared `FilterTiles`).
- **Edit details** in the ⋯ menu of every vehicle document and invoice/repair record (vehicles.update; `PATCH /api/vehicles/[id]/documents/[docId]` and `…/service-records/[recordId]`, form or JSON, audited). The same form opens filled in; a new file is optional and replaces the old one (the old file stays in the store). The paperwork dialog opens on **Invoices** first (used most).
- **Last seen** cell: freshness dot (green under 15 min, amber under 2 h, grey older), "8 d ago", and the exact local time under it with a tracker / phone icon (name and IMEI on hover).
- **Tracker first for phone loads** (owner 2026-12-19): an accepted phone load whose driver drives a truck with a RIO tracker now also moves with that tracker (`updateLoadsForDevicePosition`), and isn't "Location off" while the tracker reports (core `loadSignal` `phone.truck`). Lists and the load page say "Truck 101 tracker · phone as backup" (`truckTracker` on LoadSummaryDto, web and app). Invited (not accepted) loads aren't moved.
- **Broker loads list**: the load's subtitle is who it's for (customer or delivery), not the carrier again; ETA column wider; the Fuel button fits on small laptops.
- **Small / medium laptops (all pages)**: the left menu is 208 px at 1024–1279, 224 px at 1280–1535, 256 px from 1536; page padding a little tighter below 1536. Drivers list: the location column takes the free width, the truck column is wider, "since Nov 24" drops the current year.
- **Driver app (store build needed)**: My miles shows a loaded/empty split bar and the trips by day, each empty drive as a dashed amber step between loads; the Loads → Done tab starts with "This week" loaded/empty miles (opens My miles); the owner app's driver page uses the same split bar. Shared maths in core `milesSplit` and `legsByDay`.
- **Loads gets its own menu item for fleets** (owner 2026-12-19, like brokers): core `loadsOwnMenu`; carrier and full defaults now have `loads: "top"`. With it on, the old "Drivers & loads" item reads **Drivers** (tabs Drivers · Miles), `/drivers/loads` redirects to `/loads` (filters kept), and `/loads` shows the own-drivers list titled Loads. Per plan in Console → Plans (set Loads to Off to get the old single item back). **Plans saved in the Console with Loads = Off keep the old menu** until changed there.
- **Miles periods**: This week · Last week · This month · Last month (· Last 30 days on the summary) · Pick dates, and ‹ › to step week by week or month by month (core `milesPresetDays`, `shiftMilesPeriod`; web `MilesPeriodBar`). The driver app's My miles has the same buttons and arrows (`/api/driver-app/miles` takes `last_week` and `from`/`to` days, max 93).
- **Empty miles with addresses**: a driver's statement is grouped by day; each empty drive is an indented dashed amber step with the full From and To addresses (also in the driver app).
- **Paperwork when there is a lot**: a load's fuel receipts are a photo grid by day, newest first, six shown then "Show all"; a vehicle's invoices are grouped by month with each month's total.
- Owner wants the same small-laptop treatment on the other pages next.

## Driver miles: empty miles by road, places on every trip; redo retries hourly · 2026-12-18 (PR fix/road-miles-retry; migration 0065)

- Owner: "also fix in miles; add the address of each location; proper design."
- Empty miles (one delivery → the driver's next pickup) now use the same driving route as loads, cached in `road_distances` (coordinates → metres; no company data; key `roadPairKey`, about 11 m). The first view routes missing pairs in the background (`cachedRoadMeters`); until then the trip shows "about".
- Each trip on the statement shows "City, ST → City, ST" (`cityOf` in core), stops between for loaded trips; full addresses on hover and in the Excel (From/To/Stops between) and PDF. Driver app "My miles" shows the same line (next store build).
- The load-miles redo now runs at start and then hourly, with 25 s for long routes (ALPHAM10252 stayed on the estimate after the first redo).
- Production check after the 2026-12-18 deploy: 31 of 32 loads within 0.9 % of Google Maps on average.

## Load miles now match Google Maps (all loads) · 2026-12-18 (PR #235 fix/multi-stop-road-miles; web deploy; migration 0064)

- Owner's report: load 4903116-1 (Industry, CA → Swedesboro, NJ → Florence, NJ) showed "about 3,121 mi"; Google Maps says 2,756 mi. "Our business loses on miles; make every load match Google / Apple Maps."
- **Audit of all 32 production loads vs Google Maps (read-only, 2026-12-18):**
  - 7 loads used the estimate (straight line × 1.3): the 6 multi-stop loads (+8 % to +15 %, e.g. +341, +354, +371, +400, +365, +233 mi) and one load whose route lookup had failed (YYY, +21 %).
  - 25 loads used Geoapify's **truck** route: on average 2.2 % longer than Google (0.1 % to 5.7 %; e.g. 24947593 +158 mi, 10044761 +107 mi, 24896052 +104 mi).
- Causes: (1) multi-stop loads never asked for a road route; `loadDistance` ignored it with extra stops; (2) the truck routing mode differs from the normal driving route Google/Apple show; (3) planning a HERE truck-safe route overwrote the load's miles with a pickup→delivery-only distance.
- Fix:
  - `lib/road-distance.ts`: one route through every stop in order, Geoapify `mode=drive` (the normal driving route, like Google Maps). `ROUTE_SOURCE = "geoapify-drive-v1"` saved in `loads.route_distance_source` (migration 0064).
  - `loadDistance` (core) uses the road route for multi-stop loads too.
  - Truck-safe route planning no longer changes the load's miles.
  - Startup backfill `backfillRoadDistance`: every load from the last 180 days whose source isn't the current one is redone once (500 per start, one routing call each; a failed lookup keeps the old miles and retries next start).
- Effect: load page, packet, driver app and Driver miles show road miles like Google. Closed Driver miles periods stay frozen. Invoices don't use miles.
- After deploy: re-check a few loads against Google Maps (expect within ~1 %).

## App 3.1.5 · 2026-12-17 (TestFlight first; production after the owner checks)

- Carries the app parts of PR #232 (Driver phones push switch, driver alert titles, Ask to turn on location for No signal) and PR #233 (document trash: confirm, ⋯ menus, driver take-back into trash).
- Owner's order: website + TestFlight together, owner checks both, then store production. 3.1.4 (iOS build 46, Android versionCode 13) is in store review; if it is still in review when 3.1.5 goes to production, ask the owner before removing it from review.

## Driver phone alerts: location off, no signal, battery low while driving · 2026-12-17 (PR open on feat/driver-phone-alerts; **migration 0063**; web deploy, then store build 3.1.5 for the app parts)

- Owner's request: when a driver's phone stops helping, the fleet owner hears about it (web + owner app), it is configurable, and the driver is asked to turn location on. A stopped driver is left alone; the truck tracker comes first.
- Rule (pure, `packages/core/src/driver-phone-alerts.ts`): alert only when the driver was moving (≥ 5 km/h) in the 15 min before the problem, the truck's tracker is not live, and no load follows the phone (loads keep their own load_* alerts). Battery uses the company's mark.
- New alert types `driver_location_off`, `driver_no_signal`, `driver_low_battery` (migration). Location off / battery: raised on the driver-app report (edge-triggered). No signal: checked every minute with the alert scheduler (`runDriverNoSignalCheck`), once per silence (`driver_app_status.no_signal_checked_at`).
- Settings: Alerts page → "Driver phones" card (`/api/alert-rules/driver-phones`, alerts.read / alerts.write): each alert on/off, No signal minutes (15–240, default 30), battery % (5–50, default 20), remind the driver once (default on), email (default off). Table `driver_alert_settings`.
- Owner app: new push switch "Driver phones" (`push_devices.drivers`, default on); alert titles name the driver. Ask to turn on location now also shows for No signal (web live map driver card, app driver page).
- Driver: one automatic push ("Turn your location back on" / "RIO GPS stopped sharing"), which opens the existing location request screen. The driver app already shows a red card for location off and "While using".
- Production finding (read-only, 2026-12-17): web showed 1 No signal (location set to "While using", app closed) and 1 Location off. The owner saw many No signal in the app's map Drivers mode; the code there uses the same tracker-first rule, so this needs a screenshot from the owner to pin down. Open.
## Safe document delete: 30-day trash, Undo, Recently deleted · 2026-12-17 (PR open on feat/safe-document-delete; **migration 0062**; web deploy, then a store build for the app parts)

- Owner's report: a load photo was lost with one click. The Paperwork tiles showed a trash icon on hover that deleted at once with no question, and the server erased the file from storage, so nothing could be restored. Driver, vehicle and service-record removals erased files the same way (vehicle documents were even deleted as rows).
- Now: no trash icon on tiles or rows. Every file has a "⋯" menu (View, Download, Move to trash). Moving asks first (preview, who sent it, when, optional reason chips Wrong load / Blurry / Duplicate / Other: "Move this photo to trash? You can restore it for 30 days…"), then a toast offers **Undo** for 10 s. A collapsed **Recently deleted** section (load Paperwork panel, driver documents card, vehicle documents and service records panels) lists the last 30 days with who/why/when and **Restore**.
- Soft delete only: rows keep their file; `deleted_by_user_id` / `deleted_by_driver_id`, `delete_reason`, `purged_at` on `load_documents`, `driver_documents`, `vehicle_documents` (+ `deleted_at`), `vehicle_service_records` (0062 also marks rows removed before it as purged: their files were already gone). A daily job (`startDocumentPurgeScheduler`, `lib/document-trash.ts`) erases files deleted over 30 days ago, batched and idempotent, and sets `purged_at`.
- Who: new permission `documents.delete` (ORG_ADMIN, FLEET_MANAGER) for delete and restore on load, driver and vehicle documents and service records; dispatchers and viewers no longer see Move to trash (upload permissions unchanged). Audit entries for removed and restored; load timeline "Paperwork moved to trash" / "Paperwork restored".
- Driver app: a driver can still take back their own load photo before delivery; it now goes to the same trash (the office can restore it). Driver's own documents (Me) now ask a second time before removing and are kept 30 days before the purge. Owner app: service records' Remove moved behind a "⋯" sheet with a "Move to trash" confirmation, shown only with `documents.delete` (needs the next store build). The owner app has no other remove buttons (load and vehicle documents are view/add only there).
- API: `DELETE …/documents/{docId}` (and service records) take an optional `{reason}`; new `GET /api/loads/{id}/documents/trash`, `POST /api/loads/{id}/documents/{docId}/restore`, same pairs under `/api/drivers/{id}/documents`, `/api/vehicles/{id}/documents`, `/api/vehicles/{id}/service-records`; `?trash=1` on the file GET opens a trashed file for the preview (documents.delete).
- Not done / open: restoring from the owner app (website only; the app's confirmation says so); the driver's own app documents have no restore (they belong to the driver); Recently deleted is not on the Edit-load company documents card (it is on the load page).

## Maps on computers with graphics turned off · 2026-12-17 (PR open on fix/map-no-webgl; web deploy only, no migration)

- Owner's report: on some laptops (a Windows Dell in Chrome) a load page showed "This page hit a problem". The browser had WebGL off ("Could not create a WebGL context … GL_VENDOR = Disabled"), so `new maplibregl.Map()` threw inside an effect and the error boundary took the whole page.
- Fix: `apps/web/src/lib/map-create.ts` `createMap()` is used by every web map (live map, dashboard, loads map, load page, stop and stops-preview maps, trips, zones, vehicle point map, share link). On a no-WebGL error it puts a plain note in the map box ("The map can't open on this computer" + how to turn on graphics acceleration) and the rest of the page keeps working. Other errors still throw.
- Checked: unit test `map-create.test.ts`; production build in Chrome with `--disable-3d-apis` on load, live map, dashboard, loads map, trips, zones: no crash, note shown; same pages with WebGL on: maps as before.
- For the affected laptop: Chrome → Settings → System → "Use graphics acceleration when available" on, restart Chrome (or update the graphics driver).

## Driver miles: per-driver statement, office changes, closed periods, driver transparency; app Drivers list · 2026-12-17 (PR open on feat/driver-miles-edits; **migration 0061**; web deploy, then store build 3.1.4)

- Owner's choices: change one trip's miles, remove a trip (reason required, put back possible); admins and fleet managers only (`miles.manage`); the driver sees the new miles and the reason in the app; a paid period can be closed, reopening is recorded. Plan reviewed (Fable 5.2) before building: frozen copy at closing, history kept, per-driver lock, company-calendar periods, totals = sum of rounded legs, the driver sees "Office" not a staff name.
- Data: `driver_mile_adjustments` (append-only; newest by `seq` per leg; empty legs keyed by their from-load, so a change never moves to another trip; load_id goes null on delete, the reference stays), `driver_mile_periods` (legs frozen in jsonb, totals, reopen who/when/why). A driver with a miles record can't be deleted (archive). Rules: `packages/core/src/driver-miles.ts` (`applyMileChanges`, `legLocked`, `statementTotals`, `milesRangeInZone`).
- Web: Drivers & loads → Miles → a driver opens `/drivers/miles/[driverId]`: trips, change/remove/put back dialogs, History, Close period / Reopen, PDF statement and Excel. A closed period is shown as paid even if loads change later (a note says when today's map distance differs).
- API: `GET /api/drivers/{id}/miles` (json/csv/pdf), `POST …/miles/changes`, `POST …/miles/periods`, `POST …/miles/periods/{pid}/reopen`; driver app `GET /api/driver-app/miles` adds every trip with the Office's reason (additive). Push "Miles changed" to the driver opens My miles.
- App: driver **My miles** screen (from My reports → Load miles). Owner **Drivers** list rows redesigned like Vehicles (fixed height, status edge, truck, one work line, where, call); load progress and status are on the Loads tab and the driver's page.
- Not done: editing miles in the owner app (web only), adding extra miles (owner did not choose it), road distance for empty legs (estimates).

## Driver miles, company logo check-before-save · 2026-12-17 (PR open on feat/logo-preview-and-driver-miles; web deploy, then a store build for the app parts; no migration)

- **Driver miles** (spec agreed with the owner on 2026-12-17): map distance only, never GPS. Loaded = each load pickup → stops → delivery (road route when known, else straight line × 1.3, "about"); empty = one delivery → the same driver's next pickup; team drivers each get full miles; cancelled, declined and never-accepted loads count nothing (owner's assumption, confirm). Rules: `packages/core/src/driver-miles.ts`.
  - Web: Drivers & loads → **Miles** tab (`/drivers/miles`): period picker, totals, per-driver loaded/empty with a split bar, each driver's legs, Excel (.csv) and PDF export. Driver profile: "Loaded · + N empty · 30 days" tile.
  - API: `GET /api/reports/driver-miles?from&to&driverId&format=json|csv|pdf` (loads.read, plan: loads; PDF/CSV need csv_export). `GET /api/driver-app/miles?range=week|month|last_month` (the signed-in driver's own miles only).
  - App: driver "My reports" shows a Load miles card; owner's driver screen shows "Miles · last 30 days". Needs the next store build (3.1.5); 3.1.4 was built before this.
  - Not done: road distance for empty legs (they are estimates); a driver who changed trucks mid-period keeps truck-only loads of their current truck only (same rule as the profile).
- **Company logo:** the "On white" preview let a tall picture spill out of the card (live: an 844×1200 logo). Previews now hold any shape; picking a file opens "Check your logo" (top bar light and dark, invoice) before it is saved, and empty white or see-through borders are trimmed by default (`logoContentBox`). The live company's logo needs re-uploading to get the trim.

## Website: loading bars, full driver trip history, Trip history drivers, Drivers table on small laptops · 2026-12-17 (PR open on fix/web-loading-and-lists; web deploy only, no migration)

- **Loading, everywhere:** one shared busy signal (`src/lib/busy.ts`). Every table that uses `useListParams` (Drivers, Loads, Vehicles, GPS devices, Alerts, Team, console lists) now shows a sliding bar above the rows and dims them while a search, filter, sort or page change loads; the search box shows a spinner; the top-of-page bar shows for the same waits and for slow page changes. One bar component: `components/app/progress-bar.tsx`.
- **Trip history:** a bar on the map on every load (before, changing the date range showed nothing), "Updating trips…" over an existing track, and "Loading…" instead of "0 trips · 0 stops".
- **Bug: a driver's trip history stopped at 5,000 points** (a busy phone day was cut short; live showed exactly "5,000 GPS points"). `/api/locations/history?driverId=` now pages each truck/phone period up to 20,000 points. Integration test added.
- **Follow-up (fix/driver-history-overview):** on live, ANTHONY's phone sent more than 20,000 points in 24 h, so the day still lost its last ~12 minutes. A driver period too big to send whole now comes back as an overview track (as one vehicle's long range does): every trip, stop, distance and top speed still counted, the line simplified. Integration test added.
- **Trip history driver list:** now also lists drivers without a truck today and archived drivers ("· archived", at the end) when they have trips to show.
- **Drivers table, small laptops:** the vehicle name wraps to two lines instead of being cut, and the truck picture hides below 1280 px wide.
- Not changed: driver load counts. On live the driver profile counts matched the Loads list for the driver checked (ANTHONY: 2 loads). Waiting for the owner to name a driver whose count looks wrong.

## Driver Today redesign and fuel receipts on broker loads · 2026-12-17 (PR #222; app only, new TestFlight build)

- Driver Today after the owner's "Stop timeline" reference: skyline header, load card with pickup → delivery timeline, Navigate, three tiles (Add BOL / POD, Add fuel receipt, Call dispatch), warm Assigned vehicle card with rows.
- Add fuel receipt on a broker's load goes to the carrier's truck receipts (kind Fuel, load named). Rule `fuelTarget` (mobile driver/model.ts).
- Press feedback follows the Apple design guidance: critically damped, from the live value, off with Reduce Motion.
- Live test data to remove when done: test driver number +1 416 555 0199 (Console → Platform settings), driver "Test Driver (Claude check)" and load TEST-FUEL-CLAUDE in RIO GPS Demo.

## Owner's list of 2026-12-16 (second): loads map, load page, invoicing, logo, vehicle list, speed · 2026-12-17 (PR open on release/2026-12-17; **migration 0060**; web deploy first, then a store build 3.1.3)

- **Live loads map (broker):** dots by default, route only for the selected load ("Show all routes" to see every one), cards tinted by status, missed-appointment line full width. Core `load-map-view.ts`.
- **Single load map no longer zooms out to the world** when the phone is far away (India): it fits the stops and route; the position is used only when it is on the trip (within max(800 km, half the trip)); otherwise a note "Last location is far from this route" with a Show button. No world copies.
- **Dashboard tiles never truncate the number** ("1.." fixed).
- **Load page redesigned:** header with status pill, summary strip (progress, ETA, next stop, last seen), jump chips, map beside Stops and Driver & carrier, full-width Paperwork, Timeline beside Details. Invoice card under Driver & carrier.
- **Invoicing (fleet and broker):** Invoices menu (under More), create from a load or blank, automatic numbers INV-0001, line items, tax, PDF, Unpaid / Paid / Void, totals. Settings: payment instructions (one free-text box, admins) and invoice defaults. Tables `company_invoices`, `company_invoice_settings` (the old `invoices` table is RIO's own billing). Plan feature `invoicing`, on for every plan. Permissions `invoices.read` (Viewer too) / `invoices.write`. Docs: `docs/INVOICING.md`.
- **Company logo:** Settings → Company logo; shown in the top bar for that company's users and on its invoices (`organizations.logo_key`).
- **Live map vehicle list shows every vehicle**, also those without a tracker ("No tracker yet" group, "Add tracker" or "Ask RIO GPS for trackers").
- **Speed:** the full-page "loading" placeholder is gone (React kept it at least 300 ms; menu clicks went from 350–410 ms to 100–215 ms); a thin bar shows only after 150 ms. Fewer database reads per page (per-request cache), no polling in hidden tabs, app polls only in the foreground and opens from the remembered user.
- **Load status change everywhere:** status pill menu on the dashboards, Drivers list, driver profile, map driver panel, inside an open load (web), and in the app (owner, broker, driver). "Set status" left the ⋯ menu.
- **App:** status colours on load screens, one button style (Call, Map, Change status, Add fuel receipt, Add BOL / POD), Pickup in green / Delivery in red, company time zone on fleet cards, **Add fuel receipt is back** on a carrier's own loads at any status (it had been kept only on the "now" card and hidden after delivery).

Checked: typecheck, lint, unit tests (core 394, web 418, mobile 448), full integration suite (557), web build, iOS bundle export; by eye in Chrome on the local site (fleet and broker dashboards, loads list, load page light and dark, loads map, invoice create, PDF, mark paid, live map). **Not checked by eye:** the app on the simulator (Device Hub showed no devices this time), the logo upload, phone layout of the web.

Left for the owner: Viewer can read invoices; invoicing on Free plans; Invoices under "More"; a truck followed only by a phone shows under "No tracker yet"; "Waiting" vs "Not started"; alert to dispatch when a driver changes status; `/api/loads/export` without a `csv_export` check.

## Owner's list of 2026-12-16: calendar, driver home, status from the list, broker polish · 2026-12-16 (PR open on release/2026-12-16; web deploy first, then a store build; no migration)

Built by four parallel agents, combined on one branch:

- **App: month calendar everywhere a date is asked** (`apps/mobile/src/calendar/`): load appointments and FCFS windows (was "today and the next 6 days"), service record date, vehicle and driver document expiry, licence expiry, trip history day. Pure JS, no new native module.
- **No RIO GPS truck animation between pages.** Web `loading.tsx` files are still placeholders; the app goes from the splash straight to the first screen. `road-loader`, `RoadLoader` and their art are deleted.
- **Driver app Today:** "Truck documents" row with counts and an expired/expiring chip, and an "Add receipt or invoice" button next to the fuel receipt one. The truck documents screen lists company documents as tappable rows.
- **The driver can set the load status by hand** (owner's decision: any stage, forward or back, after accepting): `POST /api/driver-app/loads/:id { action: "stage", stage }`, shared `applyManualStage` (lib/load-stage.ts), timeline shows "set by driver" / "set by hand". The automatic stop-circle rules are unchanged. **Deploy the web before shipping the app build.**
- **Status change from the load list:** the status pill is a menu (stages with the current one ticked, Mark as delivered) on the web Loads list (fleet and broker) and on the app's load cards, for people with `loads.write`. The row ⋯ menu no longer repeats it.
- **Loads list opens on All time** (web, export, app). Core `DEFAULT_LOAD_WINDOW`.
- **A newly uploaded rate confirmation is "In packet" by default** (core `inPacketByDefault`); other documents stay off. Existing documents keep their switch.
- **Every load row has its status colour on the web** (core `loadTint`, the apps' card rule), for carriers and brokers; broker app cards too.
- **Broker fixes:** map tab counts add up, route line goes via the pickup and extra stops (core `loadRouteLines`), web loads map search narrows dots and routes, dashboard "Needs you now" no longer double counts and its tiles open the right list, locked features are left out instead of leading to a lock page, broker wording (no trackers/trucks), Alerts page without tracker rules, Archived chip reachable in the app, team driver on the broker load page.

Checked: typecheck, lint, unit tests (core 358, web 374, mobile 424), full integration suite (533), web build, iOS bundle export, and a headless browser pass on the local site (fleet and broker Loads lists, status menu end to end, dashboard, loads map, alerts, new load). **Not checked by eye:** anything on the iPhone simulator or Android (the Mac was offline), maps with real tiles, dark mode.

Left for the owner: one name for "Waiting"/"Not started" on the broker dashboard and maps; whether `/api/loads/export` should need `csv_export`; hiding web Share buttons when `shipper_links` is locked; no alert to dispatch when a driver changes the status (timeline only); All time reads up to 2,000 finished loads per page load.

## Owner's list of 2026-12-14: icons, loads, driver history, documents · 2026-12-14 (PR open on release/2026-12-14; web deploy, then a store build for the app parts; no migration)

Ten small changes, one commit each:

- **App: Live 3D icons in the status colour.** The directional 3D pictures were all blue. `scripts/map-icons/replay.cjs` now also renders every body in each status colour (`apps/mobile/assets/live`, 384 small PNGs, 2 MB); the map loads only the ones on screen (`framesInUse`).
- **Map icons follow the platform default.** A company that never picked icons was pinned to Photo, so Console → Maps & addresses → Live 3D reached nobody (web and app). `hasOwnMapIcons` / `startingIcons` in `lib/org-map-prefs.ts`; `/api/maps/config` sends the company's own choice first. The dashboard fleet map draws the 3D models and tilts like the live map. **Owner:** to make Live 3D the default for every account, pick it in Console → Maps & addresses. A company that saved Settings → Map display before keeps what it saved (Photo) until it picks Live 3D there.
- **App: vehicle pictures match the website** for Power cut and for vehicles without a tracker (grey 3D picture of the type, not the old flat drawing). `components/vehicleArt.ts`.
- **App: New load no longer invents a load number** (it suggested one more than the highest in use). Load # starts empty, as on the website.
- **Set a load's status by hand** (web load page ⋯ menu, app load ⋯ sheet): Heading to pickup / At pickup / In transit / At delivery, for loads the tracker or phone missed a stop on (live: ALPHAM10130 was "Heading to pickup, 2,923 mi to pickup" while in Pennsylvania). Core `manualStage`; `POST /api/loads/:id/status { action: "stage", stage }`; needs `loads.write`; not for ended loads or ones the driver has not accepted; on the timeline (existing event types, `detail.manual`) and in the audit log (`load.stage_set`). Tracking carries on from the stage set.
- **Truck loads: the driver's phone is the backup.** A load following a truck took positions only from that truck's tracker; with the tracker in power cut or silent it showed "No recent location" although the driver's phone was sharing. `updateTruckLoadsFromDriverPhone` (lib/load-tracking.ts): when the truck's tracker has no fix for 30 minutes, the phone of a driver on the load moves it, only in companies the driver shares with; the tracker takes over again by itself.
- **"Waiting for driver" filter** on the website and in both app lists (core `isWaitingForDriver`): a load sent to a driver who has not accepted, with the pickup due, was under no filter but All (web) or under "Starts later" (app). The app's "Starts later" chip is "Not started", as on the web.
- **A driver's load is the one being driven**, not the newest one made (Drivers list SQL and `openLoadsForDrivers`: under way first, then the earliest pickup). Team drivers are matched. "Tracking" reads "Heading to pickup".
- **Driver load history.** App driver page: "Load history" under the current load (`GET /api/drivers/:id/record`, now returning loads only to roles and plans with loads). Web map driver card: "Load history" opens the profile on its Loads tab (`/drivers/:id?tab=loads`). Truck loads made without a phone number count for the driver of that truck.
- **Vehicle documents in two groups, everywhere:** "Company documents" (registration, insurance, permits; added by the team, now also from the owner app: `app/vehicle-doc-new/[id].tsx`) and "Receipts, invoices & repairs" (added by the team or the driver; Receipt and Invoice are new kinds and the default). Drivers and the company see both groups.

Checked: typecheck, lint, unit and integration tests, web build, app bundle export. Local web and simulator checks are listed in the PR. Not checked on a real phone: the status-coloured Live 3D pictures on Android, uploading a company document from a phone camera.

## Compact fleet map and mobile vehicle views
- Preview Photo and Live 3D, verify driver assignments, toggle nearby shortcuts and check the compact vehicle card. Nearby uses off-screen positions and never changes GPS data.
- Web satellite imagery requires the Google package. Native maps use the phone provider. Compare with a large fleet on physical devices before release.


Update this file when an item closes. "Owner" items need someone with the accounts, money or legal authority; a developer cannot do them.

## Vehicle details and trip replay · local review

- Select a vehicle row or marker to expand details in the desktop list. Collapse it and check the selected vehicle stays in view. Phones use the bottom sheet.
- Check replay on the Trip history page and in the map panel. Web uses the live vehicle mesh and mobile uses vehicle-specific directional artwork. Check the driver view separately.

## Phone app: "stopped sharing" reminder · 2026-12-09 (PR #143, merged 2026-12-11; in store build 3.1.0)

- Drivers' iPhones stop sharing when the app is swiped closed (TRUCK-201 on 9 Dec: last fix 106 km/h, then 5 h silent). The app now schedules a local reminder after highway-speed fixes and keeps pushing it back; if the app dies mid-drive the phone shows it and one tap restarts sharing. See 08-mobile-app.md.
- Ships with store build 3.1.0.

## Web live map: 3D vehicles and large-fleet controls · 2026-12-13 (PR open)
- 3D vehicle models drawn in a WebGL layer (`map/vehicle-mesh.ts`, `vehicle-renderer.ts`) with a colour for every status, Power cut included; map display sizes and cluster zoom for small and large fleets (`map-display.ts`); off-screen vehicles as compact "Nearby" chips (`edgeRows`); smooth turning (`turnHeading`); redrawn top-view icons.
- Made locally in a folder whose map files were from 2026-12-09 (branch `codex/live-map-3d`). Merging that branch as it was would have removed the Power cut status, the core tracker status rule and phone-followed vehicles from the map, and failed typecheck. This PR replays only the local changes onto main (three-way merge from each file's real base).
- Checked in Chrome on a local copy (port 3013): 3D trucks render, 3D buildings, follow, Nearby; no console errors. Not checked: a fleet of hundreds, older GPUs, Safari.

## App map: vehicles or drivers, and the Drivers list (canvas N10, N11, N12) · 2026-12-12 (PR open; app only, needs a store build)
- **Map tab**: a Vehicles | Drivers switch beside the search box. The map, rail, search list and card are about one kind at a time. Drivers have their own pins (picture or initials in a ring of their status colour, first name under it; overlapping pins become a numbered circle that opens to just those drivers), rail (driving first), status chips and list. Rules in `apps/mobile/src/map/driverMapModel.ts`; pins, rail and list in `DriverLayer.tsx`; works on Apple / Google Maps (`NativeLiveMap` children) and OpenStreetMap (`ViewAnnotation`).
- **One card** for the chosen vehicle or driver (`MapPanels.tsx`): low it shows name, status and one line; slid up, one row per fact with at most one button, then the actions. The sheet opens to exactly the height of its rows (`panelStops`), the round map buttons hide when they do not fit (`buttonsFit`), and the map slides so the chosen pin stays in view. Replaces the old card, which showed ignition, motion and the address twice and let the buttons cover the search box.
- **Drivers list**: picture in a status ring, "On <load>" or "Free" beside the name, Call and Map one under the other; "On a load" and "Free" filters first. Map on a driver opens them in the app's map (Drivers), not another app.
- Checked on the iPhone simulator on Apple Maps and OpenStreetMap, light mode. Not checked: dark mode on the simulator, Android, a driver with a photo on the map, a live moving driver.
- Which map an iPhone draws is the platform setting Console → Maps & addresses → iPhone (default OpenStreetMap); not changed here.

## Loads, documents and team drivers (v3.1) · 2026-12-11 (PR #205, merged and deployed 2026-12-11; app store build not made yet)
Owner's request of 2026-12-11; app screens approved on the mobile canvas page "6 · NEW for approval". Needs a web deploy (migration 0059, additive) and then a store build 3.1.0. Feature notes: `docs/LOADS_V31.md`.

**Built and tested (server + app):**
- **No appointment (FCFS)** on any stop: `loads.pickup_fcfs` / `delivery_fcfs` + `*_window_end_at`, `fcfs` / `windowEndAt` on extra stops. Late is judged against the end of the open hours (core `stopDeadline`); no closing time = never late for that stop. App load form: Appointment | No appointment (FCFS) switch with Opens / Closes; driver app shows the open hours.
- **Stop time zone** in the app's load form (`ZoneRow`): from the address, or chosen.
- **Team driver**: `loads.co_driver_name` / `co_driver_phone`, both drivers equal (each sees the load in the driver app, sends paperwork, gets reminders and the late push; either phone feeds a phone-tracked load). App form: carriers pick a second driver, brokers give a name and number.
- **Finished loads**: details stay editable (load number, customer, carrier, numbers, notes; core `ENDED_LOAD_EDITABLE`), stops / times / driver / truck locked, every change on the timeline. **Archive / restore** (`POST /api/loads/:id/status` `archive` | `restore`, `loads.archived_at`); archived loads are off every list except `?archived=1`. **Delete** only for a load that never started (core `canDeleteLoad`, 409 otherwise). The plan's month count is unchanged by either.
- **Loads list**: one rule for web and apps in core `load-list` (chips by stage, Late, Cancelled, Archived; sorts; `loadInWindow`). Fixes Today / This week: next week's pickup is no longer in "Today"; a load delivered today that was picked up last week is.
- **Company documents from the app**: owner and broker add a rate confirmation, carrier packet, invoice or other file on the load page (scan, photo, file). Still team-only (decision 2026-12-09).
- **Driver app paperwork**: the driver opens what was sent and takes back their own document before delivery (`/api/driver-app/loads/:id/paperwork/:docId`).
- **Service and repair records** (`vehicle_service_records`): cost, shop, odometer, invoice or receipt. Company adds / removes any (web API + owner app); the vehicle's driver adds from the driver app and removes their own for 24 h. Official vehicle documents stay company-only upload, driver view.
- **Driver photo**: the driver sets it in the driver app (Account); their companies see it on driver cards and the driver page (`drivers.photo_key`, `/api/drivers/:id/photo`).
- **Vehicles with no tracker** show on the app's Vehicles list ("No tracker" chip and grey cards) and open their documents and service records.
- Also fixed: four app unit tests that only passed on 2026-12-10 (`loadLine` without a fixed clock).

**Website (built and tested 2026-12-11):** Drivers › Loads chips by stage and the new sorts; Team / FCFS / Archived tags on list rows; New load and Edit load dialog with "no appointment (FCFS)" per main stop (Closes time) and "+ Team driver"; a finished load's "Edit details" dialog; Archive / Bring back from the list menu and the load page; Delete only for a load that never started; Service & repairs on the vehicle page (Vehicle paperwork tab); driver photos on the Drivers list and driver page. Playwright: `e2e/loads-v31.spec.ts`.

**Still to do:**
- App Vehicles filter sheet (N5b); app load cards with Team / FCFS tags (N1, N1b).
- Extra stops: the FCFS switch is on the first pickup and final delivery in the web dialog; extra stops keep it when set from the app.
- Load packet PDF and customer tracking page: say "No appointment (FCFS)" with the open hours.
- Store build 3.1.0 (owner). Must include the simulator fixes below.

**iPhone simulator check (2026-12-11, local demo data, owner account and driver account):** loads list chips and sorts, New load (FCFS, team driver), finished-load edit, archive, company document upload, vehicle service records (owner and driver, with a receipt photo), driver photo, driver paperwork view and remove all work. Not walked through on the simulator: creating a load to the end, the map tab, a broker account. Found and fixed (`fix/mobile-v31-simulator-findings`):
- **File picker never opened on iPhone** from the new "where is the file" sheet (company document, service receipt, driver photo): the camera / photos / Files screen was asked for while the sheet was still closing. `FileSourceSheet` now waits for the sheet to go.
- **Numbers typed on a Hindi, Punjabi or Arabic keyboard were refused or dropped** (service cost "Enter the cost as an amount"; the mobile number field stayed empty). New core `latinDigits`, used by `parseServiceCost`, the phone rules (`checkPhone`, `nationalDigits`, `formatNational`), code boxes, date and odometer fields, and the server's odometer check.
- **Just-sent driver paperwork had no View / Remove until the screen was reopened**: the upload answer (`POST /api/driver-app/loads/:id/paperwork`) now lists the files like GET.
- "Appointment | No appointment (FCFS)" switch wrapped onto two uneven lines: one centred line (`BigSwitch small`). Add-a-repair form got its Cancel button. The vehicle documents page said the same sentence twice when empty.

## UI rules bugs fixed (dialogs fit 1366×768, dark mode contrast, copy) · 2026-12-11 (PR open on release/2026-12-11; web deploy only)
Fixes U-1 to U-7 from the UI rules suite (`apps/web/e2e/ui-rules.spec.ts`, root CLAUDE.md rule 9); its `KNOWN` list is now empty, so every customer group (Fleet / Broker × Org Admin / Dispatcher / Viewer × light / dark) and the console pass.
- **U-1** Load "Paperwork" dialog (Loads row menu, driver page): `PaperworkPanel dialog` layout, 1100 px wide, no inner scroller; pickup and delivery side by side with smaller tiles, an empty "Fuel receipts" box is one line, the Load packet column 380 px. The whole dialog and "Send now" fit 1366×768 for every role. The load page's Paperwork tab is unchanged.
- **U-2** Console "Edit customer": wide form, three fields to a row (time zone over two columns, new `twoThirds` on `FormDialog` timezone fields). "Change plan": `lg` dialog, plan beside "Includes", trial beside the note. Save is in view at 1366×768.
- **U-3** "Add pickup" / "Add delivery" (`addButton` in `loads/intermediate-stops.tsx`): `bg-transparent`, so dark mode no longer gets the browser's grey button face.
- **U-4** Late ETA on the load page uses `text-danger`; the live loads map's status chip uses `ink()` (lifted toward the text colour in dark mode) instead of raw `#b91c1c`.
- **U-5** New token `--color-danger-foreground` (white in light, `#1f0707` in dark) for text on a solid danger fill: `Button variant="danger"` (console "Archive…"), the alerts "New" badge, the bell count, the live map "Power cut" chip and the dashboard's red icon tiles.
- **U-6** Dashboard recent trips screen-reader line: `tripsSinceText` (`lib/dashboard-model.ts`, unit-tested) reads "Trips in the last 24 hours, since Dec 9, 1:04 PM PST" in the company zone and clock instead of an ISO timestamp.
- **U-7** E-mail recipients in "Add maintenance reminder" and "New report email": one line per person (name first, the rest truncated, full "Name <email>" in the tooltip), so no row is cut in half.
- **Open (owner decides): U-8** pick lists that scroll inside a dialog that itself fits (Assign a load, Change driver, New load · who drives it?, Assign tracker to a vehicle, console Move to another customer). Reported as "scrolling-list" notes, not failures.
## Android: sharing did not come back after the app was killed · 2026-12-11 (PR open; store build only)
- Found on the Android emulator while recording the Play declaration video: after the app is swiped away or force-stopped, opening it again did not restart background sharing. Expo still reports the location task as registered, so `startTracking` returned early; the foreground service and its "Sharing location with …" notice were gone and nothing was sent while the app was closed.
- Fix: core-free helper `sharingStartAction` in `apps/mobile/src/driver/model.ts`; on Android the first start of each app run restarts a registered task (queue of unsent points kept). iOS unchanged.
- Verify on a phone after the store build: sign in as a driver, swipe the app away, reopen → the "Sharing location" notification is back and the web map gets new points with the app closed.
- Note: on an emulator the "Allow notifications" step never shows Android's prompt because `registerDriverPush` skips non-devices (`Device.isDevice`); real phones are asked.

## Edge-case bugs fixed · 2026-12-11 (PR open on fix/matrix-bugs; web deploy with migration 0058, then a store build for the app part)
All 16 bugs from `apps/web/tests/edge-cases/bugs-edge.md` are fixed and their `it.fails` marks removed (status table there). Integration tests `apps/web/tests/integration/edge-case-fixes.itest.ts`.
- **E-12** `POST /api/drivers/:id/app-signout` checks the driver belongs to the company (404 otherwise, nothing written); every `driver_app_status` update is scoped by organization.
- **E-04** On time / late is judged at the arrival at the final delivery (`loads.delivery_arrived_at`, the position's own time; core `deliveryPunctuality(status, endedAt, appt, arrivedAt)`); `ended_at` of an automatic delivery is the time of the position that ended it. Migration **0058** adds `delivery_arrived_at` (backfilled from the timeline for delivered loads) and `version`. The app reads the server's `delivered`, so it needs no change.
- **E-07** Positions recorded more than 2 min before the load was created don't move it (`applyLoadPositions`).
- **E-08** Accept / Decline are one conditional `UPDATE … RETURNING` each (open status, nobody accepted, still this phone); the loser gets 409; only the winner writes the event and the billable load (one transaction).
- **E-09** Declining a load that is already under way (picked up, then handed to this driver) gives it back to the company without a driver ("Needs a driver", still in transit, version bumped); a new request declined before pickup still ends the load.
- **E-10** Load edits carry `version` (on load DTOs): Edit load popup, load form page and the owner app's Edit load send it; a different current version → 409 "Someone else changed this load — reload to see their changes". No version (older app builds) → accepted as before. Positions don't change the version.
- **E-11** `assertCanAdd` takes a per-company advisory lock (`pg_advisory_xact_lock`) inside the insert's transaction (vehicles and loads now insert in it; drivers and members already did). Replaces `FOR UPDATE` on the organization row, which also blocked inserts whose foreign key share-locks that row.
- **E-13** Trips and activity reports read no further back than the plan's history days (`limitedFrom` on the trips report).
- **E-02** A NUL character anywhere in a JSON body is a 400 with a plain sentence (`readJson`, `lib/text-input.ts`); search boxes drop it. Safety net: `errorResponse` answers Postgres "bad input" errors (22021, 22P02, 22003, 22008) with 400 instead of 500. **E-01** packet with a non-UUID id → 404. **E-03** alert ids past `Number.MAX_SAFE_INTEGER` → 400.
- **E-05 / E-06** The packet PDF prints full dates with the year (core `stopDocTime`, never "Today") and "Completed" in the delivery's zone.
- **E-14** Every CSV starts with a UTF-8 BOM (core `CSV_BOM`: loads, vehicles, drivers, driver loads, trips, activity, live map, platform billing). **E-15** Loads CSV: a zone column after each time (Pickup zone, Delivery zone, ETA zone) instead of one "Time zone".
- **E-16** The packet PDF embeds Noto Sans (Latin incl. Polish/Vietnamese, Greek, Cyrillic; regular + bold), Noto Sans Gurmukhi and Devanagari, subset per PDF (`lib/load-packet-fonts.ts`, OFL in `lib/packet-fonts-OFL.txt`; `@pdf-lib/fontkit` + `regenerator-runtime`). A packet with a Punjabi and a Polish name is ~65 KB. Letters no font has (Chinese, emoji) print as "?".
- **Open:** e2e `loads.spec.ts` "free basic limit" fails when the seeded Free Basic company starts below 5 of 5 loads (the "assigned to" toast is gone after the 12 s wait for the limit dialog); passes when run again at 5 of 5. Test timing, not product.

## Edge-case testing · 2026-12-11 (PR open on fix/matrix-bugs; tests only, no product change)
Exploratory edge cases (time-travelled load lifecycles across zones and DST, alerts, exports, concurrency, odd input, tenancy) against a production build. Bug list with steps and suspected files: `apps/web/tests/edge-cases/bugs-edge.md` (S1 1, S2 4, S3 10, S4 1). Server suite `apps/web/tests/edge-cases` (`vitest.edge-cases.config.ts`, how to run in `helpers.ts`); unit tests `apps/web/src/lib/edge-cases.test.ts`. Known bugs are `it.fails` with ids E-01..E-16; remove the mark when the fix lands.
- **Fixed** 2026-12-11 (entry above).

## Test matrix bugs fixed · 2026-12-10 (PR open on release/2026-12-10-b; web deploy, then a store build for the app parts)
Every bug from the test matrix (`apps/web/e2e/matrix/bugs-matrix.md`, status table there) is fixed and its `test.fail` / `it.fails` mark removed. W-1, W-2, W-8, M-1, M-3 and most of W-6 were already fixed by #188-#190.
- **W-7 phone loads take turns** (core `phoneLoadTurn`, web `lib/phone-load-turns.ts`): opening the driver app starts only the driver's current load (nothing under way: the one already started, else the soonest pickup); the phone feeds positions only to it. Other loads the driver has say **Starts later** on the website (lists, load page, map, dashboard "on the road" count), the owner/broker apps and the driver app, with no position, ETA, late-to-pickup, "no signal" or late alerts from the phone's other load. Loads already started by the old rule show the same way (no data change). `startsLater` on load DTOs. Integration test `phone-load-turn.itest.ts`.
- **W-5** `late` on load summaries and driver loads (late ETA or missed appointment), also with a stale position. **W-6** delivered loads say "1 h late" / "On time" on the load page. **W-4** "Ended" in the delivery's zone, named. **W-9** driver page: "Driving · 59 mph" only from a fresh fix (core `driverStatus`), else "Last seen … ago".
- **R-1** a plan without the module (GPS on RIO Broker) answers `FEATURE_LOCKED` ("This isn't in your plan…", `details.feature: "gps"`), like a locked feature; the upgrade dialog opens. Roles without the permission still get the plain 403.
- **V-1** Add renewal / New report email / Add maintenance reminder fit 1366×768. **V-2** short names wrap instead of an ellipsis. **F-1** Add vehicle field limits. **F-2** form messages clear when the form changes. New load / Edit load with an added stop and no address says "Choose an address for every stop.".
- **App** (store build): `time()` / `stopTimes()` need the zone (M-2), `DriverStop.timeZone` typed (F-3), `startsLater` loads read "Starts later" on the owner/broker cards.
- **Open:** none from the matrix. Production loads already started early by the old rule stay "tracking" in the database (shown as Starts later until their turn); changing them needs the owner's OK.

## App-flow test suite (phone app through the API) · 2026-12-11 (test PR on release/2026-12-10-b; nothing to deploy)
- **Suite**: `apps/web/tests/app-flows/*.test.ts` (`pnpm --filter @rio-gps/web test:app-flows`, config `vitest.app-flows.config.ts`; not part of CI). It plays the phone app with the app's own client (`apps/mobile/src/api/client.ts`) and formatters against a local server: driver sign-in (code, password, forgot), Today and current load, accept/decline/stop/resume, every stop of a 2 pickup + 2 delivery load by position reports (incl. queued and paused points), paperwork (BOL/POD/photos), fuel receipt (carrier load OK, broker load refused), my documents, reports, push token, sign out, delete account and sign up again; owner lists, create, edit under way, Change driver, assign/unassign truck, packet preview and email per part, file tickets, alerts and ack; broker list (filters, When), detail, packet, map points; and cross-checks with the website (stop times in the stop's zone, late/missed, load counts, Overview counts = `countFleet`). Run instructions are at the top of `tests/app-flows/helpers.ts`; emails, push and SMS are captured by `tests/app-flows/capture-outbound.cjs`.
- **Fixed (app-flow bugs, PR on release/2026-12-10-b; web deploy, then a store build for the app parts)**: (1) one rule in core (`loadLook`, `loadSignalNote`, `LOAD_SIGNAL_WORDS` in `packages/core/src/loads.ts`) for web `loadLook`, the owner app's `loadState` / `loadMeaning` and the broker app's `brokerChipsOf`: Late (late ETA or missed appointment) wins over Location off / No signal / Sharing stopped for the pill and the Late chip; the location problem is a second line ("About 20 min late · Location off · last seen 47 min ago", the load page's red line, the broker progress line keeps "Missed … appt"). (2) `PATCH /api/loads/:id`: a reached extra stop is locked whole (core `reachedStopChange`: kind, place, name, address, appointment to the minute, number, radius, zone when sent); any change, a move or a removal answers **409** "Stops the load already reached can't change (name, address, time, number or radius)…" (was 400 for moves). (3) core `loadSignal`: a signed-in phone with nothing heard since the load started is not stale until `LOAD_STALE_MINUTES` after the start (the driver app's rule); the load reads "Waiting for first location" (owner app, web dashboard and loads map), and a missed appointment still reads Late. (4) Web lists (`DataTable`): a row's Manage menu closed under the user right after the page loaded and every 30 s (the Drivers columns rebuild with the clock, and `flexRender` remounted every cell as a new component); cells now render through one stable `CellSlot`, so open menus stay open (`fleet.spec` "menu on a truck driver" passes). The suite frees its demo drivers first (`freeDriver`): the seed gives each a load under way, so with #193's one-phone-one-load rule the flow's load would wait as "Starts later".
## Appointment time zones and missed appointments · 2026-12-10 (PR open; web deploy, then a store build for the app parts)
Customer case: Rio Panjeta Trucking (company zone Pacific), load 4903116-1, delivery 1771 Oldmans Creek Road, Swedesboro NJ, Dec 10 10:30 AM EST. The web said "Dec 10, 10:30 AM EST", the driver app "Thu, Dec 10 · 10:30 AM" (no zone), the owner app "Appt 7:30 AM" (Pacific, no zone, no date); the driver missed it and the load stayed green "In transit" with no warning.
- **One formatter** (`@rio-gps/core/stop-time`): `stopTime(place, at, format, short, now)` now reads "Thu, Dec 10 · 10:30 AM EST" / "Today · 10:30 AM EST" (short: "10:30 AM EST" only when it is today at the stop, else the full form); `stopHour` for time pickers; `viewerTime` for the optional "7:30 AM PST your time" line (web load page, owner app load page Stops, alert emails). Every existing `stopTime` caller (web lists, load page, popups, driver pages, map cards, track page, packet PDF, emails; owner, broker and driver app) picks it up. Owner app `time(iso, tz)` with a zone now names it; arrived/left/delivered times, the load timeline and the app's reached-stop lines use the stop's zone.
- **Missed / late** (`@rio-gps/core/appointments`): `appointmentStatus` (the stop the load is heading to; missed = now past appointment + 15 min grace and not reached; late = ETA past it), `appointmentWords`, `lateAlertWords`, `driverLateMessage`, `etaWithAppointment` (the wire ETA turns `late` once missed, so older app builds go red too). Load DTOs (`/api/loads`, `/api/driver-app/loads`) carry `appointment`. Web: Late status + "Missed … appt · … ago" badge on lists and the load page, popup stop says "Late · missed appt", loads map, Drivers → Loads, dashboard counts (`isLoadLate` in `lib/load-meta.ts`). Apps: owner/broker/carrier cards and pills, driver Today pill red with "Missed 10:30 AM EST appt · 1 h 12 min ago"; the app works it out on the phone so it turns late between refreshes.
- **Alerts** (`runLoadChecks`): one `load_late` per stop for late or missed (details: `missed`, `appointmentAt`, `timeZone`, `minutesAgo`), claimed in `loads.late_alert_target` (no migration); plan Alerts lock and email settings as before. Missed alerts only within 12 h of the appointment (`MISSED_ALERT_MAX_MINUTES`), so old open loads don't page anyone on deploy. ETA-based lateness now needs a fresh position (12 h), like the screens.
- **Driver push** (`lib/load-late-push.ts`): once per stop, with the company alert: "Delivery appointment at 10:30 AM EST — you're running about 40 min late. Call dispatch if needed." to the load's driver phone and, for truck loads, the app drivers on that truck (signed-in, not revoked sessions with a push token). Tapping it opens the load (new app build).
- **Not changed**: the shipper tracking page keeps the raw ETA ("Running later than the appointment" only from the estimate); the dashboard panels (other PR) keep their own late words but count missed loads as late.
## Live findings: dashboard counts, slow lists, speeding alerts, forms · 2026-12-10 (PR open; web deploy, then a store build for the app parts; migration 0057)
- **Dashboard tiles = donut = map chips** (finding 1). Cause: the tiles counted with web `fleetState`, which called a tracker that reports but has no GPS position yet "No signal"; the map chips (`mapState`) and the Vehicles list SQL call it Stopped. And the tiles had no Power cut tile, so they summed to 9 of 12. One rule now: core `trackerLiveState` (used by `fleetState`, `mapState` and the app's `fleetState`); tiles, donut and chips all use `countFleet`; a Power cut tile shows when the count is above 0, so the tiles always add up to the total. The app keeps four chips and counts Power cut under Stopped (sums to the total).
- **Header copy** (2): "0 of 12 vehicles moving · 12 active loads (11 on the road)" (`lib/dashboard-model.ts`); the app's Overview says "6 of 8 moving".
- **Slow Drivers / Vehicles / load page** (3): not reproduced locally (20 k loads, 19 k old device assignments, 1 M history rows: every page 40-150 ms before and after). Query count is fixed per page (new `list-query-budget.itest.ts`). Done anyway: independent queries run in parallel (Vehicles page, Drivers join code, load page + map access, load phone signal, paperwork counts), and migration 0057 adds indexes for per-row lookups (`device_assignments(vehicle_id)` open, `drivers(phone_device_id)`, `gps_devices(organization_id)`, open `loads(organization_id, vehicle_id)`). **Open:** measure on production with `log_min_duration_statement` or timings in the server log; the owner's 6-20 s are most likely outside these queries (server load, e.g. the speeding-alert flood below, or cold start).
- **Drivers table** (4): long names wrap to two lines (table and phone list), like the app.
- **Speeding alerts repeating** (5): core `evaluatePosition` speeding fires once per episode; it re-arms only after 2 min below the limit − 8 km/h (5 mph), or a slow point 15 min after the last alert. Zone enter/leave use core `geofenceSide`: within 50 m of the edge (a fifth of a small zone) the last clear side stands. Existing alerts are not deleted (production data needs the owner's OK).
- **Form messages** (6): New load "Enter the load number." follows the fields (`newLoadMissing`, `useClearOnChange` in `lib/client/form-errors.ts`); other messages clear when the form changes. Same for the load form page.
- **View as customer** (7): no My account tab or user-menu item in customer view; /settings/account there explains it and offers "Exit customer view and open My account". Delete account is never offered to a platform admin (the API already refused it).
- **Not changed:** `/loads` logs a React streaming error (`$RS … parentNode`) in the browser (seen locally, not related to this PR).
## Edit load popup: page went blank after "Add delivery" · 2026-12-10 (PR open; web deploy only)
- **Bug**: in the Edit load popup (load page "Edit load", Drivers & loads row menu "Edit load"), "Add delivery" left the whole page blank (only the grey page background) for 10–20 s in Chrome on Windows and Mac; DOM and JS were fine, nothing was painted or clickable. Came in with 55253eb (2026-12-09), which laid out the stop rows with CSS container queries (`@container` on the Stops box, `@md:` / `@3xl:` on the rows).
- **Cause**: a Chrome rendering bug with container queries. Reproduced locally in Chrome 158 on a production build: after "Add delivery" every screenshot was the bare background and `elementFromPoint` hit only `<html>`; the same click with `container-type: normal` on the Stops box, or with this fix, paints at once. The backdrop blur, the dialog transform/animation and the MapLibre map behind were each ruled out.
- **Fix**: no container queries. `useStopsLayout` (`apps/web/src/lib/client/stops-layout.ts`, unit-tested) sets `data-stops="stack|two|wide"` on the Stops box from a ResizeObserver (same widths as before: 448 px / 768 px), and the rows use `group-data-[stops=…]/stops:` classes. Same layouts as before in the popup, the New load popup and page, and the Edit load page. The mobile app (React Native) is not affected.
- **Test**: `e2e/loads.spec.ts` "Edit load popup: Add delivery / Add pickup keep the page painted" (load page and list row menu). Don't bring container queries back into dialogs.
## Test matrix: forms, cross-surface times, roles × plans, visual · 2026-12-10 (PR open, tests only)
- New Playwright specs in `apps/web/e2e/`: `forms-loads`, `forms-fleet`, `forms-account`, `forms-inventory` (fails when a new form/dialog file is not in `e2e/matrix/forms-inventory.ts`), `consistency-loads` (web list/page/driver page/map, `/api/loads`, `/api/v1/loads`, `/api/driver-app/loads`, packet PDF + captured email), `roles-plans` (4 roles × RIO Complete / RIO Fleet Free / RIO Broker), `visual-matrix` (26 pages × 1366/1920/390 × light/dark, dialogs at 1366×768). Add-row buttons are checked by pixels (blank-paint detection) and a hit test, not only the DOM.
- Seed: `apps/web/e2e/matrix/seed-matrix-tz.mjs` (Matrix Pacific Freight, company zone Pacific, stops in Eastern/Central, logins `matrix-tz-*@example.com`). Mobile: `apps/mobile/src/loads/zones.matrix.test.ts` (stop times across zones on every formatter) and `zones.live.test.ts` (renders the live API snapshot with the apps' own functions; `MATRIX_LIVE=…`).
- Known failures are marked `test.fail` / `it.fails` with ids from `apps/web/e2e/matrix/bugs-matrix.md` (W-1 Edit load popup paints blank after Add delivery, W-6 load page never says late, M-3 owner/broker apps miss "late" without an ETA, W-5 late lost when the position goes stale, W-7 opening the driver app starts every phone load, W-2, W-4, M-1, V-1, M-2). Remove the mark when the fix lands. All fixed on fix/matrix-bugs (entry above): no marks left.

## Release open items: drivers vs loads, Change driver, app counts, driver Map · 2026-12-10 (on PR #187; web deploy, then a store build for the app parts)
- **Driver card and load card agree** (Priya Nair, PO-4464: "Driving · 60 mph" vs "Location off · last seen 47 min ago"). Cause: the load card used only the load's own last position, the driver card the phone (`driver_app_status` + the phone's `current_locations`); the demo seed also gives PO-4464 a 42-minute-old position while Priya's phone drives. One rule in core `loadSignal` (`@rio-gps/core/loads`): for a phone-tracked load of one of the company's own drivers, the phone's state decides (checking in with location on = not location off; location off, silent or signed out = location off) and its newest position since acceptance counts. Used by every load summary (`summarizeLoads` / `loadPhoneSignals` in `apps/web/src/lib/loads.ts`: Loads, load page, Drivers list, driver page, live map). App state rule moved to core `phoneAppState`. Driver cards (app and web Drivers table) now say "No signal / Location off · last seen 47 min ago" (core `driverLastSeen`). The "no signal" load alert (runLoadChecks) still counts from the load's own last position.
- **Change driver** (app sheet and web dialog): a load not accepted yet reads "Request sent · PO-4462", not "on PO-4462" (core `driverWork`, the Drivers list's load vs `request` rule).
- **App counts = website counts**: Overview tiles/"6 of 8 on the road", Vehicles tab, map chips and fleet sheet count trackers only with core `countFleet`; drivers' phones still show on the map under All.
- **Driver app Map**: a load that follows the truck shows "Truck 101" at the truck's last position, plus "You" only from a fresh phone fix (30 min); phone loads use the phone (`driveMarkers` in `apps/mobile/src/driver/model.ts`).

## Driver app API: server and driver-app bug hunt fixes · 2026-12-10 (PR open; web deploy, then a store build for the app parts)
- **Account deletion (H1)**: `deleteDriverAccount` also deletes the `driver_accounts` row (password, email, reset link) and the files the driver added on their own record. The old email/number + password no longer sign in; the same number or email can sign up again cleanly.
- **Sign-in company (M1)**: `chooseSessionRow` (`apps/web/src/lib/driver-vehicle-model.ts`, tested) picks the row a sign-in belongs to: accepted company with an open load → accepted company that assigned a truck → the only accepted company → the driver's own account → first company accepted → oldest pending request. Never "edited last". `settleDriverSession` uses the same rule.
- **Driver documents (M3, M1 knock-on)**: drivers add, replace (`PATCH /api/driver-app/documents/:id`, new file and/or expiry) and remove their own documents. They are kept on the driver's own record (the `self` row, created when missing) and every company the driver accepted sees them (marked "added by the driver", the company can't remove them); pending, declined and left companies don't. Company-added documents show to the driver read-only.
- **Load actions (M2)**: `POST /api/driver-app/loads/:id` answers with the same list as GET (`driverLoadList`: 7-day Done list and Docs counts).
- **Dates (M4)**: `isDateOnly` / `parseDateOnly` in `packages/core/src/dates.ts`; web zod pieces in `apps/web/src/lib/date-input.ts`. Driver profile, company driver form, driver and vehicle document expiry, renewals, alert list days and map free-until answer 400 "Use a date like 2027-05-31" for impossible dates. The app uses the same rule.
- **Pending companies (M5)**: profile edits go to the driver's own account and accepted companies only; accepting a request copies the driver's email and licence to that company. A sign-in sitting on a pending row moves to the driver's own account when they edit the profile.
- **Push (M6)**: saving a push address clears it from every other session.
- **Delivered loads (M7)**: `LoadSummaryDto` carries `endedAt` and `delivered {late, lateByMinutes}` (`deliveryPunctuality` in core, ended time vs delivery appointment, `LATE_GRACE_MINUTES`). App carrier and broker lists show "Delivered <time>" from `endedAt`, "On time" or "X late", and both "When" windows filter finished loads by delivered time. Web driver profile on-time uses it too. Note: the dashboard's "On time this month" still uses arrival at delivery, not the delivered time.
- **Reports units (M8)**: `/driver-app/stats` sends `units` (company units; own account: by the number's country); My reports opens in them.
- **Fuel receipts (M9)**: allowed on the driver's own carrier loads for carrier plans and full plans with GPS (RIO Complete, GPS + Loads), never broker or outside loads (`isCarrierPlan`, same rule as truck documents).
- **Lows**: forgot password by email returns only "(•••) •••-0142"; demo numbers 555-01xx get their code back only outside production unless `RIO_DEMO_DRIVER_CODES=1` (the platform "Test driver numbers" list still works, e.g. for store review: add the reviewer's number there before a submission); sign-in answers say "RIO GPS" for independent drivers; load cards name the load's own truck (`vehicle` on the DTO) and say "(broker)" only for broker-plan companies (`from.broker`); Done day headings use the delivery stop's zone like the times; Arrived/Left times name the zone; "Left · From you now" goes through the pickup before pickup; paperwork of Done loads (7 days) opens read-only, adding after 24 h says why; Today and Loads show no zeros while loading and an error with Retry; segmented control, Call and small driver buttons have 44 pt tap areas.
- **Not done**: the Drivers card "New load" small button (`src/loads/CarrierCards.tsx`) is in another open PR's files; L12 (tests reaching map/Expo hosts) not changed.
- **Demo seed**: drivers are not members of broker companies (broker loads are outside loads), under-way loads have `stop_index 1`, and every demo company has its own 555-01xx numbers (the first company keeps the listed ones; the logins file lists each company's numbers).

## Driver app: simulator bug fixes (Today, sign-in, Map, Account) · 2026-12-10 (PR open; web deploy, then a store build)
- Today "Your load now" (`todayLoads` in `apps/mobile/src/driver/model.ts`, tested): a load under way on the driver's own truck first, then from that truck's (or this sign-in's) company, then any other; in transit before at pickup before at delivery; then soonest pickup. Up next lists only loads that haven't started (never one at a stop), soonest pickup first. The Loads tab, load details and Map use the same rule. Server (additive): `GET /api/driver-app/loads` sends each load's `vehicleId` so the app can match the assigned truck.
- Same route from several companies: loads collapse only when the id is the same; every Today, Up next, Loads and Done card names its company (shortened: "Dhillon Transport Inc." → "Dhillon Transport").
- Next stop says appointment, ETA and "On time" / "About X late" on one line; a passed appointment the driver hasn't reached says late (pill and line) even without an ETA. "Moving · speed" stays as before (company units).
- Forgot password (text-code path): "Choose a new password" now comes right after the code, before the location and notification screens (`driver/setup` shows `SetPassword` first; the form moved to `src/driver/SetPassword.tsx`). The reset code screen no longer says "Nothing is shared until you accept a request."
- Create driver account: any field change clears the server error; the strength bar follows the field (empty → no bar), and the field re-reads its text when editing ends (iOS strong-password sheet).
- Sign-in screens: every filled button is navy; only driver sign-up (D1 Continue, V3 Create account) keeps the orange accent the canvas shows. Phones show as "(905) 555-0142" (shared `displayPhone`) on Account, profile, setup, the code screens and Call dispatch rows. Add a document has Cancel in the header. Delivered pill is green (meaning `delivered` → good tone). Driver Map shows "You" (the phone's fix, else the last position a phone-tracked load has) and fits you and the next stop.
- Checked, not changed: location sharing. The server shares the phone's position with every company whose request the driver accepted (`app_link = active`), all the time while signed in; pending, declined and left companies get nothing. That is the documented owner decision (decisions log 2026-11-25 "shared all the time while signed in" and 2026-11-26 driver-first "nothing is shared until the driver accepts"). "12 companies" in the simulator is demo data: the seed marks the demo number active in every demo company. The Account count already counts only accepted companies. The stricter rule ("only while an accepted load or work request is active, or on that company's truck") would need an owner decision first.
- Also checked: Add fuel receipt only on the driver's own carrier's loads (server `canAddFuelReceipt` = own company with a carrier plan; app also needs `kind = own`, not delivered). Paperwork upload after delivery: allowed 24 h (server and app agree).
## Web: loads, alerts, exports and emails from the web bug hunt · 2026-12-10 (PR open; web deploy only)
Items from the bug hunt of 2026-12-10 (1, 2, 3, 6, 7, 11-21). Others (layout, form validation, console, login, e2e, driver API) are in parallel PRs.
- **One send per click** (1, 21): `lib/client/single-flight.ts` (`useSingleFlight`) ignores a second click while the request runs: load packet Send, New load / Edit load (dialog and page). Server: an identical manual packet (same part, files and addresses) within 30 s answers 409 "This was just sent…" (`claimOnce` in `lib/rate-limit.ts`, Redis `SET NX`; released if nothing was sent; allowed if Redis is down).
- **Paperwork header Upload** (2): asks "What is this file?" (every item with its stop, missing first, then Other document; `lib/paperwork-upload-model.ts`). No first-missing default.
- **Plan locks in background emails** (3): `planAllows(org, feature)` in `lib/plans.ts`. Alerts locked: no push or email for any alert (load or fleet); the event is still stored. Maintenance locked: no maintenance or renewal emails (the state change is still recorded). Emailed reports locked: no scheduled report (period stays unclaimed).
- **CSV exports** (6): `@rio-gps/core/csv` (`csvFile`, `csvTime`, `csvZone`, status words). Loads (server export and the Drivers → Loads selection), Vehicles, Drivers and the driver page CSV: times in the company zone as "2026-12-10 05:52" plus a Time zone column, statuses as on screen ("No signal", "No app yet", "Driver's phone · Moving"), driver page distance in the company unit.
- **Live alerts on broker plans** (7): the Alerts page opens `/api/locations/stream?only=alerts` (alerts.read + Alerts feature, no locations.read; alert events only). Same path, so Caddy's SSE rule (no compression/buffering) applies; no infra change.
- **Emails** (11-15): admin reset is its own template ("An administrator at <company> reset your password", "expires in 24 hours"); alert map links rounded to 6 decimals and long delays as "1 h 27 min"; lead emails titled "New sign-up" / "Upgrade request" / "Pricing request" with empty values left out; maintenance email uses "Due date: Oct 31, 2026 (5 days ago)" and whole miles/km like renewals; packet and driver reset emails use the branded layout (`loadPacketEmail`, `driverPasswordResetEmail`).
- **Reports** (16): picker and weekly email in natural order (`@rio-gps/core/sort`), labels never "Truck 104 (Truck 104)" (`lib/report-devices.ts`), period labels "Thu, Sep 24, 2026" / "Nov 30 – Dec 6, 2026" (core `schedule.ts`).
- **Mark all as seen** (17): "seen" is company-wide in the data model (`alert_events.acknowledged_at`), so the copy says so ("3 new alerts not yet marked as seen by your team", "Mark all as seen for the team"). Per-user seen would need a new table: not done.
- **Dashboard** (18, 19): the header link to /reports is "Reports" (it never exported). Tiles, donut and the "Fleet live map" chips count with core `countFleet` (trackers only; a driver's phone is a driver), so they agree; the small map leaves phones out.
- **Coordinates as a stop** (20): the address book never stores a numeric name; a coordinate-only stop gets the street address found for the spot, else "Pin at 42.98490, -81.24530" (`placeForBook`, `placeTitle`); Settings → Places shows old rows the same way.
- Tests: unit (core `csv`, `sort`, `schedule`, `vehicle-status`; web `email-templates`, `vehicle-csv`, `report-devices`, `paperwork-upload-model`, `load-places-model`, `single-flight`, `alert-meta`, `web-bugs-guard`), integration (`plan-locked-emails.itest.ts` new; `paperwork`, `sse`, `email`, `signup`, `entitlements`, `load-list`, `saved-places`, `report-schedules`).
## Web: layout, forms and console fixes from the bug hunt (items 4, 5, 8-10, 22-33) · 2026-12-10 (PR open; web deploy only)
- **Phones** (4): the top bar fits 360 px (logo hides under 380 px, Upgrade becomes an icon, colour mode moves to My account → Appearance on phones); page and dashboard actions wrap; Trip history toolbar and range picker, the driver page tabs ("Trip history / Live map" wrap to their own line) no longer push the page sideways. Checked with Playwright at 390 and 360 on every customer page, three plans and the console: no horizontal scroll.
- **Dialogs at 1366×768** (5): Add maintenance reminder (736 → 630 px: three columns, two-column people list), New report email (736 → 638), Console → New plan (wide three-column form, 736 → 635). Every dialog opened from the main pages (customer app on three plans and the console) was measured; none scrolls now.
- **Sign-in and passwords**: empty or half-typed sign-in is checked on the device ("Enter your email." / "Enter your password.") and never uses a sign-in attempt (8); a wrong current password says "Your current password is wrong." under Current password (9); an invite / reset link that was used or ran out shows "This link was already used or has expired" with Sign in / Get a new link instead of the form (28, `lib/password-link.ts`); forgot password is 5 per 15 min per email + 20 an hour per IP (29).
- **Vehicle paperwork** takes HEIC/HEIF like driver and load paperwork, and every FileDrop uses the same accept list and message (10).
- **Plans** (22, 27): Upgrade, the plan badge, the menu card and "Request upgrade" show only when a higher plan exists (`canUpgrade`); Cameras is locked only when the plan locks it; locked features answer FEATURE_LOCKED everywhere (alert rules, zones, maintenance, trackers).
- **Console** (23-25): overview, customer list and plan stats leave out the hidden "RIO GPS drivers" company; address lookups work for a platform admin (All drivers); New customer starts on a paid plan with trackers (RIO Fleet / RIO Complete, never "first in the list") and the "Next:" line fits the plan (no "register their GPS devices" on a broker plan).
- **Messages** (26): odometer "can't be negative", "Enter a speed limit for a speeding alert.", "Choose a zone shape: circle or polygon.", "Pick the last service date." (missing vs not a real date); zod's discriminator text is turned into words for every schema.
- **Hydration #418 on /drivers** (30): "12 min" texts and licence days now use one clock (`useNow`: the server's render time while hydrating) and the company's calendar day (licence days parsed "…T23:59:59" in the device's zone before). Driver page too.
- **Small**: history panel reloads when the driver changes (31); dark mode map zoom / compass / attribution and the load page "Deliver by" tile wraps (32); e2e specs read `E2E_BASE_URL` everywhere and keep cached sign-ins / logs in a scratch folder per server (`e2e/base-url.ts`; no more `/tmp/agent-*` paths or a hard-coded `admin.json` from another machine) (33).
- Tests: unit `auth-form-checks`, `validation-schemas`, `new-customer-model`, core `isHigherPlan`, nav cameras; integration `email` (reset limits, used link), `entitlements` (FEATURE_LOCKED, canUpgrade), `admin` (console geocode), `customer-status` and `plans` (internal company excluded), `driver-app` (HEIC vehicle paperwork).
- Owner to confirm: Cameras open on plans that include it (changes the 30 Nov decision).

## App: fleet-owner and broker fixes from the simulator pass (bugs 15-22) · 2026-12-10 (PR open; web deploy, then a store build)
- **Long driver names** (15): the Drivers card gives the name its own width (up to two lines); the status pill wraps below it. Load cards show the load # on the first line and the route on its own line (two lines max), so "Guelph → Indianapolis" is never cut and the number stays visible (19).
- **Units** (16): `townText` moved to `@rio-gps/core/place-text` with the unit required; web (`lib/town-text.ts`, `use-address.ts`) and app (`src/map/town.ts`, `useAddress` reads the company's unit from `useFleet`) use it, so "mi" or "km" follows the company, never the truck's country.
- **No raw coordinates** (21): web `placeText` and every app fallback (driver and load cards, broker card, load and driver pages, vehicle row / page / map card, alert page, trip stops) say the street, the nearest town or "Location received" + time. The alert page now shows the address too.
- **Drivers vs Loads** (17): `GET /api/drivers` `load` = accepted (or truck) load only; new `request` = newest load sent to the driver's phone and not accepted. App: "Request sent · PO-4470 · 5 min ago" (tap opens the load), new-load picker "Request sent · …", No load filter excludes requests; works with old servers too (`currentLoad` / `pendingRequest` in `carrierModel.ts`). Web Drivers table shows "Request sent · REF"; New load page says "request sent for REF".
- **Counts while loading** (18): Drivers/Loads chips, the Drivers | Loads switch and the live-map / fleet-sheet chips show no number until loaded (never "All 0").
- **Broker map** (22): the dot comes from `loadMapPoint` (last position; pickup only before the start; never the delivery); picking a load centres on its own dot from the data and keeps its label on top. The code already used the last position, so the Chicago dot in the sim was most likely a stale pick/centre; recheck on the simulator.
- **Load page speed** (20): opens at once with the list's summary (`src/loads/summaryCache.ts`), the full load replaces it; paperwork is asked for after the screen opens. The 8 s was mostly the dev server compiling the route the first time.
- **Owner walkthrough (new)**: Change driver or truck on a load (`ChangeDriverSheet`, same rule as the website's Change driver), Unassign a driver from a truck (vehicle page), editing only a stop's time keeps its arrival radius (`mainStopPatch`), drivers list errors no longer look like "No drivers", Viewers no longer see Assign / Mark as read. Tests: `tests/integration/mobile-owner-actions.itest.ts` (every owner call with a bearer token), mobile `carrierModel`, `brokerModel`, `stops`, `summaryCache`, `town` tests, core `place-text.test.ts`.
- Not in the app (website only, by design): add / edit vehicle, upload vehicle or driver documents. The API calls are covered by the new integration test.

## App: chips kit and carrier Drivers / Loads cards (canvas F3, F2, O4, F4) · 2026-12-10 (PR open, needs a store build)
- Shared kit for every app screen (canvas MD "Chips"): `apps/mobile/src/components/chips.tsx` — `FilterChip` / `FilterChipRow` (38 high in a 44 tap area, count bubble, empty chips hidden except All and the chosen one), `StatusPill` (24 high, word + legend icon or dot, optional "· detail"), `InfoChip` (neutral name tag, icon or vehicle picture), `CountSegmented` (D9: each option in its own colour with a count), `StatusEdge`. Meaning → tone + icon as pure data in `chipMeaning.ts` (unit-tested: every icon exists in the app's icon sets, every tone reads at 4.5:1). The old `kit` `StatusPill` and `Chip` now draw these, so the Vehicles list (M8), vehicle card and live map filter chips use the same pills and icons.
- Load progress: `@rio-gps/core/load-progress` (`loadProgress`, `progressLine`, `wholeDistance`; percent, done/left, stop dot positions, "Stop 2 of 4 · 228 of 541 km done" in company units) ported from the web's `progress()`, which now calls it, so web and app agree. App bar: `apps/mobile/src/loads/LoadProgress.tsx` (inline for list cards, detail with the truck marker for load details).
- Carrier Driver + Load tab: Drivers | Loads with counts; Drivers (F3): search name/phone/truck/load, chips All, Driving, Stopped, No load, No signal or location off, Waiting for app, Licence due; compact cards with status pill + detail, Call and Locate, truck chip + load, progress bar + stop/ETA/on time or late, the full address (wraps, "Last seen:" when not live, tracker or phone icon), licence pill → documents. Loads (F2): search with a When control (Today, This week, This month, Any time; open loads always show), chips All loads, On the road, At pickup, Needs a driver, Starts later, Delivered, Paperwork missing; compact cards. Rules in `apps/mobile/src/loads/carrierModel.ts` (unit-tested). Driver page (O4): status pill, truck chip, where now, Call + Locate, load card, licence pill. Load page (F4): status pill, route + "+n stops", progress bar, where now, driver block with truck and Tracker/Phone chips.
- No server change: uses what `GET /api/drivers` and `GET /api/loads` already return. Locate opens the live map on the truck's tracker, or the phone's maps app for a phone position.
- Left: broker and driver-app screens adopt the kit (parallel PRs); "Send again" for a pending driver request and "Assign" on a load card with no driver (open the load for now).
## Mobile: broker Loads, Map card and Load summary as designed (B1, B2, B3) · 2026-12-10 (PR open, needs a store build)
- **B1 Loads** (`app/(tabs)/jobs.tsx`, broker mode): search "Load #, driver or city" with **This week / Today / All time** inside the box (`src/loads/WhenPicker.tsx`; active loads always show, finished ones by pickup time, else when made, from Monday or today in the company's time zone, the website's `windowStart` rule); filter chips with counts from the shared kit (`FilterChipRow`): All, On the road, At pickup, Late, Location off, Not started, Done (empty ones hide). The old count tiles are gone (the chips carry the counts). Sorted like the website's "Soonest".
- **Compact load card** (`src/loads/BrokerLoadCard.tsx`): load # · customer and the status pill; route with "+2 stops"; `LoadProgress` with "Stop 2 of 4 · ETA 4:05 PM · On time" / "· About 25 min late" said once (bar red when late, grey when location is off, green when delivered); the full current address wrapping with "· 3 min ago" and a phone/tracker icon ("Last seen:" when off, the invite line while waiting, "Delivered: <address>"); driver · carrier info chip; "Docs 1/2" (red "1 doc missing" once overdue).
- **B2 Map**: counts as status pills (On time, Late, Location off, Not started); the selected load uses the same compact card, then Call driver.
- **B3 Load summary** (`src/loads/BrokerSummary.tsx`, broker mode of `app/load/[id].tsx`): pill + route, the progress bar with "A · Brampton · left 9:48 AM" / "B · Kitchener", "Stop 2 of 2 · ETA Dec 10, 4:55 PM EST" with the verdict under it, DISTANCE LEFT and PICKUP #, "Customer: …", where it is now; driver card with initials, carrier info chip, Call, and "Followed by the driver's phone · (416) 555-0142 · accepted 8:41 AM". B3B (more actions) and the Email packet sheet (B3P/B3Q, PR #171) were already in place and stay. Carrier (F4) mode is unchanged.
- Words and rules in `src/loads/brokerModel.ts` (unit-tested). No server change: the address comes from the existing `GET /api/geocode/reverse` (cached), stop counts from `intermediateStops`. `LoadProgress` gained an optional `color`; `SearchBox` an optional `right` slot.
- Not done: "at pickup since 1:20 PM" on the card (the list has no events; the summary shows arrival times under Stops). Base branch: `feat/mobile-chips-kit`.

## Driver app: Today and Loads as designed (D4, D3B, D12, D9, D5B) · 2026-12-10 (PR open; web deploy, then a store build)
- Today (D4): truck card, then "Your load now": status pill ("Moving · 74 km/h" in the company's units, else In transit / At pickup / Late / No signal…), "Toronto → Montréal" with "+2 stops", the shared LoadProgress bar with "Stop 2 of 4 · 228 of 541 km done · 313 km left", next stop with the full address, appointment and ETA ("On time" / "About 25 min late") once, info chips Pickup # / Docs 1/2 / Truck tracker (or Phone), Navigate (main), Paperwork + Call dispatch, and "Add fuel receipt" with "Goes to <carrier> only" on carrier loads only (never broker or outside loads; reuses the paperwork screen's fuel mode). Other open loads are compact "Up next" rows (Starts later). No load (D3B) and Location is off (D12) as before; Call dispatch row only when there's no load.
- Owner decision: no "Location sharing is on" line or "Sharing location" chip when location is on. Removed from Today's truck card, the Map tab chip and the Account "Sharing" badge; only "Location is off" shows when it's off. (The Android foreground-service notification "Sharing location with …" stays: Android requires it for background location.)
- Loads (D9): Open (blue) / Done (green) counted switch from the chips kit; compact open cards with progress, next stop line, Appt / ETA / on time, chips (distance, Pickup #, Docs); loads from outside companies show "X sees you for this load" with Stop / Resume. Done: the last 7 days grouped by day ("Yesterday · Wed, Dec 9"), "Delivered 2:14 PM · On time · Dhillon Transport". Load details (D5B) use the kit's status pill.
- Server (additive, `GET /api/driver-app/loads`): each load now has `lastPosition` (lat/lon/speed/at, hidden while the driver paused sharing), `eta` (same estimate as the company's load list, only from a position under 12 h), `stale`, `routeDistanceM` and `docs { done, total }` (required paperwork, `driverDocCounts` in `lib/paperwork.ts`); delivered loads stay 7 days instead of 24 h on this list only (paperwork upload for a delivered load is still allowed for 24 h; the app hides Paperwork on older Done loads). Older apps ignore the new fields.
- Pure logic in `apps/mobile/src/driver/model.ts` (pill, progress text, ETA and delivered words, towns, Up next line, Done by day; tested); cards in `src/driver/cards.tsx`. Tests: `tests/integration/driver-today.itest.ts`, mobile `model.test.ts`.
- To check on a phone: Today with a 4-stop load (bar dots, long addresses wrap), dark mode, a broker load (no fuel button), and the Done list after midnight.
## Mobile: Email packet sheet with what to send · 2026-12-10 (PR open, needs a store build)
- Load details (carriers F4, brokers B3) → Paperwork → "Email packet" now opens a sheet (canvas F4P, F4Q): What to send (Whole / Pickup · n / Delivery · n / Choose; a choice with no files is greyed out), one line on what goes in, To (the company's packet emails from `GET /api/loads/:id/paperwork` → `packet.recipients`, removable, "Add email", up to 11, for this send only), the file name (`L-2062-pickup.pdf`), Preview and Send ("Send pickup paperwork", "Send 2 files"…). Choose lists the files by Pickup / Delivery / Company documents with a checkbox each and "2 of 4 chosen".
- Counts and what goes in use `@rio-gps/core/packet` (`packetDocuments`), the same rule as the website; sheet logic in `apps/mobile/src/loads/packet.ts` (unit-tested). Send = `POST /api/loads/:id/packet { to, part, documentIds }`; the server's words ("No pickup paperwork on this load yet.", "Choose at least one file for the packet.") show under the buttons.
- Preview downloads the PDF with the app's bearer token into the phone's cache, then opens it: iOS in the share sheet's preview (Save to Files, Print, Mail), Android in the phone's PDF viewer through a content link (falls back to the share sheet). To check on a real Android phone: whether a PDF viewer opens the content link.
- The canvas shows "3 pages" next to the file name; the app shows "n files + summary page" because the page count is only known after the PDF is made.
- Needs PR #168 (web API with `part`) deployed first; this PR's base is that branch.

## Load packet: send the whole packet, pickup only, delivery only, or chosen files · 2026-12-10 (PR open)
- Load page → Paperwork → Load packet has "What to send": Whole, Pickup, Delivery, Choose (tick files, company documents included). Preview, Download and Send use the choice; the PDF title, file name (`L-2062-pickup.pdf`) and email subject ("Load L-2062: pickup paperwork") say which part.
- Rule in `packages/core/src/packet.ts` (`packetDocuments`, `packetShowsStop`, `PACKET_PART_META`) so the mobile app sends the same thing. API: GET `/api/loads/:id/packet?part=pickup|delivery|custom&docs=id,id`, POST `{ to, part, documentIds }`.
- Automatic sending (on delivery / when complete) stays the whole packet. Sending one part is logged on the timeline but doesn't mark the packet as sent, so the automatic whole packet still goes out.
- Mobile: design and app work follow (load details "Email packet" sheet).
## Driver app: the truck the owner assigns shows on Today · 2026-12-10 (PR open; server fix needs only a web deploy)
- Owner report: a fleet owner assigns a truck to a driver (web Drivers "Change vehicle", vehicle "Assign driver", owner app F7) and the driver's app still shows "No vehicle assigned".
- Root cause: every assignment path writes the company's driver row (`drivers.vehicle_id` via `PATCH /api/drivers/:id`). A driver-app sign-in belongs to one driver row, and `/api/driver-app/me` read the truck only from that row. A driver who signed up on their own first (hidden "self" row) and then accepted a company stayed signed in on the own-account row until they signed out and in again, so Today showed "RIO GPS" and no truck; a driver working for two companies never saw the other company's truck. Location, loads and Truck documents already looked across all accepted companies, so only the card disagreed.
- Fix (server): a sign-in on the own account moves to the accepted company on Accept and on the next `/me` (`settleDriverSession`, audited `driver.app_session_moved`; same rule as a fresh sign-in). `/me` picks the truck with `lib/driver-vehicle-model.ts` (`pickAssignedVehicle`: this sign-in's company first, then the most recent truck from another accepted company; pending/declined/left companies never show) and returns `vehicle.company` (additive). Assigning a truck pushes "Dhillon Transport assigned you Truck 101" (`type: vehicle_assigned`) to a driver who accepted the company.
- App (next store build): Today asks for `/me` again on focus and when the `vehicle_assigned` push arrives or is tapped; shows "· Bravo Haul" when the truck is from another company. Without the build the current app still picks the truck up within a minute (it refreshes `/me` every minute and when it opens).
- Tests: `driver-vehicle-model.test.ts`, `tests/integration/driver-app-vehicle.itest.ts` (own account → accept → assign → `/me` has the truck and the push; two companies; a pending company can't show its truck), mobile `model.test.ts`.
## Live map: status tiles keep their words on one line · 2026-12-10 (PR open)
- Owner report: on the carrier live map the "Power cut" and "No signal" tiles wrapped ("Power / cut", "No / signal") and looked uneven. Cause: six tiles were squeezed into one row of the 370 px panel (about 54 px each, too narrow for the label plus its dot).
- The tiles always sit in one row (owner asked for one line): each tile is as wide as its label and they share the rest; labels never wrap; the status dot sits beside the count. Six tiles fit at 1366×768 and on phones down to 360 px; a narrower screen scrolls the row sideways instead of wrapping.
- Group chips keep the name as typed, cut long names with "…" (full name and count in the tooltip) instead of taking a whole row.
## Document forms look the same everywhere · 2026-12-10 (PR open)
- Owner report (screenshot of Vehicle paperwork): raw browser "Choose file · No file chosen" box, mixed buttons (only Download had an icon, Remove not red, no confirmation), raw "Expires 2027-12-31".
- New shared pieces in `apps/web/src/components/app/`: `file-drop.tsx` (`FileDrop`: Input-height file field, click / keyboard / drag-and-drop, file name + size with ×, size and type checked before upload, error under the field) and `document-row.tsx` (`DocumentRow`, `DocumentList`, `ExpiryPill`, `Optional`: View / Download / Remove icon buttons with tooltips, Remove in red and asks first). Expiry words in `packages/core/src/renewals.ts` `documentExpiry` / `documentExpiryText` ("Valid until Dec 2027", "Expires in 12 days", "Expires today", "Expired"; amber within 30 days), company time zone and date format.
- Used by Vehicle paperwork (card and popup), Driver documents (card and Add a document popup) and Company documents on a load (rows only; its upload button and the "In packet" switch work as before, Remove now asks first). Vehicle form: 2-column grid (1 on phones), required fields starred, "(optional)" the same everywhere, Upload disabled until a name and a file are chosen. APIs unchanged. Load paperwork panel's own rows and Settings → Load paperwork (no uploads) not changed.
## App live map: one vehicle card, no previous/next pager · 2026-12-10 (PR open, needs a store build)
- Owner: the vehicle rail on the left already switches vehicles, so the selected-vehicle card no longer has the previous/next side cards, arrows, swipe or "1 of 24". Tap another truck in the rail or on the map to switch. Canvas M5 (Proposed design) and M6 updated to match.
- The card shows the picture and name, the status pill ("Moving · 74 km/h"), driver, today's distance (from the trips report; left out while unknown), and the full address with when it was updated (wraps, no "…").
- The low stop now uses the card's measured height (`sheetStops` in `src/map/cardModel.ts`) instead of a fixed 158 px, which cut ~12 px off the action row. Follow / Trips / Navigate / Details and the close button are 44 px or taller (the action bar on Vehicle details grows with it).
- Not yet seen on a phone: check the low card on a small iPhone (SE) and an Android phone, and with a long address and long driver name.
## App: carriers see driver, vehicle and load documents · 2026-12-10 (PR open, needs a store build for the app part)
- Owner: "carrier can see their vehicle documents, driver documents and load documents in the app, like on the web". Designed first on the mobile canvas (page 2 · Fleet owner): new M9B Vehicle documents; Documents row on M9 Vehicle and M10 Trailer; F4 Load details with a "Load documents" block (pickup, delivery, company documents with an "In packet" info chip) and a Documents entry near the top. O4B (driver documents) reused.
- App: Driver details → Documents · N (pill when something expires) → driver documents screen; Vehicle/trailer details → Documents · N → vehicle documents (hidden on plans without vehicle paperwork); Load details: Documents entry and the Load documents block, View on every file (fuel receipts too). View only; adding stays on the website. Viewers can view. Pure rules in `apps/mobile/src/docs/model.ts` (expiry pills reuse `expiryLabel`).
- Opening a file: the in-app browser can't send the bearer token, so the app asks the file's own route for a 90-second ticket (`POST /api/drivers|vehicles|loads/:id/documents/:docId`, same permission as reading) and opens the GET with `?ticket=`. The ticket names one file and dies with the session or the membership (`apps/web/src/lib/document-tickets.ts`). Vehicle document lists now include `createdAt`.
- Tests: `owner-document-tickets.itest.ts`, ticket case in `paperwork.itest.ts`, app unit tests `src/docs/model.test.ts`.
- Mobile: the "Email packet" sheet is in the next entry (canvas F4P, F4Q).

## App version 3.0.1 · 2026-12-10 (PR open)
- TestFlight upload of 3.0.0 (29) was refused: Apple already approved a 3.0.0, so its version train is closed (errors 90062, 90186). App version is now 3.0.1; the build number still auto-increments on EAS.
- Apple warning 90725: from April 2027 builds must use the iOS 27 SDK (Xcode 27). Current builds use iOS 26.5; move the EAS image / Expo SDK before then.

## App wording matches the website and canvas · 2026-12-10 (PR open, needs a store build)
- One duration style everywhere ("1 h 5 min", "2 h"): trips, loads, late and no-location alerts.
- Loads list shows how late ("About 25 min late"), like the load page.
- Lost signal on loads says "No signal" (was "GPS off"); a driver who hasn't joined says "Waiting for app" (the website's words).
- Paperwork: the failed-upload reason always ends with a full stop and never repeats itself; the "Upload pending" note says it keeps trying while the screen is open.
- Truck documents: expiry in plain words with the same colours as the driver's own documents (Expired / Expires in N days / Valid until …), not a raw date.
- Navigate with: one title (section reads "The Navigate button opens"); theme blue. Trip history: same title while opening.

## App: edit a load under way, add pickups and deliveries · 2026-12-10 (PR open, needs a store build)
- Same as the website (PR #163) in the app's Edit load (`app/load/edit.tsx`), for carrier and broker loads: stops already reached are shown grey and locked ("Picked up 9:42 AM", "Delivered"); stops still ahead can be added, removed and moved earlier / later; "Add pickup" and "Add delivery" are always there; "Add delivery" moves the current final delivery into the list. Sends `intermediateStops` in route order with the reached stops unchanged in front.
- Form consistency: New load and Edit load use one stop card (`src/loads/ExtraStops.tsx` `StopsEditor`): Address, Appointment, the stop's number; 44-high add buttons; place and time labels now match every other field (13 / 18 Semibold). Rules in `src/loads/stops.ts` (unit-tested, uses `reachedExtraStops` from `@rio-gps/core/loads`).
- Canvas: U8 redesigned, U8B (add a stop on the way) added, F5 uses the same stop card. Still to align on the canvas: B4 (broker new load) stop rows.

## Edit a load under way: add pickups and deliveries · 2026-12-10 (PR open)
- Owner report: after pickup, Edit load had no "Add pickup" / "Add delivery" and the server refused stop changes ("Change the stop order before the first pickup").
- Now: the first pickup and the stops already reached are shown as they happened and can't change; stops still ahead can be added, removed and reordered (popup and full edit page). Rule in `packages/core` `reachedExtraStops(status, stopIndex, count)`; the API checks the reached stops are unchanged.
- Tests: core unit tests; loads.itest (reorder or remove a reached stop → 400, add a delivery ahead → 200, tracking still ends after the last delivery). Checked in the browser on an in-transit load.
## One tracker status on every page · 2026-12-10 (PR open)

- Owner: "three pages, each tracker's status is different" (GPS devices, console Trackers, live map). Four rules were in use: Vehicles = core `vehicleLiveState`; GPS devices and the console = seen lately ("Online" / "No signal" / "Silent 24 h+"); maps = their own `mapState` with "Power cut" as extra words (tiles counted power-cut trucks as No signal, dashboard map showed unhooked trailers as Stopped).
- Now: `trackerStateSql` in `lib/fleet-list.ts` (same rule as core; checked by `fleet-list.itest.ts`) for Vehicles, GPS devices and the console; maps call core `vehicleLiveState` / `phoneVehicleState`. Power cut is a real status with its own chip; "No GPS" is a note beside the status, not a status; "No truck power" chip when driving at 0 V. Console shows the customer's live status (filter "Reporting"). Map group chips count only vehicles on the map. GPS devices `?state=online` still works (any reporting tracker).
- Last seen is the tracker's last report (`gps_devices.last_seen_at`) everywhere.

## New load page fixed, and Playwright tests in the repo · 2026-12-10 (combined PR with #157, #158, #159)
- `/loads/new` (the dashboard's "New load" link) re-rendered in a loop in the production build (thousands of times a second), so picking a delivery and "Create & assign" did not work. The form now tells the page about the stops only when one really changes, and the page keeps its state when nothing moved.
- After "Create & assign" the page now opens the new load (it went back to the list before: `onClose` ran right after `onCreated`).
- Playwright suite in `apps/web/e2e` (`pnpm --filter @rio-gps/web test:e2e`, needs a running app and the demo seed): sign-in, fleet, drivers, devices status, loads (list, popup, multi-stop, edit, page), settings, roles and plans. Local run 2026-12-10: all pass; the Loads list test can be slow when the sign-in rate limit kicks in.
- Not covered by CI yet (needs Postgres + seed + browser in the CI job): next step.

## Trackers driving with no truck power · 2026-12-10 (merged PR #160, Deploy #101)

- Check against FleetHunt (ELD) on 9 Dec: 6 trucks driving; RIO matched the phone-tracked ones. The two trackers that disagreed were hardware: TRUCK-202 (FTM880 modem stuck since 8 Dec, cpureset SMS gave no reply) and TRUCK-08.
- TRUCK-08 (FTM164 …6255) and TRUCK-15 (FTM164 …7420): every driving report at 0 V with ignition off (211 and 213 reports), then silent after 16 h and 12 h on their own battery while the trucks kept driving. The power wire or fuse was never connected. Both still on firmware 3.7.1 and the old `lowdata-v1` config; RIO lists TRUCK-15's unit as "RIO GPS 880" but FOTA says FTM164.
- Fix: core `isDrivingOnOwnBattery`; dashboard "No truck power" attention item (red); diagnostics power card "0.0 V while driving" and the silence cause "drove with no power from the truck → wire or fuse".
- Server checked: Traccar forwards with retries (8, 1 s, queue 1000); deploy restarts cause one-minute forwarding failures but no lost positions (Traccar and RIO counts equal for four restart windows). One TLS probe from a scanner on port 5095 is harmless.
- Owner: rewire TRUCK-08 and TRUCK-15 to constant power with a fuse; then FOTA `FTM164-truck-v2` + firmware 3.7.3 for both; correct TRUCK-15's model in RIO.

## Drivers page: why "No signal" · 2026-12-09 (merged PR #142, Deploy #96)

- Under "No signal" the row now says why, from what the phone last reported, and what to ask the driver (hover): battery ≤ 10 % and not charging → ran flat; "While using" → set "Always" / "Allow all the time"; Android → battery saver, set Battery "Unrestricted"; iPhone on Always → most likely swiped closed, off or no internet. Rule: `noSignalReason` in `packages/core/src/driver-status.ts`; the row carries `app.permission` and `app.platform`.
- 9 Dec: all 8 drivers' iPhones (app 3.0.0) report "Always", so the gaps were app closures, not the setting.

## Drivers page: truck tracker decides the driver's status · 2026-12-09 (merged PR #140, Deploy #94)

## Owner's list of 2026-12-09 (Notes: "Load app…") · in progress

- **Address search misses businesses**: production runs the free search (OpenStreetMap/Photon); Google place search exists but needs `RIO_GOOGLE_MAPS_KEY` + `RIO_GOOGLE_MAPS_BROWSER_KEY` on the server and the Google package on the customer (owner: Google Cloud billing). Free fix shipped: paste a Google Maps link (full or `maps.app.goo.gl`) into the stop search; the pin and place name are read from the link (`parseMapLink` in `lib/geocode.ts`), the street address comes from our reverse lookup. Short links are followed on Google's short-link hosts only.
- **Stops pasted from a rate confirmation** (2026-12-09): "TEB3 / 2651 Oldmans Crk Rd / Swedesboro, NJ, 08085" found nothing because of the site name in front, and OpenStreetMap lacks many US house numbers. `splitStopText` splits the name off (it becomes the stop name); US street addresses also go to the free US Census address service (`usCensusLookup`, house-number ranges, cached 7 days); a site is also searched by its name near the town; the same number on another street type ("309 Cedar St" for "Cedar Ln") is left out. Multi-line pastes keep their lines (both stop boxes). Checked on local: LongBang 1, TEB3 exact; ABE8 gives Amazon's site by name and Cedar Lane (no source has 309 Cedar Ln).
Order agreed by priority: 1) trial: no upgrade prompts for new customers (PR open) · 2) address search misses places Google has · 3) live map: driver panel covers the map; load page route · 4) Settings pages simpler · 5) phone app: loads and edit load like the web · 6) phone app live map sheet (drag height, close) · 7) messages between driver and dispatcher per load (design first) · 8) driver location interval (advice given in chat).

- **Trial prompts**: during a free trial the top-bar trial chip, "See plans" and the side-menu trial card stay hidden until the last days (`trialReminderDays`, Console → Plans → trial, default 5). After the trial the Free plan badge and Upgrade show as before.
## App live map: hide the vehicle list, swipe a vehicle closed · 2026-12-09 (PR open, needs a store build)

- The sheet over the app's live map has a fourth stop, **hidden**: swipe the vehicle list down (or tap its handle) and only the handle stays, so the map has the whole screen; tap or swipe up to bring it back. The list stays hidden after closing a vehicle.
- A vehicle's sheet swiped down past its low stop closes it, the same as its close button. Drag to half and full height was already in 3.0 (`MapSheet`).
- Not yet seen on a phone: check the handle's tap area and the hidden stop above the tab bar on a small iPhone and an Android phone.
## App: free-trial reminder · 2026-12-09 (PR open, needs a store build)

- In the last days of the free trial (same `trialReminderDays` as the website, default 5) Overview and Loads show a slim strip: "Your free trial ends in 3 days · See plans" (opens the website's plan page; no prices in the app). Nothing shows while the trial is new. Rule: `trialNotice` in `apps/mobile/src/loads/model.ts`; component `TrialNotice`.
## App: Power cut status and "No signal" wording · 2026-12-09 (PR open, needs a store build)

- The app shows **Power cut** for a truck whose power to the tracker is gone (same rule as the website: `isVehiclePowerCut` in `packages/core`; the server already sends `powerV`). Counted under Stopped in the filters; never for trailers.
- "Offline" for a vehicle now reads "No signal", like the website.
- Still open: the reason under a driver's "No signal" (battery flat, location not on Always) on the app's driver screens.
## Driver app: location pace · 2026-12-09 (PR open, needs a store build)

- On a load the phone shares a fix every 50 m or minute (as before). Between loads it shares every 500 m or 5 minutes at lower accuracy, to save battery (`trackingPace`, `paceSettings` in `apps/mobile/src/driver/model.ts`; `setTrackingPace` restarts sharing only when the pace changes).
- Android between loads reports on time alone, so a parked phone still checks in every 5 minutes. An iPhone only reports when it moves.
- Still open: a "still here" check-in for a parked iPhone (and for a phone parked on a load). It needs a silent notification from the server that wakes the app. Test the pace change on real phones before the store build.
- Also checked: the full Edit load form (`?full=1`) already uses the new address search and date picker; Team, Places and Plan & billing are single lists or a summary page, so the Settings section layout was not applied to them.

## App: Viewers no longer see buttons they can't use · 2026-12-09 (PR open, needs a store build for the app part)

- Found in the simulator signed in as the Viewer of Demo · Free (internal & testing): "+ New load", Edit, Deliver/Cancel, live link and Email packet all showed and would fail with 403.
- `GET /api/plan` now also returns `permissions` (what the caller's role may do on this plan). The app's `useRole().can("loads.write")` hides New load (Driver + Load, Loads, driver page), Edit, the "…" actions, Share live link and Email packet; "Ask to turn on" needs `vehicles.update`. Older servers send nothing and the app shows everything, as before; the server still checks every write.
## App simulator pass: load form fixes · 2026-12-09 (PR open, needs a store build)

Found while testing the app in the iPhone simulator (owner of Demo · RIO Fleet, light and dark):
- A stop pasted from a rate confirmation now runs the full address search at once (`pastedStop`), like the website; before, it needed a second tap on "Search addresses for…".
- Picking a result keeps the site name ("TEB3"), not only the street; only town results drop the name.
- Pickup and delivery times show the company's time zone before an address is chosen (the phone's zone, UTC in the simulator, before).
- "Cancel" on New load and Edit load was hard to read in dark mode (iOS 26 glass pill); it now has its own pill.
- The plan (locks, broker/carrier menu, trial reminder) is fetched again 15 s after a failed first try; before, a slow first answer left it missing until the app restarted. Seen: Demo · Free Basic showed no trial reminder until restart; after the fix "Your free trial ends in 3 days · See plans" shows on Overview.

## App: driver status uses the website's rule · 2026-12-09 (PR open, needs a store build)

- Checked on production (Rio Panjeta Trucking, 9 Dec evening): the app's Drivers list had its own rule. A driver whose phone was signed out but whose truck tracker reported (LA QUITA BROWNING, TRUCK-203) showed "App not set up" in the app and Stopped on the website; a stale phone showed "Not reporting" instead of "No signal".
- `driverState` in `apps/mobile/src/loads/model.ts` now calls core `driverStatus` (the website's rule): the truck's tracker first, then the phone. Labels: "Driving · 98 km/h", "Stopped · 2 h 10 min", "No signal · 4 h 19 min" (only when the phone stopped checking in), "Location off", "Signed out", "Waiting for app", "Invite not accepted".
## Driver paperwork upload: why nothing arrived, and no more silent failures · 2026-12-09 (PR open, needs a store build)

- Production check (Rio Panjeta Trucking, 9 Dec): every load document was uploaded by the office; none ever came from a driver's phone.
- Cause (most likely): the store builds drivers have predate the 7 Dec fix. Their upload part ({uri,name,type}) can't be encoded by Expo SDK 57's fetch, the error was treated as "no signal", and the capture was retried silently forever ("Upload pending").
- Current main uploads fine: tested in the iPhone simulator against local (driver +1 647 555 0119, Seal photo on PO-4466 → "1 sent").
- This PR: the app shows the server's real error message (`{"error":{"message"}}` was read as "Request failed (400)" app-wide); a file that can't be read is a "local" error, not "network"; queued captures are copied into the app's own folder; uploads the server refuses are listed on the Paperwork screen with the reason; 429 stays queued; the Paperwork screen retries every minute while open.
- Owner: build and release the app from main so drivers get the fix.

## App matches the website, step 1 · 2026-12-09 (PR open, needs a store build)

From the app-vs-web review (second model) on 9 Dec:
- Colours and corners copied from the website (`theme.ts` ← `globals.css`): brand blue #133a8f, danger #9c1818, warning #8f3d06, softer status washes, muted, offline grey; radii 4/8/10/12.
- Vehicle status uses core `vehicleLiveState` like the website: a truck silent 15 min after driving is No signal; a parked fix is not "No current GPS".
- Driver speed uses the company's units (mph for US companies) instead of km/h.
- Load page late text uses the website's rule (15-minute grace) and "about 1 h 27 min late" instead of raw minutes.
- Still to do (step 2+): shared status table (colour/label/icon) in core; buttons, fields, cards, pills, empty states like the web; phones listed as vehicles in the app's Vehicles tab; load labels; company time zone and 12/24 h everywhere; alert types.

## Web fixes from the Playwright pass · 2026-12-09 (PR open)

Found by parallel Playwright agents on a local production build with demo data (fleet area, Opus model):
- Dashboard counted drivers' phones as vehicles (Total 9, No signal 5 vs Vehicles 8 / 4). Vehicle tiles and the donut now count trackers only.
- Drivers "Driving" tile, filter and sort used a 10-minute truck-only SQL rule and disagreed with the rows. They now use the rows' rule (truck tracker while it reports, else the phone). Integration test added.
- CSV exports turned every negative coordinate into text (`'-79.26`). `csvCell` keeps plain numbers.
- Trip history custom days kept the old window's start time. Picking a new first day now starts at 00:00–23:59.
- Devices page said Online for a truck silent 15 min after driving; it now uses the Vehicles silence rule.
- "Ask to turn on location" is only offered when the driver's phone can get notifications (was a 400 + console error).
- Free Basic Loads notice said "4 of 5 included loads used · extra loads are at no extra charge" while New load said "5 of 5" and refused. A plan with a hard monthly load limit now counts loads created (like the limit) and says the plan stops new loads. Integration test added.
- Not changed (by design): a plan feature set to "Hide" in Console → Plans redirects to the dashboard instead of a lock page.

## Settings pages simpler · 2026-12-09 (PR open)

- Settings → Company and My account now use one list of sections on the left (icon, title, a one-line summary of the current choice) and show one section at a time on the right; the open section is kept in the link (`?s=map`). Component: `components/app/settings-sections.tsx`.
- Company: "Units, time zone & clock", "Map look", "Load paperwork & emails". My account: Profile, Time zone & clock, Look & feel, Password & sign-in, Delete account (red, last).
- Next: the same layout for Team, Places and Plan & billing if the owner likes it; the Basics card is a little narrower than its column.

## Live map: driver details no longer cover the map · 2026-12-09 (PR open)

- Clicking a driver on the live map opens their details in the list column (replacing the list, with previous / next / close) instead of a 380 px panel floating over the map, which hid most of the map on laptops. Phones, and the case where the list is hidden, keep the floating panel.
- Still open from the owner's list: a proper route line on the load page.

## Drivers page: truck tracker decides the driver's status · 2026-12-09 (PR open)

- Problem: drivers in trucks with a live tracker showed "No signal" when their phone went quiet (TRUCK-203: tracker "just now", driver row "No signal · 3 h 53 min").
- Fix: `packages/core/src/driver-status.ts` takes an optional `truck` (moving, since when) and returns `source: "tracker" | "phone"`; `lib/drivers.ts` adds `vehicle.live` from `vehicleLiveState` (only while the tracker reports) and picks one device per vehicle, tracker first (a vehicle with a tracker and a phone no longer doubles the driver's row). Test: `tests/integration/drivers-truck-status.itest.ts`.
- Open: several drivers' phones stop checking in for hours while driving (TRUCK-201, -06, 09, -04 on 9 Dec). That is the phone app being stopped in the background; check the phones' battery/background settings and the app's background location at the next mobile build.

## Company documents on a load (rate confirmation) · 2026-12-09 (local review, PR open)

- The office can keep its own files with a load: Rate confirmation, Carrier packet, Invoice, Other (`load_documents.stop = "office"`, keys `office_*` in `lib/paperwork.ts`). Team upload only (`loads.write`); a driver upload can never become one.
- The driver never sees them: they are left out of driver paperwork lists, the driver app's paperwork answer, the driver's document history and the shipment timeline (no `paperwork_added` event), and they do not trigger the automatic packet.
- Each file has an **In packet** switch (`load_documents.include_in_packet`, migration 0056, additive, default off; `PATCH /api/loads/[id]/documents/[docId]`). Files switched on are listed on the packet's first page and added before the driver's documents.
- UI: "Company documents" block in Load → Paperwork, and a Documents card beside the form on Edit load (`loads/[id]/company-documents.tsx`).
- 2026-12-09 fix: the first stop added in Edit load (id 0) never opened its calendar (`picking && …` treated 0 as closed; now `picking !== null`). Stop rows size by the Stops box (container query): on the Edit load page the place gets its own line so names and addresses show in full; addresses wrap instead of being cut with “…”.
- Local: the workspace's Start button now applies database changes (`pnpm db:migrate`) after Docker is up.
- Still open: no company documents when creating a load (the load has no id yet; add them from Edit or the load page); the phone app has no screen for them, by design.

## Load packet PDF redesign · 2026-12-09 (local review, PR open)

- The packet's first page is now a designed summary (`apps/web/src/lib/load-packet-pdf.ts`, pure drawing): navy header with company and load number, status, one card per stop with appointment (stop's local time) and pickup/delivery number, a details grid, and a paperwork checklist with coloured status. The event timeline is gone from the PDF.
- Every page we draw carries a small "Generated by RIO GPS" footer with the logo (`load-packet-logo.ts`, a 270 px copy of `assets/logo.png`) and page numbers; copied PDF pages keep their own layout and get a one-line caption.
- `buildLoadPacket` in `paperwork.ts` only gathers data. Same route (`/api/loads/[id]/packet`) and same email attachment.

## Tracker diagnostics: why a tracker went silent · 2026-12-09 (PR open)

- Console → Trackers → a tracker: for a tracker silent longer than the chosen time range the page now reads its last day of reports before the silence (`BEFORE_SILENCE_HOURS`), shows them as "Last reports before it went silent" with last known power, battery, GPS and signal, and gives one cause with "What to do" (`silenceCause` in `lib/tracker-diagnostics-model.ts`): truck power gone, truck battery running flat, own battery empty, unhooked trailer, or (with power) what the SIM provider has seen since.
- SIM evidence (`getSimEvidence` in `lib/sim-usage.ts`, Hologram `/usage/data` by link id, cached 5 min, only for silent trackers): sessions with almost no bytes → tracker stuck, restart by SMS `cpureset`; data used but nothing at RIO → wrong server settings; no sessions → off, unplugged or no coverage; SIM paused or closed.
- Still open: a "Restart by SMS" button (Hologram can send the SMS; needs the SMS login and password of the settings files stored as server settings); the same evidence for other SIM providers.

## Vehicle status: Power cut · 2026-12-09 (merged PR #133, Deploy #88)

- Web: Vehicles list, vehicle page, dashboard (attention list + donut slice) and live map pill use one rule, `packages/core/src/vehicle-status.ts`. New status **Power cut** with its own Vehicles filter tile; the Vehicles list also gained the map's rules it lacked (driving and silent 15 min → No signal; an old driving fix is never "Moving").
- Ingest: a report without a position now updates the stored vehicle voltage (nothing else), so a sleeping FTM164 in a truck shows Power cut when its battery is switched off.
- Tracker and phone are kept apart on the Vehicles list and vehicle page (PR open, 9 Dec): tracker statuses (Moving, Idling, Stopped, Power cut, No signal) and their filter counts are for vehicles with a GPS tracker only. A vehicle with no tracker that is followed by its driver's phone has the status **Driver's phone · Driving / Stopped / No signal** (`state: "phone"` + `phoneState`, Drivers page rule `phoneVehicleState`: position from the last 10 min at 5 km/h → driving; still checking in → stopped; 30 min without a check-in → no signal) and its own "Driver's phone" filter tile. A tracker on the same vehicle always wins. This also fixes a one-hour regression after Deploy #88, where the tracker rule "driving and silent 15 min" turned three phone-followed trucks to "No signal".
- Selling point to build on: the "Driver's phone" tile is the list of trucks to offer a tracker to. Charging for drivers after the trial needs no code: Console → Plans → `drivers` limit and the `gps_trackers` feature lock per plan.
- Still open: the phone app keeps its own status rule until its next build (`apps/mobile/src/fleet/model.ts` → use `vehicleLiveState`, add the Power cut colour and sprite); a map icon colour for Power cut (the pill says it, the icon stays grey or red).
- Hardware found the same day: TRUCK-202 (FTM880 …6115, firmware 2.1.4) stopped sending on 8 Dec 03:42 UTC while driving; Hologram shows the SIM connected with 0 bytes per session since then and FOTA WEB last saw it at the same time. It needs a restart (SMS `cpureset` with the owner's SMS login, or the driver pulling the tracker's fuse for a minute). Ask Teltonika about FTM880 firmware above 2.1.4.

## Web UI foundation: tables, tokens, popups · 2026-12-09 (local review)

- **Loads list pages on the server** (`lib/load-list.ts`, `load-list-core.ts`): filter chips, This week/Today/All time, search, sort and page live in the URL; the database narrows by window and search, the server counts and pages, the browser gets one page. The old 300-load cap is gone ("All time" reads the latest 2,000 finished loads; search reaches older ones). Export downloads the whole filtered view (`GET /api/loads/export`).
- **One table**: `DataTable fit` never scrolls sideways (column widths, `hideBelow` drops low-priority columns on narrow screens, text wraps). Loads, Drivers, Vehicles, GPS devices, Team and the console's Customers, Trackers, SIMs and Activity use it. Picking rows is a **Select** button in the toolbar (no permanent checkbox column). Six hand-built tables lost their forced minimum widths.
- **Row actions**: one ⋯ Manage menu per row everywhere (`RowActions`).
- **Tokens** (`globals.css`): type scale `text-3xs/2xs/ui`, status and brand colours (`status-moving`, `navy`…); 436 one-off sizes and 171 hex classes replaced. `cn()` knows the scale. `design-guard.test.ts` fails CI on new one-off sizes, token hex values or forced-wide tables.
- **Popups**: one backdrop and four widths (`DialogContent size="sm|md|lg|xl"`); shared `FilterChips`; shared `Select` in pagination and plans.
- **Tabs**: one segmented tab bar with icons (`page-tabs`) for Vehicles, Drivers & loads (now a tab group, with counts), Alerts, Reports and Settings. Drivers and Loads filters are `FilterTiles` like Vehicles.
- **Dates**: `DateField` / `DateTimeField` (`components/app/date-field.tsx`) replace every browser date box (licence expiry, documents, maintenance, renewals, console maps, full-page load form). The guard test blocks `type="date"`.
- **Segmented**: one either/or switch (`components/ui/segmented.tsx`) for density, This week/Today/All time, ranges, trips by vehicle/driver, plan menu places.
- Drivers list has a phone card layout.
- **Form labels**: `Label` (field name) and `CheckLabel` (tick box / radio with text) in `components/ui/label.tsx` replace hand-styled `<label>`s across the app; the guard test blocks new hand-styled ones. Card-style pickers and upload boxes keep their own label on purpose.
- **Map and history panels**: time range, replay speed and map style are `Segmented` (`solid` for the white bar over the map); panel actions, close and previous/next are `Button` / `IconButton`; in-sentence links are `<Button variant="link" size="text">`. Status tiles, vehicle cards, the Vehicles/Drivers switch, map zoom rail and play button stay custom.
- **Dark mode**: checked by script on 17 pages (text contrast under 3:1 and sideways scroll, both now zero). Status colours used as text go through `ink()` (`lib/ink.ts`, strength `--ink-strength` in `globals.css`) so "Stopped" and "overdue" stay readable on dark cards; the dashboard map legend follows the theme. After deploy, a production check found driver-status and licence pills ("Expired") still at 2.5:1 in dark mode; every inline text colour now goes through `ink()` and the guard test blocks new ones.
- Next: the same pass on the platform console pages and the public share/track pages; a few card-style radio pickers (signup, settings, console maps) could share one component.

## Load stops, pickup numbers, where it is now · 2026-12-08 (local review)

- Every pickup and delivery has its own optional number: first pickup `loads.pickup_number`, final delivery `loads.delivery_number` (migration 0055, additive), extra stops `intermediate_stops[].number` (jsonb). Shown on the load page and in both apps; never on the shipper's link.
- Load forms (web dialog, full form, app new/edit): pickups first with "Add pickup" under them, deliveries after with "Add delivery" under the final delivery (the current final moves up). One line per stop; the New/Edit load dialog fits 1366×768 with four stops.
- Driver status on the live map (shared rule `packages/core/driver-status`): Driving (fresh fix ≥ 5 km/h), Stopped · 2 h (phone checks in, no movement), No signal · 3 h (phone stopped checking in), Location off, Signed out, Waiting for app. A parked phone is no longer "No signal". Driver cards show the 3D truck picture.
- Stop time zones: appointments are typed in the stop's local time. The time picker shows the zone (Automatic from the address, or a chosen US / Canada zone, saved as `loads.pickup_time_zone` / `delivery_time_zone`, migration 0055, and `intermediate_stops[].timeZone`) and "your time" when it differs. Zone letters fixed for Detroit, Indiana, Kentucky, Boise… (`equivalentZone`).
- Loads list "Where it is" and the shipper's link: the town at the last position (our own town list, no outside lookup) and the distance to the next stop.

## Vehicle paperwork · 2026-12-08

- Carrier staff can upload files from the Vehicle paperwork tab on Vehicle details or the paperwork popup in the vehicle list and editor. Truck documents groups assignments by company across the driver’s accepted links. A GPS-enabled Complete plan can use the same paperwork flow. Reassignment ends access to future downloads.
- Verify PDF and photo viewing on physical iOS and Android devices before release.

## Drivers separated from vehicles · 2026-12-07

- Live map → Vehicles lists and draws only vehicle trackers; Drivers shows only drivers' own phones (no truck positions substituted). Driver cards: status colour, smaller, no source chip.
- Carriers: `/loads` opens Drivers & loads → Loads (`/drivers/loads`, search kept); brokers keep `/loads`.
- Vehicles list: one Manage button per row (Map, Trips, Edit tiles + menu), same as Drivers.
- Drivers table: Active (default), All records, Archived. Archive/Restore replaces Remove; Delete permanently only for archived drivers.

## Web load email controls · 2026-12-07

- Migration 0053 adds a company tracking email preference and an atomic per-load issue list. The default sends each issue once per load. Administrators can select Off or Every occurrence independently of shipment packet timing. Push and in-app events continue.
- Manual packet emails use exactly the visible addresses. Saved defaults stay unchanged. Carrier fuel counts open the private receipts section and receipts stay out of PDFs. Verify provider delivery with an authorized test mailbox before release.

## Driver fuel receipts and local appointment times · 2026-12-07

- Drivers can select up to five receipt files per batch and view their own receipts on an assigned carrier load. The system viewer uses a 90-second receipt-specific link and rechecks session, assignment and carrier access. Verify PDF handling on physical Android and iOS devices.
- Expo SDK 57 uploads now use File for paperwork and driver documents. Verified on the iOS simulator that a queued fuel receipt reached the local server once and cleared from the queue.
- Test the scanner, camera and offline retry on physical phones. The carrier can open uploaded receipts from the load’s web paperwork panel. Existing app versions need an update to display the new action.
- Offline coordinate lookup is approximate near time zone boundaries. Check stops close to a boundary before dispatch.

## Multi-stop loads · local review, 2026-12-06

- Web and mobile dispatch can add, remove and reorder intermediate stops before arrival at the first pickup. Migration 0052 adds an ordered list and current index. Test a mixed route with a driver on a physical phone before release.
- Distances are estimated per leg. The optional truck-safe route planner still supports two stops. Paperwork stays grouped by pickup and delivery for the load.

## Do first

| # | Item | Who | Notes |
|---|---|---|---|
| 1 | Switch the Mac and Windows copies to `main` and pull (both were on `feat/lists-places-polish`, now merged; local edits are in `git stash` and moved files in `Claude outputs/before-lists-places-branch/`) | Dev | 2026-12-02 |
| 4 | Check invoice drafts: companies moved to RIO Fleet / Broker now carry $50 / $100 | Owner | Migration 0041 |
| 5 | Mobile **2.3.0** EAS builds (iOS + Android), test driver mode + paperwork on real phones, update store privacy for background location | Owner + dev | See [08](08-mobile-app.md) |
| 6 | Trailer 203 GNSS failure: swap the unit (choose a real spare; 6307 is registered to BROTHERHOOD), RMA with Teltonika ticket 647138 | Owner | |
| 7 | Truck 205 battery 8.3 V and Truck 203 power 5.7 V | Owner / mechanic | |

## Configuration the owner must set

- **Twilio:** when toll-free verification is approved, add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM=+18778522108` to `/opt/rio-gps/.env`, restart web + worker. Turns on SMS codes and texted invites.
- **`RIO_GEOAPIFY_KEY`** on the server: road distances, ETA, type-ahead address suggestions, better addresses. Without it, street type-ahead uses OpenStreetMap Photon (fair use, fine for low volume) and rows show the nearest town from our own list (A50).
- **Maps (Dec 3 plan, PRs maps step 1–4):**
  - EAS environment variable **`GOOGLE_MAPS_ANDROID_API_KEY`** (Maps SDK for Android, free; restrict to `com.riogps.app` + Play signing SHA-1), then build app **2.4.0**. Without it Android stays on OpenStreetMap.
  - Optional, Google package only: **`GOOGLE_MAPS_IOS_API_KEY`** (Maps SDK for iOS; adds the Google Maps SDK to the iPhone build).
  - **`RIO_HERE_KEY`** on the server (HERE Base plan): truck-safe routes. Console → Maps & addresses → Truck routes is "Every customer" by default.
  - Google package: **`RIO_GOOGLE_MAPS_KEY`** + **`RIO_GOOGLE_MAPS_BROWSER_KEY`** (same project; see `.env.example`). Then Console → Customers → a customer → Maps → Google. Check on a real screen: Google logo + copyright show bottom-left (we draw "Google" as text; Google's brand rules may require their logo image).
  - Before selling add-ons: set prices / "free until" per customer (Customers → Maps); watch Console → Map usage for a month first.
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
- Low-battery and location-off alerts outside a load (driver off duty) are intentionally not sent; see 2026-12-03 in the decisions log.
- Cameras (dash cams): menu item exists, locked; integration not chosen.
- Invoices: PDF and email; billing for per-trailer and per-driver prices; autopay.
- `/loads/:id/edit` (full form) still uses the old place search and browser date box; `/loads/new` is the compact page since A50 (old form at `/loads/new?full=1`).
- Mobile: sign-up by role + plan locks. 3.0 part 1 (role tabs, Driver + Load, broker loads, load details/new load, driver delivery) on `feat/mobile-3-roles`; next: map vehicle rail, F7 assign driver, F8 locks, D11 messages. (In-app account deletion is in 2.3.0.)
- Trailer power / battery tiles in the app; store battery voltage and GPS signal in history.
- Maps: Trucker Path and CoPilot in "Navigate with" once their launch-link formats are confirmed (Sygic Truck, Google Maps, Waze, phone maps are in 2.4.0). Truck route from the truck's current position (today: pickup → delivery). Per-driver truck-routing switch. Email the customer at 80% of a map cap (today: a badge in Console → Map usage).
- IFTA mileage by state/province; customer API keys; zone enable/disable; report types in scheduled emails.
- Mileage report from `device_daily_stats` for long all-vehicle ranges.

## Done recently

- Company signup gives Mobile a full-width row. Company name and Your name share a row when space allows and wrap on narrow screens. The form still scrolls when the keyboard opens.

- Mobile welcome layout (local development, 2026-12-05). Each role card gives Create account its own full-width row. Welcome actions have centered labels and respond to a tap. Mobile auth uses compact buttons with colors tied to the action. Sign-in is navy, company setup is blue, driver setup is burnt orange, password recovery is violet and verification is teal. Check both signup paths on narrow phones.

- 2026-12-02 A50 (#95): place names from our own town list, one Add load button, licence popup, Assign driver, compact New load page, map-style place search. #96: flaky share-link rate-limit test.
- 2026-12-03: `/share`, `/d`, `/track` keep `Referrer-Policy: no-referrer` (Caddy now only sets a default); Deploy restarts Caddy when `infra/Caddyfile` changes (validated first); GitHub Actions on Node 24 versions.
- 2026-12-04 Firebase phone codes live (second SMS provider, PR #118/#119): `SMS_CODES_VIA=firebase` on the server; Firebase region policy allows CA, US, IN; Blaze billing on. Driver lookup on New load counts drivers who signed out as on RIO GPS (PR #120, migration 0049 normalises old driver numbers).
- 2026-12-04 App polish (canvas page 6): one status-colour rule on vehicle, load and driver rows (light wash + border); vehicle cards show the driver's name ("No driver" in amber) and the full address on two lines (`locations/current` now sends `vehicle.driverName`); Vehicles has a GPS trackers | Cameras switch (Cameras follows the plan lock); drivers see their truck (year, make, model, plate) and their documents with Add (scan or file, expiry; `/api/driver-app/documents`); Delete account moved to Account › Privacy and data (driver and owner).
- 2026-12-04 Loads: miles on every driver load screen and request (road route, else straight line × 1.3 "about"; the sending company's units), miles left on the driver's load page; "Customer · their ref" split into Customer + **Pickup number** (`loads.pickup_number`, migration 0051) shown to the driver; Edit load as a visible button on web and in the app (new `load/edit` screen); the driver's app gets a notification when an accepted load's stops, times or numbers change.
- 2026-12-04 Sign-in v2 (drivers): name + mobile + email + password, one text code at sign-up only; then mobile/email + password (`driver_accounts`, migration 0050). Forgot: email link `/driver-app/reset` (free), else code sign-in + set password. Code-only drivers are asked once to set a password (Not now = ask again in 7 days). One sign-in screen in the app for drivers and companies; compact banners; new truck photo.
- 2026-12-04 SMS: Twilio rejected toll-free (877) 852-2108 (30513, consent given by the dispatcher, not the driver). Now codes only: consent line above every button that texts a code (app driver sign-in, app sign-up, web sign-up); load/app invite texts off unless `RIO_SMS_INVITES=1` (dispatchers use Share link); www.riogps.com/sms shows the opt-in screens. Resubmitted as Two_factor_authentication only.
- 2026-12-03 heavy-load pass (mobile 3.0.0): opt-in timing test `RIO_PERF=1 … vitest run -c vitest.integration.config.ts tests/integration/heavy-load.itest.ts` (2,000 vehicles, 1,500 drivers, 20,000 loads, 50,000 alerts; every phone call < 100 ms, 50 phones at once 2.3 s). Fixed: drivers list 1.8 s → 30 ms (index 0048); Caddy no longer compresses `/api/v1/locations/stream` (it buffered the phone's live map); `GET /api/drivers/:id`; phone: virtualized vehicle rail, Driver + Load pages through all drivers, notification opens its alert, load alerts open the load.

- Driver Today combines location sharing and the assigned vehicle in one compact card. Truck documents helps drivers request registration, insurance or inspection records from dispatch.

## Technical backlog

- Move schedulers out of web into the worker (needed before running two web instances).
- Slim Docker images (Next standalone output, production-only dependencies).
- Tracker port monitoring: done in-app (2026-12-03, `lib/tracker-watch.ts`): platform admins get an email when every real tracker is silent 20 min, and when they are back. A paid outside TCP check is still optional.
- Tracker security: config password, SMS password, authorised numbers on every unit; TLS later.
- FTM880 firmware path from Teltonika; FTM880s to a v2 send period review.
- Backfill `vehicle_id` on FTM880 history before 2026-09-24 18:10 (needs owner approval).
- Kingwo NT28E: move SIM 6883580 link in RIO from the old Trailer 206 tracker; tune `HC` intervals if it goes into service.
- Hardware follow-ups: dead trailer batteries (202, 207), Trailer 206 needs a SIM, 8 customer units not installed, 16 stock FTM164s need the v2 config before install.
- Demo simulator branch `feat/demo-sim` is not merged to `main` (runs on the server from the branch).
- 13 old demo alerts on Load DEMO-104 to clean up.
