# RIO GPS test matrix: bug list (2026-12-10)

Branch `test/full-matrix` (from `origin/main` 38fdda5). Production build on :3080, DB `rio_matrix`
(12 demo plan companies + **Matrix Pacific Freight**: company zone America/Los_Angeles, miles, RIO
Complete; pickups in CA, deliveries in NJ/PA, a multi-stop load through NV/IL, past/future/late
appointments, truck- and phone-tracked). Outbound email/SMS/push captured, nothing sent.

Severity: **S1** blocks a task / data loss, **S2** wrong information a user acts on, **S3** wrong or
inconsistent but recoverable / rule violation, **S4** polish.

Each bug names the test that catches it. Known failures are marked `test.fail(..., "bugs-matrix.md#ID")`
(Playwright) or `it.fails` (vitest) so CI stays green and flips red when a fix lands (then remove the mark).

## Status (2026-12-10, branch `fix/matrix-bugs` on `release/2026-12-10-b`)

Every bug below is fixed; no `test.fail` / `it.fails` marks are left.

| ID | Fixed by | How |
|---|---|---|
| W-1 | #190 | No CSS container queries in the Edit load popup (`useStopsLayout`). |
| W-2 | #189 | `newLoadMissing` + `useClearOnChange`: the message follows the fields. |
| W-6 | #188/#189 + fix/matrix-bugs | Late / Missed badge on the load page; delivered loads say "1 h late" / "On time" next to Delivered. |
| M-3, M-1 | #188 | Shared `appointmentStatus`; short broker lines name the zone. |
| W-8 | #188 | Short stop times add the date when it isn't today at the stop. |
| W-7 | fix/matrix-bugs | Core `phoneLoadTurn`: opening the app starts only the driver's current load; other loads "Starts later" everywhere (no position, ETA, late or alerts from the phone's other load); the phone feeds only the current load. Integration test `phone-load-turn.itest.ts`. |
| W-5 | fix/matrix-bugs | `late` on load summaries and driver loads (late ETA or missed appointment), kept when the position is stale. |
| W-4 | fix/matrix-bugs | "Ended" of a delivered load in the delivery's zone, named; other ends name the company zone. |
| W-9 | fix/matrix-bugs | Driver page header uses core `driverStatus` (phone speed only from a fix under 10 min); older: "Last seen … ago". |
| V-1 | fix/matrix-bugs | Add renewal (wide, three columns), New report email (wider recipients column), Add maintenance reminder fit 1366×768. |
| M-2, F-3 | fix/matrix-bugs | Mobile `time()` / `stopTimes()` / `reachedText()` need the zone; `DriverStop.timeZone` typed. |
| R-1 | fix/matrix-bugs | `requirePermission`: a plan without the module (GPS on RIO Broker) answers `FEATURE_LOCKED` "This isn't in your plan…". |
| F-1 | fix/matrix-bugs | Add vehicle Name `maxLength` 120, License plate 32 (the API limits). |
| F-2 | fix/matrix-bugs | Add team member, Add renewal, Add maintenance reminder: the message clears when the form changes (the Email field's own inline message clears when Email is filled). |
| V-2 | fix/matrix-bugs | Short texts wrap instead of an ellipsis: Drivers "since …", dashboard tiles and panels, vehicle info tiles, driver page facts / load history / stops. |

Test updates for #188's formats: stop times read "Fri, Dec 11 · 10:30 AM EST" (core `stopWhen` / `stopClockText`); the
packet PDF prints " - " for the middle dot; a missed appointment takes the ETA's place in the loads list; the
stale-load test also quiets the driver's phone (since #187 the phone decides a phone load's signal).

---

## S1

### W-1 Edit load popup paints blank after "Add delivery"  (reported bug a, reproduced)
- **Where:** web, load page → Edit load (popup, A09L). Not on `/loads/:id/edit` (page) and not on `/loads/new`.
- **Steps:** sign in `matrix-tz-admin@example.com` → `/loads/<MTZ-1001>` → Edit load → Add delivery.
- **Actual:** the whole viewport paints one flat colour (pixel std-dev 0.0, 1 colour, 100% of pixels)
  within 1 s and stays blank for 5 s+; `elementFromPoint(centre of dialog)` is not inside the dialog;
  DOM is intact (507 nodes, dialog present with the new "Delivery 1" row), so DOM-only checks pass. Clicks
  then fail ("<html> intercepts pointer events"), and once the renderer crashed ("Target crashed").
  Same at 390x844, in dark mode, and on a multi-stop load under way (MTZ-1005). "Add pickup" in the same popup paints fine.
- **Expected:** the new delivery row appears; the popup stays visible and usable.
- **Suspected:** `apps/web/src/app/(app)/loads/new-load-dialog.tsx` (custom `D.Content` layout of the popup) together with
  `intermediate-stops.tsx` `AddDelivery` / `popDelivery` (moving the final delivery up re-renders the dialog).
- **Tests:** `e2e/forms-loads.spec.ts` "Edit load popup · add-row buttons paint" (4 cases, `test.fail` W-1) and
  "A new stop without an address" (blocked by W-1).

