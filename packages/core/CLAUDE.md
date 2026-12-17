# packages/core: shared domain logic

Pure TypeScript used by `apps/web`, `apps/worker` and `apps/mobile` (the app imports it through `file:../../packages/core`).

## Rules

- **No I/O**: no database, network, Redis, Node-only or React Native-only APIs. Inputs in, values out. This keeps it importable by the phone app.
- Every module has a `*.test.ts` next to it (vitest). Change behaviour → change or add tests in the same PR.
- Changing a rule here changes web and app at once; the app only gets it with its next store build, so keep wire formats backward compatible.

## Modules

| File | What |
|---|---|
| `rbac.ts` | `ORG_ROLES`, `PERMISSIONS`, `ROLE_PERMISSIONS`, `MODULES`, `MODULE_PERMISSIONS`, `TenantContext` helpers |
| `plan-features.ts` | FEATURES, FEATURE_GROUPS, LIMITS (`vehicles`, `drivers`, `members`, `trackers`, `loadsPerMonth`, `historyDays`), FEATURE_PERMISSIONS (a locked feature removes permissions), `DEFAULT_MENU_LAYOUT` (PR #84) |
| `trips.ts` | Trip detection (`TRIP_ENGINE_VERSION` 3: driving = ignition on OR ≥ 5 km/h; trip ≥ 200 m; stop ≥ 5 min; gap 20 min). Bump the version when results change: daily stats rebuild themselves |
| `activity.ts` | Stops, idling, speeding, mileage per local day |
| `freshness.ts` | Stale fix / parked / no-signal rules shared by map, dashboard and app |
| `vehicle-status.ts` | One live status per tracked vehicle (`vehicleLiveState`: moving, idle, stopped, power_cut, parked, offline) for lists, dashboard, map and app; `countFleet` for the dashboard tiles and map chips |
| `driver-status.ts` | One status per driver on the map (driving, stopped, no signal, location off, signed out, waiting) and "2 h" durations; `phoneAppState` (the driver app's state from its last report); `driverLastSeen` ("Location off · last seen 47 min ago") |
| `gps.ts`, `geo.ts`, `units.ts` | Position normalisation helpers, distances, unit conversion |
| `place-text.ts` | How a position reads: `townText(town, unit)` in the company's unit ("6 mi NE of …"), `placeText` (street, else town, else "Location received"; never coordinates) |
| `load-progress.ts` | Load progress bar maths shared by web and app: done/left distance, percent, stop dot positions, "Stop 2 of 4 · 228 of 541 km done" in company units |
| `load-map-view.ts` | What a load's map fits and draws: `positionOnRoute` (a last position far from the trip, e.g. a phone abroad, never decides the view), `loadMapView` (fit points, trail without far-away jumps), `guardedRouteLines` (no driven / still-to-go line from an off-route position), `splitAtAntimeridian`, `farFromRouteNote` ("Last location is far from this route (…)") |
| `loads.ts` | Load status machine and ETA (`estimateLoadEta`; since PR #87 also `etaPositionFresh`: no ETA if the ping is > 12 h old or > 6,000 km away); `deliveryPunctuality` (delivered on time or late vs the delivery appointment, judged at the arrival at the delivery when known); `loadSignal` (is a load "location off": the driver's phone counts, so load and driver cards agree); `driverWork` ("on PO-1" vs "Request sent · PO-2"); `phoneLoadTurn` (which of one phone's loads tracks now; the others "Starts later"); `loadLook` / `loadSignalNote` (one grouping for web and both apps: Late wins over Location off, which becomes a second line; "Waiting for first location"); `reachedStopChange` (reached stops are locked whole) |
| `driver-miles.ts` | Driver miles from map distance, never GPS: `driverMiles` (loaded = each load pickup → stops → delivery; empty = one delivery → the same driver's next pickup; only loads that ran count; team drivers each get full miles), `milesValue`; office changes `applyMileChanges` (append-only log, newest by seq per trip, empty trips keyed by their from-load), `legLocked` (closed periods), `statementTotals` (sum of rounded trips), `milesRangeInZone` (week/month in the company's calendar), `typedDistanceMeters` |
| `driver-phone-alerts.ts` | When a driver's phone deserves an alert: `driverAlertDecision` (only a driver moving in the last 15 min, truck tracker not live, no phone load; company switches), `driverHealthChanges` (edge: location off, battery at the company mark), `driverReminder` (push text), `normalizeDriverAlertSettings`, defaults and limits |
| `document-trash.ts` | The 30-day document trash: `TRASH_DAYS`, `DELETE_REASONS` (Wrong load, Blurry, Duplicate, Other), `purgeCutoff`, `inTrash`, `trashDaysLeft` / `trashLeftText`, confirmation words (`trashTitle` "Move this photo to trash?", `trashBody`, `trashToast`, `removedByText`), `UNDO_MS` |
| `dates.ts` | `isDateOnly` / `parseDateOnly`: real calendar dates typed as YYYY-MM-DD (licence and document expiry, renewals), shared by API and app |
| `alerts.ts` | Alert rule evaluation helpers |
| `phone.ts` | Canada/US +1 phone rules shared by server, web and app: `checkPhone`, `toE164`, `formatNational`, `displayPhone`, `countryOfAreaCode` (the web's `lib/phone.ts` `normalizePhone` wraps it) |
| `timezones.ts` | Effective zone, DST-safe day ranges, curated Canada/US abbreviations |
| `stop-time.ts` | Stop times, always in the stop's own zone with its abbreviation: `stopTime` ("Thu, Dec 10 · 10:30 AM EST" / "Today · 10:30 AM EST"), `stopHour`, `stopClockText`, `viewerTime` ("7:30 AM PST your time", a second line only), `stopZone`, `stopDocTime` ("Thu, Dec 10, 2026 · 10:30 AM EST": documents read later, never "Today") |
| `appointments.ts` | Late / missed appointments: `appointmentStatus` (next stop not reached; missed after the 15-min grace), `appointmentWords` ("Missed 10:30 AM EST appt · 1 h 12 min ago"), `lateAlertWords`, `driverLateMessage`, `shouldAlertAppointment`, `etaWithAppointment` |
| `renewals.ts`, `maintenance.ts`, `schedule.ts` | Due states and schedules |
| `channels.ts` | Redis channel names: `rio:org:<id>:locations`, `:alerts`, `:seen` |
| `identity.ts` | IMEI checks |
| `app-version.ts` | Mobile version compare for the update gate |
| `map-usage.ts` | Map/address services RIO pays for: items, free allowances, prices, monthly cost estimate and per-company share |
| `map-packages.ts` | Map packages per company (Standard / Google), truck routing add-on, caps, add-on charges |
| `invoices.ts` | Invoices a company sends its customers: money in whole cents (`invoiceTotals`, `formatMoney`, `parseMoney`), numbers (`formatInvoiceNumber` "INV-0007"), due dates and terms, status rules (`invoiceStatusAfter`: unpaid ↔ paid, void is final), `invoiceLineFromLoad`, `invoiceProblems`, `invoiceListSummary` |
| `csv.ts` | Spreadsheet exports: `csvFile` (starts with `CSV_BOM`, the UTF-8 byte order mark Excel needs), `csvTime` (company zone, "2026-12-10 05:52"), `csvZone`, status words (`VEHICLE_STATUS_WORD`, `DRIVER_APP_WORD`, `statusWord`) |
| `sort.ts` | `naturalCompare` / `sortNatural` ("Truck 2" before "Truck 10") for lists and emails |
| `truck.ts` | Truck profiles, HERE Routing v8 truck parameters, reading HERE routes, Flexible Polyline decoding |

Run: `pnpm --filter @rio-gps/core test` and `pnpm --filter @rio-gps/core typecheck`.
