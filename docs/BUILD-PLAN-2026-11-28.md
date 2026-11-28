# RIO GPS: build plan from the 2026-11-28 design review (for local development)

The designs are on the web canvas (claude.ai/artifact/PM21ByRuX73w7yJpKEDxuU). This list says what the live site must change to match them. Work in VS Code with Claude, test locally, then push. Each item lists the board, what is wrong today, what to build, the files, and how to check it.

## 0. Local setup (one time)

1. Clone `abhishekdahiya298/rio-gps` and run `pnpm install` (Node 20+, pnpm 9.15).
2. Start Postgres and Redis. The simplest way is Docker: `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=dev postgres:16` and `docker run -d -p 6379:6379 redis:7`.
3. Copy `.env.example` to `apps/web/.env.local` and fill in:
   - `RIO_DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET`, `AUTH_URL=http://localhost:3000`
   - Traccar values can point at a dummy; the live map then shows demo data only.
4. Run `pnpm db:migrate`, then `pnpm dev:web`. The site is at http://localhost:3000.
5. Checks before every push:
   - `pnpm typecheck`
   - `pnpm --filter @rio-gps/web test`
   - Integration tests: `cd apps/web && TEST_DATABASE_URL=… TEST_REDIS_URL=… pnpm exec vitest run -c vitest.integration.config.ts`
   - `next build`
6. Push a branch, open a PR, wait for CI to pass, merge, then run the Deploy workflow (as before).

## 1. Plans: carrier and broker get different load tools (C22, A33B)

**Today:** plans have a single "Loads in side menu" switch. Carrier and broker see the same load pages.

**Build:**
- A feature list per plan. Keys:
  - `map.drivers`, `trackers`, `vehicles`, `maintenance`
  - `loads.own`, `loads.paperwork`, `loads.multistop`, `loads.acceptRequests`
  - `broker.dashboard`, `broker.loadsMap`, `broker.sendAny`, `broker.requests`, `broker.checkCalls`
  - `share.links`, `share.packet`, `alerts`, `reports`
- Plus limits: drivers, trucks, loads/month, links/month, storage GB, history days.
- Each feature has a "not in plan" mode: hide, or show with a lock.
- Menu set per plan: Carrier, Broker or Full.

**Files:**
- `packages/db/src/schema` (plans.options jsonb already exists, so store the features there)
- `apps/web/src/lib/plans.ts` (`PlanAccess`): replace `loadsInMenu` with `features` and `menu`
- `components/app/nav-config.ts`
- Page guards in each route's `page.tsx`
- API checks in `/api/loads*` and `/api/drivers/lookup`
- Console page `(platform)/admin/plans` (matrix, as on C22)

**Check:**
- A carrier test org sees only own-driver loads; `/loads/map` and the broker dashboard return 404 or show a lock.
- A broker test org sees no Vehicles, Devices or Maintenance.
- Unit tests for `buildNav` per menu set.

## 2. Side menu: fewer items, grouped (A33B)

**Today:** 12–14 flat items.

**Build:**
- **Carrier** (7 items): Dashboard, Live map, Drivers & loads (one item → `/drivers` with the Drivers | Loads tabs), Fleet group (Vehicles, GPS devices, Maintenance; opens by itself on those pages), Trip history, Alerts & zones (one item, two tabs), Reports. Settings and Help sit at the bottom. Team, Plan & billing and My account move into Settings tabs.
- **Broker** (6 items): Dashboard, Live loads map, Loads, Carrier requests, Shared links, Reports.
- **Free plan:** same as carrier, with locks and an Upgrade button.

**Files:**
- `components/app/nav-config.ts` (add groups and badges)
- The sidebar component
- `settings/*` (tabs)

**Check:** the active item and open group are correct on every route; badges show counts.

## 3. Dashboard (A01 carrier, A45 broker)

**Today:** the live dashboard does not match A01.

**Build A01 exactly:**
- Header with greeting, plus Export and Open live map buttons.
- Five gradient tiles: Total, Moving, Idling, Stopped, Offline, each with a % pill.
- Fleet live map card with filter chips and a vehicle strip.
- Fleet status donut.
- Recent alerts as tinted cards.
- Quick actions, Distance last 7 days, and Needs attention.

**Build A45 for broker plans (`broker.dashboard`):**
- Tiles: Active, In transit, Late, Location off, Waiting, Delivered.
- Live loads map card.
- Load status donut.
- Needs you now, each with one action.
- Quick actions, Delivered last 7 days, Latest activity, Today's pickups & deliveries, Carriers 30 days.

