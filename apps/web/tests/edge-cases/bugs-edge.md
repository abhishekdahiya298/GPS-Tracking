# RIO GPS edge-case testing: bug list (2026-12-11)

Branch `test/edge-cases` (from `origin/fix/matrix-bugs` 73ef37b = release/2026-12-10-b + 17 matrix fixes).
Production build (`NODE_ENV=production next build`) on :3130, DB `rio_tedge` (demo plan companies +
**Matrix Pacific Freight**: zone America/Los_Angeles, miles; trucks 701-703, drivers Carlos/Aisha/Ben/Dana).
Email/push/SMS captured locally (`tests/edge-cases/capture-outbound.cjs`), nothing sent. Time travel by
sending Traccar webhook positions with past fix times and by SQL.

Severity: **S1** tenancy / data loss / blocks a task, **S2** wrong information a user acts on (or money),
**S3** wrong but recoverable, a 500 instead of a 4xx, rule violation, **S4** polish.

Tests: server suite `apps/web/tests/edge-cases/*.test.ts` (run: header of `tests/edge-cases/helpers.ts`,
config `vitest.edge-cases.config.ts`, not part of `pnpm test`), unit tests `apps/web/src/lib/edge-cases.test.ts`
(in `pnpm test`). Known bugs are `it.fails(..., "bugs-edge.md#E-xx")`: they flip red when a fix lands
(then remove the mark).