## S2

### W-6 Web load page never says "late"
- **Where:** web `/loads/:id` (overview tiles: Remaining · ETA · Deliver by).
- **Steps:** open MTZ-1002 (ETA 6:05 PM EST, appointment 11:29 AM EST today), MTZ-1003 (appointment passed,
  ETA tonight), MTZ-1005 (ETA to Chicago ~2 h after its appointment), MTZ-1006 (delivered 1 h late).
- **Actual:** ETA and "Deliver by" are shown side by side with no "late" anywhere on the page; delivered
  MTZ-1006 shows "Arrived 5:14 AM EST" vs "Appt 4:29 AM EST" with no verdict.
- **Expected:** "6 h 0 min late" like the loads list row / owner app / driver app; delivered loads "Delivered 1 h late".
- **API is right:** `/api/loads/:id` has `eta.late: true`, `delivered.late: true`.
- **Suspected:** `apps/web/src/app/(app)/loads/[id]/load-detail.tsx` (~line 240-250, the stat tiles don't read `eta.late` / `delivered`).
- **Tests:** `e2e/consistency-loads.spec.ts` "load page L2/L3/L5/L6" (`test.fail` W-6).

### M-3 Owner and broker apps: a missed appointment without an ETA is not late  (part of reported bug b)
- **Where:** mobile `apps/mobile/src/loads/carrierModel.ts` (`carrierLoadPill`, `loadLine`), `brokerModel.ts` (`brokerChipsOf`).
- **Steps:** in transit, fresh position, no ETA yet, delivery appointment passed 2 h ago.
- **Actual:** owner pill "In transit", card line "Stop 2 of 2" with no verdict, broker chips `['all','road']`.
  The driver app (`driver/model.ts loadPill / etaWords via minutesPastAppointment`) says **Late / About 2 h late**.
- **Expected:** same verdict on every app (shared rule in `packages/core`).
- **Tests:** `apps/mobile/src/loads/zones.matrix.test.ts` "late agrees across apps" (3 × `it.fails` M-3).

### W-5 When the position goes stale, "late" disappears although the appointment has passed
- **Where:** API `toLoadSummary` (`apps/web/src/lib/loads.ts`) → every surface.
- **Steps:** MTZ-1003 (Edison NJ appointment 8:29 AM EST passed), make its last position 2 h old.
- **Actual:** `stale: true`, `eta: null`, nothing says late; lists show "no ETA, location is off".
- **Expected:** late is a property of the load (appointment passed and not arrived), not only of a fresh ETA.
- **Tests:** `e2e/consistency-loads.spec.ts` "a stale load keeps saying late…" (`test.fail` W-5).

### W-7 Opening the driver app starts every one of the driver's phone loads at once
- **Where:** `apps/web/src/lib/driver-loads.ts` `startOwnLoads` (accepts all own phone loads with no `acceptedAt`, any date).
- **Steps:** Ben Park is in transit on MTZ-1003; MTZ-1004 (pickup tomorrow) was sent to him; Aisha has MTZ-1007 (pickup in March 2027).
  Sign either driver in to the app (or just call `/api/driver-app/loads`).
- **Actual:** MTZ-1004 and MTZ-1007 switch to `tracking` ("Heading to pickup", counted "on the road": the loads page says
  "6 on the road" instead of 4). The owner list then shows MTZ-1004 "32 h 26 min late" to pickup (ETA computed from
  where Ben is on the *other* load). The driver app shows MTZ-1004 as "Starts later" with no ETA, so owner and
  driver disagree (owner late, driver not).
- **Expected:** only the load the driver is on (or the next one, near its time) tracks; future loads stay "Starts later" everywhere.
  MTZ-1007 (March 2027) likewise gets an owner-side ETA to pickup while the driver app has none.
- **Tests:** `e2e/consistency-loads.spec.ts` "L4", "L7" (`test.fail` W-7), `apps/mobile/src/loads/zones.live.test.ts` MTZ-1004 (`it.fails`).

## S3

### W-2 Edit load: "Enter the load number." stays after typing
- **Where:** Edit load popup. **Steps:** clear Load # → Save → type a number.
- **Actual:** the red message stays until the next Save. **Expected:** clears when the field changes (like other forms).
- **Suspected:** `new-load-dialog.tsx` (`error` state only reset in submit). **Test:** `forms-loads.spec.ts` "Load # required…" (`test.fail` W-2).

### W-4 Load page "Ended Dec 9, 2:29 AM" has no zone and uses the company clock
- **Where:** `/loads/:id` for delivered loads (MTZ-1006). Same page says "Arrived 5:14 AM EST" for the same delivery.
- **Actual:** "Ended Dec 9, 2:29 AM" (Pacific, unlabelled). **Expected:** the stop's zone, named ("Dec 9, 5:29 AM EST"), or label the company zone.
- **Suspected:** `load-detail.tsx:293` `t.dateTime(load.endedAt)`. **Test:** finding in `consistency-loads.spec.ts` "load page L6".

### M-1 Broker app short lines drop the zone
- **Where:** `apps/mobile/src/loads/brokerModel.ts` `progressText(l, now)` (short) and `dayTime`.
- **Actual:** "Stop 2 of 2 · ETA 3:30 PM", "Fri 10:30 AM", "Delivered Wed 5:29 AM" (stop in EST, phone in PST). The long form says "EST".
- **Expected:** zone named on every stop time (the reported "no zone label"). **Tests:** `zones.matrix.test.ts` (2 × `it.fails` M-1), `zones.live.test.ts` MTZ-1006.

### V-1 Dialogs that scroll at 1366x768 (rule 9)
- "Add maintenance reminder" scrolls 16 px, "New report email" 52 px (light and dark).
- **Suspected:** `maintenance/maintenance-manager.tsx`, `reports/schedules/schedules-manager.tsx`. **Test:** `visual-matrix.spec.ts` "dialogs fit 1366x768" (`test.fail` V-1).

### W-8 Loads list ETA without a date when it isn't today
- MTZ-1004 (after W-7): ETA column "11:56 AM PST" for an arrival two days away. Other rows add the date only in the load page.
- **Expected:** "Dec 12, 11:56 AM PST" when not today. **Where:** `loads/loads-view.tsx` ETA cell.

### W-9 Driver page says "Driving · 59 mph" from a 27-minute-old fix
- **Where:** `/drivers/:id` (Ben Park, seed positions 27 min old). The driver app stops showing speed after 10 min
  (`LIVE_SPEED_MAX_AGE_MIN`) and the loads list says "59 mph · 27 min ago"; the driver page header keeps "Driving".
- **Test:** finding in `consistency-loads.spec.ts` "driver pages" (only when positions are older than 10 min).

## S4

- **M-2** `apps/mobile/src/loads/model.ts` `time()` / `stopTimes()` without a zone silently use the phone's zone with no
  label ("Arrived Fri 7:30 AM" for a 10:30 AM EST arrival). All current callers pass the zone; make the zone required. (`zones.matrix.test.ts` `it.fails` M-2)
- **R-1** Plan locks answer with the generic 403 "You do not have access to this resource" (RIO Broker: add vehicle,
  driver, zone, maintenance, renewal, report email, vehicle group), not "not in your plan / upgrade". (`roles-plans.spec.ts` S4 findings)
- **F-1** Add vehicle: Name and License plate accept 600 characters in the form (no `maxLength`). (`forms-fleet.spec.ts`)
- **F-2** Errors that stay after the field is fixed: Add team member "Email is required.", Add renewal "Give it a name". (`forms-fleet.spec.ts`)
- **F-3** Mobile type gap: `DriverLoad.pickup/delivery` (apps/mobile/src/driver/model.ts) has no `timeZone`, though `/api/driver-app/loads` sends it and `stopClock` reads it; easy to drop by accident.
- **V-2** Short text cut with an ellipsis: drivers list "since Nov 20, 2026" (1366), dashboard at 390 "MTZ-1002 · Aisha Khan",
  "Delivery · Edison Market", "Waiting for driver"; vehicle page at 390 "60 mph". (`visual-matrix.spec.ts` S4 findings)

---

## Not covered / limits
- "Add your own item" (Settings → Organization paperwork) and "Add a document" (vehicle page) were not found for the matrix admin (tests skip).
- Load map marker popups: the map tiles host (openfreemap) is blocked in this sandbox, so only the map page's text panels were checked.
- Late-alert emails were not triggered (needs the tracking pipeline); the packet email was captured and checked.
- Owner/broker/driver mobile screens were checked through their model functions (unit + live API snapshot), not on a device.

## Checked and fine (no bug)
- API owner list = detail = `/api/v1` (owner/broker apps) = driver app on appointments, stop zones, ETA (±3 min), late, vehicle, driver (all open loads but W-7).
- Seeded instants come back unchanged; DST day (2027-03-14 10:30 AM EDT) and a DST-gap instant read correctly; explicit stop zone (America/Chicago) wins over the address.
- Web loads list, load page Appt lines, Edit load "Delivery appointment (EST) Tomorrow · 10:30 AM" (browser in LA, UTC or NY), packet PDF (all 5 stops of MTZ-1005) all print stop times in the stop's zone, named. Packet email captured with the PDF.
- Edit load: Escape discards, Enter submits once, double-click Save sends one PATCH, edits persist (UI after reload + API), duplicate load number refused in plain words, Load # capped at 40.
- POST /api/loads refuses empty/41-char reference, missing/bad phone, lat 91, negative/huge radius, Feb 30, non-date, unknown zone, foreign vehicle id (400/404, plain messages).
- Roles × plans (RIO Complete, RIO Fleet Free, RIO Broker × 4 roles): every write action 403s exactly when role or plan forbids it, otherwise passes authorization; no 5xx; action buttons hidden for roles without the permission; locked modules redirect.
- Visual: 26 pages × 1366/1920/390 × light/dark + broker pages: no blank paint, no sideways scroll.
- Sign in / forgot password / sign up / change password: plain messages, no account enumeration.