**Files:**
- `(app)/dashboard/page.tsx`: choose carrier or broker by plan.
- `fleet-glance.tsx`, `fleet-trends.tsx`, `loads-panels.tsx`
- A new `broker-dashboard.tsx`
- Reuse the A01 card classes (`kpi sm`, `card`, `ch`, `well`).

**Check:** compare side by side with the boards at 1440 and 1366 widths.

## 4. Live map with drivers (A03, A03B)

**Today:** the Drivers tab cards don't match. Clicking a driver shows nothing useful.

**Build:**
- **Left list:** compact driver cards, each with:
  - status chips and battery
  - a compact load block (ref, status, ETA, pickup → delivery, progress, miles, docs)
  - the attached vehicle
  - "Assign load" when the driver has no load
- **Click a driver (card or pin):**
  - The driver panel docks on the right of the map (392 px).
  - It shows the header with prev/next, speed, battery and last update, then the load (stops, progress, Open load, Change driver), the vehicle, today's totals, and Call / Message / Trip history / Driver page.
  - The list card is highlighted and the pin enlarged.
- **Click a load:** quick view popup with full addresses, progress, paperwork, Open load / Change driver / Share link.
- **Assign load:** popup with open loads, nearest pickup first, plus "+ New load".

**Files:**
- `(app)/map/drivers-map-panel.tsx`
- `live-map.tsx`
- A new `driver-panel.tsx`
- `api/drivers/map/route.ts`: it already attaches the open load; add today's totals.

**Check:** every click opens on the same screen; Esc closes; the URL keeps `?driver=` so refresh keeps the panel open.

## 5. Drivers & Loads screens (A09, A09L, A42)

**Today:** the action buttons navigate away, and the layout differs.

**Build:**
- **A09 Drivers list:**
  - Rows without a load show Assign load + New load.
  - Manage menu.
  - New load dialog: 960 px, two columns, no scrolling.
- **A09L Loads tab:**
  - Each row has Open + ⋯ (Quick view, Change driver, Paperwork, Share tracking link, Edit load, Cancel load).
  - A bulk bar appears when rows are selected.
  - Every action is a popup over the list (rules on A09: no scroll, footer buttons, 960 px forms, 480 px confirms).
- **A42 driver page:** hero, facts row, Now on load with mini map, KPI tiles, load history (full width), paperwork + driver documents.

**Files:**
- `(app)/drivers/*` (drivers-view, drivers-tabs, loads/page, assign-load-dialog, driver-record)
- `(app)/loads/load-form.tsx` (reuse inside the dialog)
- `loads-view.tsx`

**Check:**
- No action changes the page; the list keeps its scroll position and filters after a dialog closes.
- The dialogs fit 1366×768.

## 6. Broker live loads map (A38B)

**Build:**
- Left list sorted with needs-attention first, plus filter tiles.
- Map with routes: solid line for driven, dotted for still to go; pickup and delivery rings; faded pin when location is off.
- Load quick view.
- "+ New load" opens the broker dialog: shipper, pickup/delivery, carrier, driver mobile lookup, carrier tracker or driver app, paperwork, shipper link.

**Files:**
- `(app)/loads/map`
- The new-load dialog, reusing `driver-lookup.tsx`

**Check:** only shown when the plan has `broker.loadsMap`.

## 7. Trip history (A12, A12B, A12C)

**Today:** the page does not match A12. "Trip history" buttons don't land pre-filtered.

**Build:**
- A12 layout: vehicle picker, range chips, KPI tiles, map with playback bar, and a trips & stops list.
- A12B: day-by-day view for long ranges, with the simplified-line notice (the server already returns `detail=auto`).
- A12C: Vehicle / Driver / Load switch; one trip opens a detail panel (stats, events, Replay, Download).
- Every entry point passes filters:
  - `/map/history?vehicle=…&day=today`
  - `?driver=…`
  - `?load=…` (pickup→delivery only)

**Files:**
- `(app)/map/history-panel.tsx`
- `lib/locations.ts`: by-driver query across trucks and phone.
- Links from the vehicle page, driver page, live map panel and load page.

**Check:**
- A 7-day range never hits the 20k limit.
- A driver who switched trucks shows all trips, with a chip saying what tracked each one.

## 8. Vehicles (A04, A05)

- **A04:** the "Last seen · tracker" column shows the tracker name chip and the full IMEI, with the last 6 digits in bold.
- **A05:**
  - The GPS device card shows the IMEI.
  - The Driver card shows the driver's current load (On load, route, ETA, All loads → driver page).
  - There is no load history on the vehicle.

## Order

Do them in this order:
1. Plans + menu (1, 2): everything else depends on the plan features.
2. Dashboard (3)
3. Live map (4)
4. Drivers & Loads (5)
5. Broker map (6)
6. Trip history (7)
7. Vehicles (8)

One PR per item, tested locally before each push.
