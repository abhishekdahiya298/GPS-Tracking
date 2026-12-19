import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { listPlans } from "@/lib/plans";
import { POST as invitePOST } from "@/app/api/drivers/[id]/app-invite/route";
import { POST as redeemPOST } from "@/app/api/driver-app/invite/route";
import { GET as loadsGET } from "@/app/api/driver-app/loads/route";

/**
 * Driver app Today and Loads (D4, D9): each load carries what the progress bar, the status pill
 * and the Done list need (last position and speed, ETA, route distance, paperwork count), only
 * for the driver's own loads, and delivered loads stay on the list for 7 days.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const meta = { ipAddress: null, userAgent: null };
let cookie = "";
let orgId = "";
let otherOrgId = "";
let driverId = "";
let vehicleId = "";
let otherVehicleId = "";
let token = "";

const web = (method: string, path: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const app = (method: string, path: string, body?: unknown, bearer = token) =>
  new Request(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", "x-forwarded-for": "198.51.100.17" }, body: body === undefined ? undefined : JSON.stringify(body) });

type Load = {
  reference: string;
  status: string;
  stopIndex: number;
  routeDistanceM: number | null;
  lastPosition: { latitude: number; longitude: number; speedKph: number | null; at: string } | null;
  eta: { target: string; at: string; distanceM: number; late: boolean } | null;
  stale: boolean;
  docs?: { done: number; total: number };
  units: string;
  vehicleId: string | null;
};
const myLoads = async () => {
  const res = await loadsGET(app("GET", "/api/driver-app/loads"));
  expect(res.status).toBe(200);
  return ((await res.json()) as { loads: Load[] }).loads;
};

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((p) => [p.name, p.id]));
  const [root] = await db.insert(schema.users).values({ email: "root@today.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  orgId = (await createCustomer(root!.id, { name: "Dhillon Transport", slug: "dhillon-today", timeZone: "America/Toronto", unitSystem: "metric", planId: plans["Free Basic"], admin: { email: "first@today.test", name: "First" } }, meta)).organizationId;
  otherOrgId = (await createCustomer(root!.id, { name: "Other Freight", slug: "other-today", timeZone: "America/Toronto", unitSystem: "metric", planId: plans["Free Basic"], admin: { email: "first@other-today.test", name: "Other" } }, meta)).organizationId;
  await createUserWithMembership({ email: "owner@today.test", name: "Owner", password: PASSWORD, organizationSlug: "dhillon-today", role: "ORG_ADMIN" });
  const res = await getAuth().handler(new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "198.18.9.17" }, body: JSON.stringify({ email: "owner@today.test", password: PASSWORD }) }));
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const [v] = await db.insert(schema.vehicles).values({ organizationId: orgId, name: "Truck 101", type: "truck" }).returning();
  vehicleId = v!.id;
  const [ov] = await db.insert(schema.vehicles).values({ organizationId: otherOrgId, name: "Other truck", type: "truck" }).returning();
  otherVehicleId = ov!.id;
  const [d] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Harjit Singh", phone: "+14165550177", vehicleId }).returning();
  driverId = d!.id;
  const inv = await invitePOST(web("POST", `/api/drivers/${driverId}/app-invite`, {}), { params: Promise.resolve({ id: driverId }) });
  const t = new URL(((await inv.json()) as { invite: { url: string } }).invite.url).searchParams.get("t")!;
  const signIn = await redeemPOST(app("POST", "/api/driver-app/invite", { token: t, device: { platform: "ios", appVersion: "3.0.0" } }, ""));
  token = ((await signIn.json()) as { token: string }).token;
});
afterAll(async () => {
  await closeDb();
});

describe("driver app loads for Today and Loads", () => {
  it("sends position, speed, ETA and paperwork count with each of the driver's own loads", async () => {
    const at = new Date(Date.now() - 2 * 60_000);
    const appt = new Date(Date.now() + 6 * 3_600_000);
    const stops = [
      { kind: "delivery", name: "Metro DC Kingston", address: "1046 Gardiners Rd, Kingston, ON K7P 1R7", latitude: 44.26, longitude: -76.57, radiusM: 500, appointmentAt: appt.toISOString() },
      { kind: "pickup", name: "Brockville yard", address: "Brockville, ON", latitude: 44.59, longitude: -75.68, radiusM: 500, appointmentAt: null }
    ];
    await getDb().execute(sql`insert into loads (organization_id, reference, status, tracking_mode, vehicle_id, pickup_address, pickup_lat, pickup_lon, delivery_address, delivery_lat, delivery_lon, driver_token_hash, intermediate_stops, stop_index, last_lat, last_lon, last_speed_kph, last_position_at, route_distance_m)
      values (${orgId}, 'L-2062', 'in_transit', 'vehicle', ${vehicleId}, 'Toronto, ON', 43.65, -79.38, 'Montréal, QC', 45.5, -73.57, 't1', ${JSON.stringify(stops)}::jsonb, 1, 44.0, -77.6, 74, ${at.toISOString()}::timestamptz, 541000),
             (${otherOrgId}, 'X-1', 'in_transit', 'vehicle', ${otherVehicleId}, 'A', 43, -79, 'B', 44, -78, 't2', '[]'::jsonb, 1, 43.5, -78.5, 90, ${at.toISOString()}::timestamptz, null)`);
    const loads = await myLoads();
    // Another company's truck is never on this driver's list.
    expect(loads.map((l) => l.reference)).toEqual(["L-2062"]);
    const l = loads[0]!;
    expect(l.units).toBe("metric");
    // The truck it's on, so Today can prefer the load on the driver's own truck.
    expect(l.vehicleId).toBe(vehicleId);
    expect(l.stopIndex).toBe(1);
    expect(l.routeDistanceM).toBe(541000); // The road route runs through every stop (2026-12-18), so multi-stop loads keep it too.
    expect(l.lastPosition).toMatchObject({ latitude: 44, longitude: -77.6, speedKph: 74, at: at.toISOString() });
    expect(l.eta).toMatchObject({ target: "delivery", late: false });
    expect(l.eta!.distanceM).toBeGreaterThan(0);
    expect(l.stale).toBe(false);
    expect(l.docs).toEqual({ done: expect.any(Number), total: expect.any(Number) });
    expect(l.docs!.done).toBeLessThanOrEqual(l.docs!.total);
  });

  it("no ETA or position while the driver paused sharing; an old position is stale with no ETA", async () => {
    await getDb().execute(sql`update loads set sharing_stopped_at = now() where reference = 'L-2062'`);
    let l = (await myLoads()).find((x) => x.reference === "L-2062")!;
    expect(l.lastPosition).toBeNull();
    expect(l.eta).toBeNull();
    await getDb().execute(sql`update loads set sharing_stopped_at = null, last_position_at = now() - interval '13 hours' where reference = 'L-2062'`);
    l = (await myLoads()).find((x) => x.reference === "L-2062")!;
    expect(l.eta).toBeNull();
    expect(l.stale).toBe(true);
    expect(l.lastPosition).not.toBeNull();
  });

  it("two-stop loads send their road distance; delivered loads stay for 7 days", async () => {
    await getDb().execute(sql`insert into loads (organization_id, reference, status, tracking_mode, vehicle_id, pickup_address, pickup_lat, pickup_lon, delivery_address, delivery_lat, delivery_lon, driver_token_hash, route_distance_m, ended_at, stop_index)
      values (${orgId}, 'L-2058', 'delivered', 'vehicle', ${vehicleId}, 'Toronto', 43.65, -79.38, 'Ottawa', 45.42, -75.69, 't3', 451000, now() - interval '3 days', 1),
             (${orgId}, 'L-2001', 'delivered', 'vehicle', ${vehicleId}, 'Toronto', 43.65, -79.38, 'Ottawa', 45.42, -75.69, 't4', 451000, now() - interval '10 days', 1)`);
    const loads = await myLoads();
    expect(loads.map((l) => l.reference)).toEqual(["L-2062", "L-2058"]);
    expect(loads[1]).toMatchObject({ status: "delivered", routeDistanceM: 451000, eta: null, stale: false });
  });

  it("Done: every delivered load, newest first, a page at a time (2026-12-20)", async () => {
    // Older delivered loads beyond the 7 days: L-2001 (10 days) and two more, plus one of another company's truck.
    await getDb().execute(sql`insert into loads (organization_id, reference, status, tracking_mode, vehicle_id, pickup_address, pickup_lat, pickup_lon, delivery_address, delivery_lat, delivery_lon, driver_token_hash, ended_at, stop_index)
      values (${orgId}, 'L-1990', 'delivered', 'vehicle', ${vehicleId}, 'Toronto', 43.65, -79.38, 'Ottawa', 45.42, -75.69, 't5', now() - interval '40 days', 1),
             (${orgId}, 'L-1980', 'delivered', 'vehicle', ${vehicleId}, 'Toronto', 43.65, -79.38, 'Ottawa', 45.42, -75.69, 't6', now() - interval '90 days', 1),
             (${otherOrgId}, 'X-DONE-9', 'delivered', 'vehicle', ${otherVehicleId}, 'Toronto', 43.65, -79.38, 'Ottawa', 45.42, -75.69, 't7', now() - interval '5 days', 1)`);
    const page = async (offset: number) => (await (await loadsGET(app("GET", `/api/driver-app/loads?done=1&limit=2&offset=${offset}`))).json()) as { loads: Load[]; more: boolean };
    const p1 = await page(0);
    expect(p1.loads.map((l) => l.reference)).toEqual(["L-2058", "L-2001"]);
    expect(p1.more).toBe(true);
    const p2 = await page(2);
    expect(p2.loads.map((l) => l.reference)).toEqual(["L-1990", "L-1980"]);
    expect(p2.more).toBe(false);
    expect([...p1.loads, ...p2.loads].every((l) => l.status === "delivered")).toBe(true);
    // The normal list still keeps only the last 7 days.
    expect((await myLoads()).map((l) => l.reference)).toEqual(["L-2062", "L-2058"]);
    expect((await loadsGET(app("GET", "/api/driver-app/loads?done=1", undefined, ""))).status).toBe(401);
  });

  it("needs the driver's sign-in", async () => {
    expect((await loadsGET(app("GET", "/api/driver-app/loads", undefined, ""))).status).toBe(401);
  });
});