| ID | Sev | One line | Status |
|---|---|---|---|
| E-12 | S1 | Another company can flip your driver to "Signed out" (`POST /api/drivers/:id/app-signout` with a foreign id → 200, writes `driver_app_status`). | Fixed 2026-12-11: 404 for another company's driver; status updates scoped by organization |
| E-04 | S2 | "Delivered late" is measured when the truck **leaves** the delivery, not when it arrived; and the end time is server receive time. | Fixed: judged at `delivery_arrived_at` (position time); `ended_at` = the ending position's time |
| E-08 | S2 | Accept + Decline at the same time: load ends **declined** but `accepted_at` set and a **billable load** recorded. | Fixed: conditional UPDATE … RETURNING; loser 409; billing by the winner only |
| E-09 | S2 | Re-dispatching a picked-up load to a driver who declines ends the load ("declined") and it can't be given to anyone else. | Fixed: hand-back to "Needs a driver", still in transit |
| E-10 | S2 | Two dispatchers editing one load: the second save silently overwrites the first (no version check; the popup sends every field). | Fixed: `version` on load DTOs, sent by the forms; stale → 409 |
| E-11 | S3 | Plan limits race: quick double submits pass Free Basic's 2 vehicles (5-6 made) and 5 loads/month (8-10 made); then "You've added 6 of 5". | Fixed: advisory lock in the insert's transaction |
| E-13 | S3 | Trips report ignores the plan's history limit (RIO Fleet 365 days: a 400-day-old trip is returned; the map history refuses it). | Fixed: trips and activity reports clamp to the plan's history |
| E-02 | S3 | A NUL character (`\u0000`) in any text field → 500 on create load/driver/vehicle/place, edit load, profile, search, load search. | Fixed: `readJson` refuses NUL (400); search drops it; DB bad-input errors → 400 |
| E-01 | S3 | `GET /api/loads/<non-uuid>/packet` → 500 (database error) instead of 404. | Fixed: 404 |
| E-03 | S3 | `POST /api/alerts/acknowledge {ids:[1e20]}` → 500 (bigint overflow) instead of 400. | Fixed: 400 |
| E-05 | S3 | The packet PDF (emailed, kept on file) prints relative days: "Today - 10:25 AM EST". | Fixed: core `stopDocTime` (full date with year) |
| E-07 | S3 | Positions recorded before the load existed move it ("Arrived at pickup" two days before "Created"). | Fixed: positions > 2 min older than the load are ignored |
| E-14 | S3 | CSV exports have no UTF-8 BOM: Excel shows "QuÃ©bec", Punjabi names as garbage. | Fixed: core `CSV_BOM` on every CSV |
| E-15 | S3 | Loads CSV has one "Time zone" column (the pickup's): a delivery after a DST change is labelled with the wrong abbreviation. | Fixed: Pickup zone / Delivery zone / ETA zone columns |
| E-16 | S3 | Packet PDF drops every character outside Latin-1: "Łukasz Wiśniewski" → "ukasz Winiewski", Punjabi/Chinese names and emoji vanish. | Fixed: Noto Sans + Gurmukhi + Devanagari embedded (subset); unknown letters "?" |
| E-06 | S4 | Packet PDF "Completed" time is in the company zone (PST) while the load page shows the delivery's zone (EST). | Fixed: delivery's zone |

Totals: **S1 1 · S2 4 · S3 10 · S4 1** (16). All fixed on `fix/edge-cases` (2026-12-11); the `it.fails` marks are removed.
Test changes with the fixes: the delivered-late lifecycle back-dates the load's creation (its positions are from before "now"), E-07 has its own scenario, and the stale-edit test sends the `version` the popup was opened with.

---

## S1

### E-12 Cross-company "Sign out of the app" changes another company's driver
- **Steps:** sign in as `demo-plan-rio-complete-admin@example.com`; `POST /api/drivers/<Ben Park's id (Matrix Pacific Freight)>/app-signout` (bearer, no body).
- **Actual:** 200 `{"signedOut":0}`. Ben's sessions are not revoked (they are filtered by organization), but
  `driver_app_status.signed_in` is set to false for Ben with no organization filter, so Matrix's Drivers
  list / map show Ben "Signed out" while his phone is still sharing.
- **Expected:** 404 "Driver not found" (rule 3: foreign ids → 404) and nothing written.
- **Suspected:** `apps/web/src/lib/driver-app.ts` `signOutDriverEverywhere` (the `driverAppStatus` update has
  only `driverId`), and the route `apps/web/src/app/api/drivers/[id]/app-signout/route.ts` never checks the driver
  belongs to `ctx.organizationId`. Same unscoped `driverAppStatus` updates at `driver-app.ts:399`
  (ask-location; the route checks first) and `driver-links.ts:134/391` (worth a look).
- **Test:** `tenancy-auth.test.ts` "Sign out of the app for another company's driver…" (`it.fails` E-12).

## S2

### E-04 On time / late judged at departure, with the server's clock
- **Steps:** truck load LA → Newark, delivery appointment T. Truck arrives at Newark T-30 min, unloads, leaves at T+4 h (tracker positions with those fix times).
- **Actual:** load page / API `delivered: { late: true, lateByMinutes: 240 }` ("4 h late") although the truck
  arrived 30 min early. `endedAt` is when the server processed the leaving position (19:25:38), not the
  position's time (19:24:37); a tracker uploading a backlog makes this hours off.
- **Expected:** punctuality from the arrival at the delivery (`arrived_delivery` event time), and `endedAt` =
  the time of the position that ended the load.
- **Suspected:** `apps/web/src/lib/loads.ts` (`delivered: deliveryPunctuality(r.status, r.endedAt, …)`),
  `apps/web/src/lib/load-tracking.ts` `applyLoadPositions` (`endedAt: now`), mobile `apps/mobile/src/loads/model.ts`
  `deliveredAt`. The manual "Delivered" button and the driver app's Delivered use "now" too (fine there).
- **Tests:** `load-lifecycle.test.ts` "a truck that arrived 30 min before…", "the load's end time is the position…" (`it.fails` E-04).

### E-08 Accept and Decline race: declined, accepted and billed
- **Steps:** broker (`demo-plan-rio-broker-admin`) sends a phone load to Ben; Ben's app sends `accept` and `decline` at the same moment (double tap, two phones, retry).
- **Actual:** both 200; 5 of 6 tries end `status = declined`, `accepted_at` set, events "accepted" and
  "declined", and a row in `billable_loads` (the broker pays for a load the driver declined).
- **Expected:** one answer wins; the other is a 400 ("You already accepted…" / "This load has ended").
- **Suspected:** `apps/web/src/lib/driver-loads.ts` `answerLoad`: the decline `update` has no
  `acceptedAt is null` / status condition (accept's update has one, decline's doesn't).
- **Test:** `concurrency.test.ts` "the load ends up either accepted or declined…" (`it.fails` E-08).

### E-09 Re-dispatch mid-route, new driver declines → load dead
- **Steps:** Ben accepts a broker load and picks it up (status In transit). Broker changes the driver to Aisha (truck broke down). Aisha taps Decline. Broker tries to give it to Carlos.
- **Actual:** Aisha's decline sets the in-transit load to `declined` (ended); the broker's next edit is 400
  "This load has ended and can no longer be changed". The freight is still on the road; the load must be
  re-created (history, paperwork and tracking split).
- **Expected:** declining a hand-over of a load under way returns it to the broker without a driver (or back to
  "needs a driver"), not ended; or the broker can reassign.
- **Suspected:** `apps/web/src/lib/driver-loads.ts` `answerLoad` decline branch (ends any non-accepted load
  regardless of `status` / `stop_index`); `apps/web/src/lib/loads.ts` `updateLoad` `newDriver` (keeps `in_transit`
  with `acceptedAt = null`).
- **Test:** `concurrency.test.ts` "a picked-up load given to a driver who declines…" (`it.fails` E-09).

### E-10 Lost update between two dispatchers
- **Steps:** dispatcher A opens Edit load and moves the delivery appointment 3 h later, saves. Dispatcher B had the same popup open since before, adds a gate code to the notes, saves.
- **Actual:** B's save returns 200 and writes B's stale delivery (the popup sends every field: `new-load-dialog.tsx:154`),
  A's new time is gone. Nobody is told.
- **Expected:** B gets 409 "This load was changed by … Refresh" (send `updatedAt` / a version and compare), or
  only changed fields are sent.
- **Suspected:** `apps/web/src/lib/loads.ts` `updateLoad` (the optimistic check covers only `status`/`stop_index`),
  `apps/web/src/app/(app)/loads/new-load-dialog.tsx`, `load-form.tsx`.
- **Test:** `concurrency.test.ts` "the second save from a stale form…" (`it.fails` E-10).

## S3

### E-11 Plan limits pass on quick double submits
- **Steps:** Free Basic company at 0 vehicles / 0 loads this month; 8 `POST /api/vehicles` and 20 `POST /api/loads` at once.
- **Actual:** 5-6 vehicles (limit 2) and 8-10 loads (limit 5) created; the refusal then reads "You've added 6 of 5 loads".
  Drivers and team members hold (they lock inside the insert's transaction).
- **Expected:** at most the limit.
- **Suspected:** `apps/web/src/lib/vehicles.ts:129` and `apps/web/src/lib/loads.ts:575` call `assertCanAdd` without
  the insert's transaction, so the `for update` lock on the organization ends before the insert.
- **Tests:** `concurrency.test.ts` "eight quick Add vehicle submits…", "twenty quick New load submits…" (`it.fails` E-11).

### E-13 Trips report reads past the plan's history
- **Steps:** RIO Fleet (history 365 days); a trip 400 days ago; `GET /api/reports/trips?deviceId=…&from=-401d&to=-399d`.
- **Actual:** the trip is returned (and in CSV). `GET /api/locations/history` for the same range returns 0 points (`limitedFrom`).
- **Expected:** the same limit as history (clamp `from` or refuse).
- **Suspected:** `apps/web/src/app/api/reports/trips/route.ts` (no `historyStartLimit`); check `reports/activity` too.
- **Test:** `tenancy-auth.test.ts` "the trips report can't read further back…" (`it.fails` E-13).

### E-02 NUL character → 500 everywhere
- **Steps:** any text field containing `\u0000` (pasted from a PDF / a buggy client), e.g. `POST /api/loads {customerName:"Acme\u0000Freight"}`.
- **Actual:** 500 INTERNAL_ERROR on create load, driver, vehicle, place; edit load; profile; `/api/search?q=`; `/api/loads?q=` (Postgres rejects 0x00 in text).
- **Expected:** 400 with a plain message, or strip control characters in the shared text schema.
- **Suspected:** zod text schemas (`optionalText` in `lib/loads.ts`, `lib/schemas`, `PersonNameSchema`), search `q` parsing.
- **Test:** `robustness.test.ts` "a NUL character in a name is refused…" (`it.fails` E-02).

### E-01 Packet with a bad id → 500
- **Steps:** `GET /api/loads/not-a-uuid/packet`.
- **Actual:** 500 (`Failed query … loads.id = 'not-a-uuid'`). Other load routes answer 404.
- **Suspected:** `apps/web/src/lib/paperwork.ts` `buildLoadPacket` (no uuid check like `loadRow`).
- **Test:** `robustness.test.ts` (`it.fails` E-01).

### E-03 Alert acknowledge with a huge id → 500
- **Steps:** `POST /api/alerts/acknowledge {"ids":[1e20]}` (or 2^63).
- **Actual:** 500. **Expected:** 400. **Suspected:** `apps/web/src/app/api/alerts/acknowledge/route.ts` schema (`z.number().int().positive()` needs `.max(Number.MAX_SAFE_INTEGER)`).
- **Test:** `robustness.test.ts` (`it.fails` E-03).

### E-05 Packet PDF says "Today"
- **Steps:** deliver a load whose delivery appointment was today; open the auto-sent packet PDF (or GET `/api/loads/:id/packet`).
- **Actual:** "DELIVERY · APPOINTMENT · Today - 10:25 AM EST". The PDF goes to the customer / accounting and is read days later.
- **Expected:** a full date ("Thu, Dec 10 - 10:25 AM EST").
- **Suspected:** `apps/web/src/lib/paperwork.ts` `buildLoadPacket` `appt()` → `stopTime(…)` with the default `now`.
- **Test:** `load-lifecycle.test.ts` "the packet PDF never says Today / Tomorrow…" (`it.fails` E-05).

### E-07 Positions older than the load move it
- **Steps:** create a truck load now; the tracker then uploads buffered positions from two days ago at the pickup.
- **Actual:** timeline "Arrived at pickup Dec 8 … Departed … Created Dec 10"; status jumps ahead on old data.
- **Expected:** positions recorded before the load was created (or accepted) don't advance it.
- **Suspected:** `apps/web/src/lib/load-tracking.ts` `applyLoadPositions` (only compares with `lastPositionAt`).
- **Test:** `load-lifecycle.test.ts` "positions recorded before the load existed…" (`it.fails` E-07).

### E-14 CSV without a byte order mark
- **Actual:** `csvFile` output starts with the header; Excel on Windows opens it as ANSI: "Transport QuÃ©bec LtÃ©e".
- **Expected:** `﻿` first (all CSVs: loads, vehicles, drivers, trips, billing).
- **Suspected:** `packages/core/src/csv.ts` `csvFile`, `packages/core/src/trips.ts` trips CSV, client-side CSVs in drivers/vehicles views.
- **Test:** `src/lib/edge-cases.test.ts` (`it.fails` E-14).

### E-15 Loads CSV zone column wrong across DST
- **Steps:** company zone Pacific; pickup Sat Mar 13 2027 08:00 PST, delivery Mon Mar 15 2027 08:00 PDT (US DST starts **Sun Mar 14 2027**; note: Mar 8 / Nov 1 are the 2026 dates; 2027's are Mar 14 / Nov 7).
- **Actual:** `…,2027-03-15 08:00,…,PST` (one Time zone column from the pickup's instant).
- **Expected:** a zone/offset per time (or ISO with offset).
- **Suspected:** `apps/web/src/lib/load-csv.ts` (`csvZone(timeZone, l.pickup.appointmentAt …)`).
- **Test:** `src/lib/edge-cases.test.ts` (`it.fails` E-15).

### E-16 Packet PDF drops letters
- **Actual:** `pdfText` removes everything outside Latin-1 (Helvetica): "Łukasz Wiśniewski" → "ukasz Winiewski"; "ਹਰਜੀਤ ਸਿੰਘ", "東京", emoji → empty. Driver, customer, stop names and references in the PDF become wrong or blank with no hint.
- **Expected:** embed a Unicode font (Noto Sans + Gurmukhi), or at least transliterate (Ł→L, ś→s) and show "?" rather than nothing.
- **Suspected:** `apps/web/src/lib/load-packet-pdf.ts` `pdfText` / `StandardFonts.Helvetica`.
- **Test:** `src/lib/edge-cases.test.ts` (`it.fails` E-16).

## S4

### E-06 Packet "Completed" in the company zone
- **Actual:** PDF "Completed Dec 10, 11:25 AM PST" for a Newark delivery; the load page (W-4 fix) says the end in the delivery's zone (EST).
- **Suspected:** `apps/web/src/lib/paperwork.ts` `buildLoadPacket` `when(load.endedAt)` (company formatter).
- **Test:** `load-lifecycle.test.ts` (`it.fails` E-06).

---

## Checked and fine (regression tests added, passing)
- Every API route fuzzed with bad ids (`not-a-uuid`, nil UUID, SQL text), malformed JSON, `null`, `[]`, 100 kB strings, out-of-range coords, junk query params: only E-01 / E-02 / E-03 gave 500s.
- HTML/script in references and names: escaped in emails (packet, alerts); the web has no raw-HTML sinks; PDFs print it as text.
- Emoji, accents, RTL marks, lone surrogates stored and returned as typed (apart from the PDF, E-16).
- DST conversions in core (`wallTimeToUtc`, `stopSlots`, `stopWhen`) for Mar 14 / Nov 7 2027 and Mar 8 2026 in NY/Chicago/LA/Regina/Phoenix/St John's: correct (gap → after, repeated hour → first, 46/50 slots).
- Missed pickup: one `load_late` alert, one email per admin/manager/dispatcher, in the company zone; no repeat after a late arrival.
- Delivery: packet emailed automatically once per recipient with the PDF; appointments in each stop's zone.
- Cancel after pickup: reason kept; no edits; app/manual Delivered refused; later positions don't revive it. (There is no "reopen" for a cancelled/delivered load: product gap, not tested.)
- Owner cancels while the driver accepts: stays cancelled. Accepting three times: one event, one billable load. Same reference twice at once: one 201, one 409.
- Tenancy: another company's loads/drivers/vehicles/packets/ask-location/history/share links → 404; alert acknowledge of foreign ids → 0.
- Sign-in: removed team member → 401 at once (sessions deleted); driver signed out by the company, signed out on the phone, or made inactive → 401 on report/loads; garbage bearer tokens → 401.
- Platform admin: no customer data without View as; View as start is audited; org admin can't use admin APIs or View as.
- Alerts: suspended/archived companies and plans with Alerts locked get no push/email (code review of `deliver`); speeding once per episode with re-arm rules; zone edge band.
