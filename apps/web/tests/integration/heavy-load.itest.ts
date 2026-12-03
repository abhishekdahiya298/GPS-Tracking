/**
 * Heavy-load timing check for the endpoints the phone app polls. Opt-in (seeds a big company):
 *   RIO_PERF=1 pnpm exec vitest run -c vitest.integration.config.ts tests/integration/heavy-load.itest.ts
 * Prints the median time of each call and fails when one is far slower than a phone can wait for.
 */
import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCustomer } from "@/lib/customers";
import { createUserWithMembership } from "@/lib/admin-users";
import { listPlans } from "@/lib/plans";
import { getAuth } from "@/lib/auth";
import { GET as locationsGET } from "@/app/api/locations/current/route";
import { GET as loadsGET } from "@/app/api/loads/route";
import { GET as driversGET } from "@/app/api/drivers/route";
import { GET as alertsGET } from "@/app/api/alerts/route";
import { GET as planGET } from "@/app/api/plan/route";
import { GET as vehiclesGET } from "@/app/api/vehicles/route";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const VEHICLES = Number(process.env.RIO_PERF_VEHICLES ?? 2000);
const DRIVERS = Number(process.env.RIO_PERF_DRIVERS ?? 1500);
const LOADS = Number(process.env.RIO_PERF_LOADS ?? 20000);
const ALERTS = Number(process.env.RIO_PERF_ALERTS ?? 50000);
let cookie = "";
let orgId = "";

const run = process.env.RIO_PERF === "1";

beforeAll(async () => {
  if (!run) return;
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, gps_devices restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((p) => [p.name, p.id]));
  const [root] = await db.insert(schema.users).values({ email: "root@perf.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  orgId = (await createCustomer(root!.id, { name: "Big Fleet", slug: "big-fleet", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["Free (internal & testing)"], admin: { email: "owner@perf.test", name: "Owner" } }, { ipAddress: null, userAgent: null })).organizationId;
  await createUserWithMembership({ email: "boss@perf.test", name: "Boss", password: PASSWORD, organizationSlug: "big-fleet", role: "ORG_ADMIN" });

  const o = orgId;
  // Vehicles, trackers, assignments and the latest fix (spread over Ontario and the US Midwest).
  await db.execute(sql`insert into vehicles (organization_id, name, unit_number, type) select ${o}, 'Truck ' || g, g::text, case when g % 5 = 0 then 'trailer' else 'truck' end from generate_series(1, ${VEHICLES}) g`);
  await db.execute(sql`insert into gps_devices (organization_id, external_device_id, imei, name, last_seen_at) select ${o}, 'perf-' || g, (350000000000000 + g)::text, 'Tracker ' || g, now() - (g % 300) * interval '1 minute' from generate_series(1, ${VEHICLES}) g`);
  await db.execute(sql`insert into device_assignments (organization_id, device_id, vehicle_id) select ${o}, d.id, v.id from (select id, row_number() over (order by external_device_id) n from gps_devices where organization_id = ${o}) d join (select id, row_number() over (order by name) n from vehicles where organization_id = ${o}) v on v.n = d.n`);
  await db.execute(sql`insert into current_locations (device_id, organization_id, latitude, longitude, speed_kph, heading_deg, recorded_at, ignition, motion) select id, ${o}, 40 + random() * 6, -90 + random() * 12, (random() * 100)::int, random() * 360, now() - (random() * 600) * interval '1 minute', random() > 0.4, random() > 0.5 from gps_devices where organization_id = ${o}`);
  // Drivers: most with a truck.
  await db.execute(sql`insert into drivers (organization_id, name, phone, vehicle_id, app_link) select ${o}, 'Driver ' || g, '+1416' || lpad((5550000 + g)::text, 7, '0'), (select id from vehicles where organization_id = ${o} and unit_number = g::text), 'active' from generate_series(1, ${DRIVERS}) g`);
  // Loads: ~5% open, the rest finished (a busy year).
  await db.execute(sql`insert into loads (organization_id, reference, status, carrier_name, driver_name, driver_phone, pickup_address, pickup_lat, pickup_lon, delivery_address, delivery_lat, delivery_lon, driver_token_hash, pickup_appointment_at, created_at, updated_at, ended_at, last_lat, last_lon, last_position_at)
    select ${o}, 'LD-' || g, (case when g % 20 = 0 then 'in_transit' when g % 20 = 1 then 'invited' when g % 13 = 0 then 'cancelled' else 'delivered' end)::load_status,
      'Carrier ' || (g % 40), 'Driver ' || (g % ${DRIVERS}), '+14165550' || lpad((g % 999)::text, 3, '0'),
      'Pickup ' || g || ', Toronto, ON', 43.6, -79.4, 'Delivery ' || g || ', Chicago, IL', 41.9, -87.6, md5(g::text),
      now() - (g % 365) * interval '1 day', now() - (g % 365) * interval '1 day', now() - (g % 365) * interval '1 day',
      case when g % 20 in (0, 1) then null else now() - (g % 365) * interval '1 day' + interval '2 day' end, 43 + random(), -80 - random() * 5, now() - (g % 60) * interval '1 minute'
    from generate_series(1, ${LOADS}) g`);
  await db.execute(sql`insert into alert_events (organization_id, rule_name, type, device_id, occurred_at, acknowledged_at)
    select ${o}, 'Speeding', 'speeding', (select id from gps_devices where organization_id = ${o} and external_device_id = 'perf-' || (1 + g % ${VEHICLES})), now() - g * interval '3 minute', case when g > 200 then now() end from generate_series(1, ${ALERTS}) g`);
  await db.execute(sql`analyze`);

  const res = await getAuth().handler(new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "198.18.9.1" }, body: JSON.stringify({ email: "boss@perf.test", password: PASSWORD }) }));
  expect(res.status).toBe(200);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}, 600_000);

