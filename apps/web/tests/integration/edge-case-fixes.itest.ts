import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { listPlans } from "@/lib/plans";
import { buildTripReport } from "@/lib/reports";
import { applyLoadPositions } from "@/lib/load-tracking";
import { STALE_LOAD_MESSAGE } from "@/lib/loads";
import { NUL_MESSAGE } from "@/lib/text-input";
import { GET as listGET, POST as createPOST } from "@/app/api/loads/route";
import { GET as loadGET, PATCH as loadPATCH } from "@/app/api/loads/[id]/route";
import { POST as statusPOST } from "@/app/api/loads/[id]/status/route";
import { POST as driverLinkPOST } from "@/app/api/loads/[id]/driver-link/route";
import { GET as packetGET } from "@/app/api/loads/[id]/packet/route";
import { POST as appSignoutPOST } from "@/app/api/drivers/[id]/app-signout/route";
import { POST as driversPOST } from "@/app/api/drivers/route";
import { POST as vehiclesPOST } from "@/app/api/vehicles/route";
import { POST as ackPOST } from "@/app/api/alerts/acknowledge/route";
import { driverPhone } from "./driver-app-client";

/**
 * Fixes for the edge-case bugs (tests/edge-cases/bugs-edge.md, 2026-12-11): tenancy of "Sign out of
 * the app" (E-12), on time judged at the arrival with the positions' own times (E-04), old positions
 * (E-07), Accept/Decline race (E-08), decline of a re-dispatched load under way (E-09), stale edits
 * (E-10), plan limits under double submits (E-11), plan history on the trips report (E-13), NUL
 * characters (E-02) and bad ids (E-01, E-03).
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const meta = { ipAddress: null, userAgent: null };
const cookies: Record<string, string> = {};
let ipN = 1;
let orgA = "";
let orgFree = "";

// Toronto → Montreal.
const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: "Montreal DC", address: "1 Rue Notre-Dame, Montreal, QC", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };
const H = 3_600_000;

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.9.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
let n = 0;
async function phoneLoad(who: string, phone: string, over: Record<string, unknown> = {}) {
  const res = await createPOST(req("POST", "/api/loads", who, { reference: `E-${++n}`, driverName: "Sam Driver", driverPhone: phone, pickup: PICKUP, delivery: DELIVERY, sendInvite: false, ...over }));
  const json = (await res.json()) as { id: string; driverLink: string | null };
  expect(res.status, JSON.stringify(json)).toBe(201);
  return json;
}
const getLoad = async (id: string) => (await (await loadGET(req("GET", `/api/loads/${id}`, "a"), p(id))).json()) as Record<string, unknown> & { status: string; version: number; delivered: unknown; endedAt: string | null; deliveryArrivedAt: string | null; driverPhone: string | null; events: { type: string; at: string }[] };
const cancel = (id: string) => statusPOST(req("POST", `/api/loads/${id}/status`, "a", { action: "cancel" }), p(id));

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((x) => [x.name, x.id]));
  const [a] = await db.insert(schema.organizations).values({ name: "Edge Freight", slug: "edge-a" }).returning();
  await db.insert(schema.organizations).values({ name: "Other Carrier", slug: "edge-b" });
  orgA = a!.id;
  await createUserWithMembership({ email: "admin@edge-a.test", name: "Ada", password: PASSWORD, organizationSlug: "edge-a", role: "ORG_ADMIN" });
  await createUserWithMembership({ email: "dispatch@edge-a.test", name: "Dee", password: PASSWORD, organizationSlug: "edge-a", role: "DISPATCHER" });
  await createUserWithMembership({ email: "admin@edge-b.test", name: "Bob", password: PASSWORD, organizationSlug: "edge-b", role: "ORG_ADMIN" });
  const [root] = await db.insert(schema.users).values({ email: "root@edge.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  orgFree = (await createCustomer(root!.id, { name: "Free Haul", slug: "edge-free", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["Free Basic"], admin: { email: "first@edge-free.test", name: "First" } }, meta)).organizationId;
  await createUserWithMembership({ email: "owner@edge-free.test", name: "Free Owner", password: PASSWORD, organizationSlug: "edge-free", role: "ORG_ADMIN" });
  for (const [k, e] of [["a", "admin@edge-a.test"], ["d", "dispatch@edge-a.test"], ["b", "admin@edge-b.test"], ["free", "owner@edge-free.test"]] as const) cookies[k] = await signIn(e);
});
afterAll(async () => {
  await closeDb();
});

describe("E-12: Sign out of the app is scoped to the company", () => {
  it("another company's driver is a 404 and nothing is written; the own company's works", async () => {
    const db = getDb();
    const [d] = await db.insert(schema.drivers).values({ organizationId: orgA, name: "Ben Park", phone: "+14165550401" }).returning();
    await db.insert(schema.driverAppStatus).values({ driverId: d!.id, organizationId: orgA, signedIn: true });
    const foreign = await appSignoutPOST(req("POST", `/api/drivers/${d!.id}/app-signout`, "b"), p(d!.id));
    expect(foreign.status).toBe(404);
    const [st] = await db.select({ signedIn: schema.driverAppStatus.signedIn }).from(schema.driverAppStatus).where(eq(schema.driverAppStatus.driverId, d!.id));
    expect(st!.signedIn).toBe(true);
    expect((await appSignoutPOST(req("POST", `/api/drivers/${d!.id}/app-signout`, "a"), p(d!.id))).status).toBe(200);
    const [after] = await db.select({ signedIn: schema.driverAppStatus.signedIn }).from(schema.driverAppStatus).where(eq(schema.driverAppStatus.driverId, d!.id));
    expect(after!.signedIn).toBe(false);
  });
});

describe("E-08: Accept and Decline at the same time", () => {
  it("one answer wins, the other is a 409; a declined load is never accepted or billed", async () => {
    const phone = driverPhone();
    for (let i = 0; i < 4; i++) {
      const l = await phoneLoad("a", "(416) 555-0402");
      if (!phone.signedIn) await phone.signIn(l.driverLink!);
      const order = i % 2 ? (["decline", "accept"] as const) : (["accept", "decline"] as const);
      const rs = await Promise.all(order.map((a) => phone.answer(l.id, a)));
      expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
      const [row] = await getDb().select({ status: schema.loads.status, acceptedAt: schema.loads.acceptedAt }).from(schema.loads).where(eq(schema.loads.id, l.id));
      const billed = await getDb().select().from(schema.billableLoads).where(eq(schema.billableLoads.loadId, l.id));
      if (row!.status === "declined") expect({ accepted: row!.acceptedAt !== null, billed: billed.length }).toEqual({ accepted: false, billed: 0 });
      else expect({ status: row!.status, accepted: row!.acceptedAt !== null, billed: billed.length }).toEqual({ status: "tracking", accepted: true, billed: 1 });
      const events = (await getLoad(l.id)).events.map((e) => e.type).filter((t) => t === "accepted" || t === "declined");
      expect(events).toHaveLength(1);
      if (row!.status !== "declined") await cancel(l.id);
    }
  });

  it("Accept twice is still harmless; Decline after Accept is a 409", async () => {
    const phone = driverPhone();
    const l = await phoneLoad("a", "(416) 555-0403");
    await phone.signIn(l.driverLink!);
    expect((await Promise.all([phone.answer(l.id, "accept"), phone.answer(l.id, "accept")])).map((r) => r.status)).toEqual([200, 200]);
    expect((await phone.answer(l.id, "decline")).status).toBeGreaterThanOrEqual(400);
    await cancel(l.id);
  });
});

describe("E-09: a re-dispatched load under way that the new driver declines", () => {
  it("goes back to the company without a driver (Needs a driver), still in transit, and can be given to someone else", async () => {
    const ben = driverPhone();
    const l = await phoneLoad("a", "(416) 555-0404");
    await ben.signIn(l.driverLink!);
    expect((await ben.answer(l.id, "accept")).status).toBe(200);
    const t = Date.now();
    await ben.positions(l.id, [{ latitude: PICKUP.latitude, longitude: PICKUP.longitude, at: new Date(t - 60_000).toISOString() }]);
    const { status } = await ben.positions(l.id, [{ latitude: 43.8, longitude: -79.0, at: new Date(t - 30_000).toISOString() }]);
    expect(status).toBe("in_transit");
    // Ben's truck broke down: Aisha gets it, and says no.
    expect((await loadPATCH(req("PATCH", `/api/loads/${l.id}`, "a", { driverPhone: "(416) 555-0405", driverName: "Aisha Khan" }), p(l.id))).status).toBe(200);
    const { driverLink } = (await (await driverLinkPOST(req("POST", `/api/loads/${l.id}/driver-link`, "a", {}), p(l.id))).json()) as { driverLink: string };
    const aisha = driverPhone();
    await aisha.signIn(driverLink);
    const v = (await getLoad(l.id)).version;
    expect((await aisha.answer(l.id, "decline")).status).toBe(200);
    const after = await getLoad(l.id);
    expect({ status: after.status, driverPhone: after.driverPhone, driverName: after.driverName }).toEqual({ status: "in_transit", driverPhone: null, driverName: null });
    expect(after.version).toBe(v + 1);
    expect(after.events.map((e) => e.type)).toContain("declined");
    // A second tap is harmless; Ben's old phone has nothing to answer any more.
    expect((await aisha.answer(l.id, "decline")).status).toBe(404);
    // The broker gives it to Carlos.
    expect((await loadPATCH(req("PATCH", `/api/loads/${l.id}`, "a", { driverPhone: "(416) 555-0406", driverName: "Carlos Mendez" }), p(l.id))).status).toBe(200);
    expect((await getLoad(l.id)).status).toBe("in_transit");
    await cancel(l.id);
  });

  it("a new request declined before pickup still ends the load", async () => {
    const phone = driverPhone();
    const l = await phoneLoad("a", "(416) 555-0407");
    await phone.signIn(l.driverLink!);
    expect((await phone.answer(l.id, "decline")).status).toBe(200);
    expect((await getLoad(l.id)).status).toBe("declined");
  });
});

describe("E-10: two dispatchers edit one load", () => {
  it("a save from a form opened on an older version is a 409; the current version and no version (older apps) save", async () => {
    const l = await phoneLoad("a", "(416) 555-0408");
    const before = await getLoad(l.id);
    const moved = { ...DELIVERY, appointmentAt: new Date(Date.now() + 30 * H).toISOString() };
    const a = await loadPATCH(req("PATCH", `/api/loads/${l.id}`, "a", { delivery: moved, version: before.version }), p(l.id));
    expect(a.status).toBe(200);
    const b = await loadPATCH(req("PATCH", `/api/loads/${l.id}`, "d", { notes: "Gate code 1234", delivery: DELIVERY, version: before.version }), p(l.id));
    expect(b.status).toBe(409);
    expect(((await b.json()) as { error: { message: string } }).error.message).toBe(STALE_LOAD_MESSAGE);
    const after = await getLoad(l.id);
    expect((after.delivery as { appointmentAt: string }).appointmentAt).toBe(moved.appointmentAt);
    expect(after.version).toBe(before.version + 1);
    expect((await loadPATCH(req("PATCH", `/api/loads/${l.id}`, "d", { notes: "Gate code 1234", version: after.version }), p(l.id))).status).toBe(200);
    expect((await loadPATCH(req("PATCH", `/api/loads/${l.id}`, "d", { notes: "Gate code 5678" }), p(l.id))).status).toBe(200);
    expect((await getLoad(l.id)).version).toBe(before.version + 3);
    // A version alone is nothing to update.
    expect((await loadPATCH(req("PATCH", `/api/loads/${l.id}`, "d", { version: 99 }), p(l.id))).status).toBe(400);
    await cancel(l.id);
  });
});

describe("E-04 / E-07: on time at the arrival, times from the positions", () => {
  it("arrived 30 min early and unloaded for hours: On time; endedAt and the arrival are the positions' times", async () => {
    const phone = driverPhone();
    const now = Date.now();
    const appt = now - 3 * H;
    const l = await phoneLoad("a", "(416) 555-0409", { delivery: { ...DELIVERY, appointmentAt: new Date(appt).toISOString() } });
    await phone.signIn(l.driverLink!);
    expect((await phone.answer(l.id, "accept")).status).toBe(200);
    // Time travel: made and accepted before the trip.
    await getDb().update(schema.loads).set({ createdAt: new Date(now - 10 * H), acceptedAt: new Date(now - 10 * H) }).where(eq(schema.loads.id, l.id));
    const at = (ms: number) => new Date(ms).toISOString();
    await phone.positions(l.id, [
      { latitude: PICKUP.latitude, longitude: PICKUP.longitude, at: at(now - 9 * H) },
      { latitude: 44.5, longitude: -76.5, at: at(now - 6 * H) },
      { latitude: DELIVERY.latitude, longitude: DELIVERY.longitude, at: at(appt - 30 * 60_000) },
      { latitude: DELIVERY.latitude, longitude: DELIVERY.longitude, at: at(appt + 2 * H) }
    ]);
    const leftAt = now - 10 * 60_000; // leaves almost three hours after the appointment
    const { status } = await phone.positions(l.id, [{ latitude: 45.6, longitude: -73.3, at: at(leftAt) }]);
    expect(status).toBe("delivered");
    const load = await getLoad(l.id);
    expect(load.deliveryArrivedAt).toBe(at(appt - 30 * 60_000));
    expect(load.endedAt).toBe(at(leftAt));
    expect(load.events.find((e) => e.type === "delivered")!.at).toBe(load.endedAt);
    expect(load.delivered).toEqual({ late: false, lateByMinutes: -30 });
    // The list says the same.
    const list = (await (await listGET(req("GET", "/api/loads?filter=all", "a"))).json()) as { loads: { id: string; delivered: unknown }[] };
    expect(list.loads.find((x) => x.id === l.id)!.delivered).toEqual({ late: false, lateByMinutes: -30 });
  });

  it("positions recorded before the load was created don't move it", async () => {
    const l = await phoneLoad("a", "(416) 555-0410");
    const db = getDb();
    const [row] = await db.select().from(schema.loads).where(eq(schema.loads.id, l.id));
    await db.update(schema.loads).set({ status: "tracking", acceptedAt: row!.createdAt }).where(eq(schema.loads.id, l.id));
    const old = new Date(row!.createdAt.getTime() - 2 * 86_400_000);
    const applied = await db.transaction(async (tx) => {
      const [r] = await tx.select().from(schema.loads).where(eq(schema.loads.id, l.id)).for("update");
      return applyLoadPositions(tx, r!, [{ latitude: PICKUP.latitude, longitude: PICKUP.longitude, accuracyM: 10, speedKph: 0, at: old }]);
    });
    expect(applied).toEqual({ status: "tracking", events: [] });
    const [after] = await db.select({ status: schema.loads.status, lastPositionAt: schema.loads.lastPositionAt, version: schema.loads.version }).from(schema.loads).where(eq(schema.loads.id, l.id));
    expect(after).toEqual({ status: "tracking", lastPositionAt: null, version: row!.version });
    // A position from after it was made counts (and still doesn't change the edit version).
    const fresh = await db.transaction(async (tx) => {
      const [r] = await tx.select().from(schema.loads).where(eq(schema.loads.id, l.id)).for("update");
      return applyLoadPositions(tx, r!, [{ latitude: PICKUP.latitude, longitude: PICKUP.longitude, accuracyM: 10, speedKph: 0, at: new Date() }]);
    });
    expect(fresh.status).toBe("at_pickup");
    expect((await getLoad(l.id)).version).toBe(row!.version);
    await cancel(l.id);
  });
});

describe("E-11: plan limits hold under quick double submits (Free Basic: 2 vehicles, 5 loads a month)", () => {
  it("vehicles", async () => {
    const rs = await Promise.all([...Array(6)].map((_, i) => vehiclesPOST(req("POST", "/api/vehicles", "free", { name: `Race ${i}` }))));
    const [{ c }] = (await getDb().execute(sql`select count(*)::int as c from vehicles where organization_id = ${orgFree}::uuid`)) as unknown as [{ c: number }];
    expect(c).toBe(2);
    expect(rs.filter((r) => r.status === 201)).toHaveLength(2);
    expect(rs.filter((r) => r.status === 403)).toHaveLength(4);
  });

  it("loads", async () => {
    const rs = await Promise.all([...Array(9)].map((_, i) => createPOST(req("POST", "/api/loads", "free", { reference: `RACE-${i}`, driverPhone: "(416) 555-0499", pickup: PICKUP, delivery: DELIVERY, sendInvite: false }))));
    const [{ c }] = (await getDb().execute(sql`select count(*)::int as c from loads where organization_id = ${orgFree}::uuid`)) as unknown as [{ c: number }];
    expect(c).toBe(5);
    expect(rs.filter((r) => r.status === 201)).toHaveLength(5);
    const refused = rs.find((r) => r.status === 403)!;
    expect(((await refused.json()) as { error: { message: string } }).error.message).not.toMatch(/6 of 5/);
  });
});

describe("E-13: the trips report honours the plan's history", () => {
  it("nothing older than the plan's history days (Free Basic: 1 day) is read", async () => {
    const db = getDb();
    const [prov] = await db.insert(schema.gpsProviders).values({ organizationId: orgFree, name: "T", apiBaseUrl: "http://t" }).returning();
    const [dev] = await db.insert(schema.gpsDevices).values({ organizationId: orgFree, providerId: prov!.id, externalDeviceId: "350000000000411", imei: "350000000000411" }).returning();
    await db.execute(sql`insert into location_history (device_id, organization_id, latitude, longitude, speed_kph, recorded_at, ignition)
      select ${dev!.id}::uuid, ${orgFree}::uuid, 43.6 + i * 0.01, -79.4, 60, now() - interval '3 days' + i * interval '1 minute', true from generate_series(0, 30) i`);
    const from = new Date(Date.now() - 4 * 86_400_000);
    const to = new Date(Date.now() - 2 * 86_400_000);
    const r = await buildTripReport(orgFree, dev!.id, from, to, "America/Toronto");
    expect(r.trips).toEqual([]);
    expect(r.limitedFrom).toBeTruthy();
    // With no limit (no plan) the same data makes a trip.
    await db.update(schema.gpsDevices).set({ organizationId: orgA }).where(eq(schema.gpsDevices.id, dev!.id));
    await db.execute(sql`update location_history set organization_id = ${orgA}::uuid where device_id = ${dev!.id}::uuid`);
    expect((await buildTripReport(orgA, dev!.id, from, to, "America/Toronto")).trips.length).toBe(1);
  });
});

describe("E-02 / E-01 / E-03: odd input is a 4xx, never a 500", () => {
  it("a NUL character in a request body is a plain 400; in a search it is dropped", async () => {
    const r = await createPOST(req("POST", "/api/loads", "a", { reference: "NUL-1", customerName: "Acme\u0000Freight", driverPhone: "(416) 555-0411", pickup: PICKUP, delivery: DELIVERY, sendInvite: false }));
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: { message: string } }).error.message).toBe(NUL_MESSAGE);
    expect((await driversPOST(req("POST", "/api/drivers", "a", { name: "Sam\u0000" }))).status).toBe(400);
    expect((await vehiclesPOST(req("POST", "/api/vehicles", "a", { name: "Truck\u0000 7" }))).status).toBe(400);
    expect((await listGET(req("GET", `/api/loads?filter=all&q=${encodeURIComponent("Acme\u0000")}`, "a"))).status).toBe(200);
    const [{ c }] = (await getDb().execute(sql`select count(*)::int as c from loads where reference = 'NUL-1'`)) as unknown as [{ c: number }];
    expect(c).toBe(0);
  });

  it("the packet of a non-UUID id is a 404; another company's load too", async () => {
    expect((await packetGET(req("GET", "/api/loads/not-a-uuid/packet", "a"), p("not-a-uuid"))).status).toBe(404);
    const [mine] = await getDb().select({ id: schema.loads.id }).from(schema.loads).where(and(eq(schema.loads.organizationId, orgA))).limit(1);
    expect((await packetGET(req("GET", `/api/loads/${mine!.id}/packet`, "b"), p(mine!.id))).status).toBe(404);
  });

  it("acknowledging an alert id past what a number can hold is a 400", async () => {
    const r = await ackPOST(req("POST", "/api/alerts/acknowledge", "a", '{"ids":[1e20]}'));
    expect(r.status).toBe(400);
    expect((await ackPOST(req("POST", "/api/alerts/acknowledge", "a", '{"ids":[9223372036854775807]}'))).status).toBe(400);
  });
});