afterAll(async () => {
  await closeDb();
});

const get = (path: string) => new Request(`${BASE}${path}`, { headers: { cookie, origin: BASE } });

const slow: string[] = [];
async function time(name: string, call: () => Promise<Response>, limitMs: number) {
  const ms: number[] = [];
  let bytes = 0;
  for (let i = 0; i < 7; i++) {
    const t = performance.now();
    const res = await call();
    const body = await res.text();
    ms.push(performance.now() - t);
    expect(res.status, `${name}: ${body.slice(0, 200)}`).toBe(200);
    bytes = body.length;
  }
  ms.sort((a, b) => a - b);
  const median = ms[3]!;
  console.log(`${name.padEnd(28)} median ${median.toFixed(0).padStart(5)} ms  max ${ms[6]!.toFixed(0).padStart(5)} ms  ${(bytes / 1024).toFixed(0).padStart(6)} KB`);
  if (median >= limitMs) slow.push(`${name} ${median.toFixed(0)} ms (limit ${limitMs})`);
}

describe.skipIf(!run)(`heavy company: ${VEHICLES} vehicles, ${DRIVERS} drivers, ${LOADS} loads, ${ALERTS} alerts`, () => {
  it("answers the phone app's calls quickly", async () => {
    await time("plan", () => planGET(get("/api/plan")), 300);
    await time("locations/current", () => locationsGET(get("/api/locations/current")), 800);
    await time("vehicles", () => vehiclesGET(get("/api/vehicles")), 800);
    await time("drivers (active, 100)", () => driversGET(get("/api/drivers?pageSize=100&state=active")), 800);
    await time("loads (active)", () => loadsGET(get("/api/loads?filter=active")), 800);
    await time("loads (all)", () => loadsGET(get("/api/loads?filter=all")), 1500);
    await time("alerts (50)", () => alertsGET(get("/api/alerts?limit=50&unacknowledged=0")), 500);
    await time("alerts (unread 50)", () => alertsGET(get("/api/alerts?limit=50&unacknowledged=1")), 500);
    // 50 phones refreshing at the same moment (map + loads + alerts each).
    const t = performance.now();
    const all = await Promise.all(
      Array.from({ length: 50 }, () => [locationsGET(get("/api/locations/current")), loadsGET(get("/api/loads?filter=all")), alertsGET(get("/api/alerts?limit=50&unacknowledged=0"))]).flat()
    );
    const burst = performance.now() - t;
    console.log(`50 phones at once (150 calls)   ${burst.toFixed(0)} ms`);
    expect(all.every((r) => r.status === 200)).toBe(true);
    if (burst > 15_000) slow.push(`burst ${burst.toFixed(0)} ms`);
    expect(slow).toEqual([]);
  }, 300_000);
});
