import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { feedingLoadIds } from "@/lib/driver-loads";
import { runLoadChecks } from "@/lib/load-tracking";
import { getLoad, listLoads } from "@/lib/loads";
import { listPlans } from "@/lib/plans";
import { POST as invitePOST } from "@/app/api/drivers/[id]/app-invite/route";
import { POST as redeemPOST } from "@/app/api/driver-app/invite/route";
import { GET as loadsGET } from "@/app/api/driver-app/loads/route";

/**
 * bugs-matrix W-7: opening the driver app started every phone load sent to the driver (tomorrow's,
 * next March's) while the driver was on another one. The owner then saw "Heading to pickup" and
 * "32 h late to pickup" worked out from where the driver was on the other load, and the driver app
 * said "Starts later". Now only the driver's current load tracks (core phoneLoadTurn); the others
 * say "Starts later" on both sides, with no position, ETA, late or alerts from the other load.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const PHONE = "+13105550183";
const H = 3_600_000;
const meta = { ipAddress: null, userAgent: null };
let cookie = "";
let orgId = "";
let token = "";
const ids: Record<"now" | "tomorrow" | "march", string> = { now: "", tomorrow: "", march: "" };

const web = (method: string, path: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const app = (method: string, path: string, body?: unknown, bearer = token) =>
  new Request(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", "x-forwarded-for": "198.51.100.23" }, body: body === undefined ? undefined : JSON.stringify(body) });

type DriverLoad = { id: string; status: string; eta: { late: boolean } | null; lastPosition: unknown; late: boolean; startsLater?: boolean };
const driverApp = async () => {
  const res = await loadsGET(app("GET", "/api/driver-app/loads"));
  expect(res.status).toBe(200);
  return ((await res.json()) as { loads: DriverLoad[] }).loads;
};
const row = async (id: string) => (await getDb().select().from(schema.loads).where(eq(schema.loads.id, id)))[0]!;

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((p) => [p.name, p.id]));
  const [root] = await db.insert(schema.users).values({ email: "root@turn.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  orgId = (await createCustomer(root!.id, { name: "Matrix Pacific", slug: "matrix-turn", timeZone: "America/Los_Angeles", unitSystem: "imperial", planId: plans["RIO Complete"], admin: { email: "first@turn.test", name: "First" } }, meta)).organizationId;
  await createUserWithMembership({ email: "owner@turn.test", name: "Owner", password: PASSWORD, organizationSlug: "matrix-turn", role: "ORG_ADMIN" });
  const res = await getAuth().handler(new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "198.18.9.23" }, body: JSON.stringify({ email: "owner@turn.test", password: PASSWORD }) }));
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const [ben] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Ben Park", phone: PHONE }).returning();
  const inv = await invitePOST(web("POST", `/api/drivers/${ben!.id}/app-invite`, {}), { params: Promise.resolve({ id: ben!.id }) });
  const t = new URL(((await inv.json()) as { invite: { url: string } }).invite.url).searchParams.get("t")!;
  token = ((await (await redeemPOST(app("POST", "/api/driver-app/invite", { token: t, device: { platform: "android", appVersion: "3.0.1" } }, ""))).json()) as { token: string }).token;

  const now = Date.now();
  const load = (reference: string, over: Partial<typeof schema.loads.$inferInsert>) =>
    db
      .insert(schema.loads)
      .values({
        organizationId: orgId, reference, status: "invited", trackingMode: "phone", driverName: "Ben Park", driverPhone: PHONE,
        pickupAddress: "2500 Navy Way, San Pedro, CA", pickupLat: 33.7361, pickupLon: -118.2722, deliveryAddress: "7000 Snowdrift Rd, Allentown, PA", deliveryLat: 40.57, deliveryLon: -75.56,
        driverTokenHash: `hash-${reference}`, createdAt: new Date(now - 60 * H), ...over
      })
      .returning();
  // On the road in Ohio, Edison NJ delivery.
  ids.now = (await load("MTZ-1003", { status: "in_transit", stopIndex: 1, acceptedAt: new Date(now - 52 * H), pickupAppointmentAt: new Date(now - 50 * H), deliveryLat: 40.52, deliveryLon: -74.39, deliveryAppointmentAt: new Date(now + 10 * H), lastLat: 39.96, lastLon: -82.99, lastSpeedKph: 95, lastPositionAt: new Date(now - 2 * 60_000) }))[0]!.id;
  // Pickup in LA tomorrow; and one next March.
  ids.tomorrow = (await load("MTZ-1004", { pickupAppointmentAt: new Date(now + 20 * H), deliveryAppointmentAt: new Date(now + 72 * H) }))[0]!.id;
  ids.march = (await load("MTZ-1007", { pickupAppointmentAt: new Date("2027-03-11T16:30:00Z"), deliveryAppointmentAt: new Date("2027-03-14T14:30:00Z") }))[0]!.id;
});
afterAll(async () => {
  await closeDb();
});

describe("a driver's phone loads take turns (W-7)", () => {
  it("opening the driver app starts no future load while the driver is on another", async () => {
    const loads = await driverApp();
    expect((await row(ids.tomorrow)).status).toBe("invited");
    expect((await row(ids.tomorrow)).acceptedAt).toBeNull();
    expect((await row(ids.march)).status).toBe("invited");
    const later = loads.filter((l) => l.id !== ids.now);
    expect(later.map((l) => l.eta)).toEqual([null, null]);
    expect(later.map((l) => l.late)).toEqual([false, false]);
    expect(await feedingLoadIds(PHONE)).toEqual([ids.now]);
  });

  it("the owner sees Starts later: no ETA, no position, not late, not on the road", async () => {
    const list = await listLoads(orgId, { filter: "active" });
    const by = (id: string) => list.find((l) => l.id === id)!;
    expect(by(ids.now).eta).not.toBeNull();
    for (const id of [ids.tomorrow, ids.march]) {
      expect(by(id)).toMatchObject({ status: "invited", startsLater: true, eta: null, lastPosition: null, late: false, stale: false });
    }
    expect((await getLoad(orgId, ids.tomorrow)).startsLater).toBe(true);
  });

  it("a load already started by the old rule (legacy) waits too, with no late-to-pickup from the other load", async () => {
    // As production data looks after the bug: accepted, "Heading to pickup", the phone's position on the other load.
    await getDb().update(schema.loads).set({ status: "tracking", acceptedAt: new Date(Date.now() - 2 * H), lastLat: 39.96, lastLon: -82.99, lastSpeedKph: 95, lastPositionAt: new Date(Date.now() - 2 * 60_000) }).where(eq(schema.loads.id, ids.tomorrow));
    const o = (await listLoads(orgId, { filter: "active" })).find((l) => l.id === ids.tomorrow)!;
    expect(o).toMatchObject({ status: "tracking", startsLater: true, eta: null, lastPosition: null, late: false });
    const d = (await driverApp()).find((l) => l.id === ids.tomorrow)!;
    expect(d).toMatchObject({ eta: null, lastPosition: null, late: false, startsLater: true });
    expect(await feedingLoadIds(PHONE)).toEqual([ids.now]);
    // The load checks raise nothing for it (no "no signal", no "late to pickup").
    await getDb().update(schema.loads).set({ lastPositionAt: new Date(Date.now() - 5 * H) }).where(eq(schema.loads.id, ids.tomorrow));
    await runLoadChecks();
    const alerts = await getDb().select().from(schema.alertEvents).where(and(eq(schema.alertEvents.organizationId, orgId), sql`${schema.alertEvents.details}->>'loadId' = ${ids.tomorrow}`));
    expect(alerts).toEqual([]);
    expect((await row(ids.tomorrow)).staleAlertedAt).toBeNull();
  });

  it("once the current load is delivered, the next one (soonest pickup) starts; March still waits", async () => {
    await getDb().update(schema.loads).set({ status: "invited", acceptedAt: null, lastLat: null, lastLon: null, lastPositionAt: null }).where(eq(schema.loads.id, ids.tomorrow));
    await getDb().update(schema.loads).set({ status: "delivered", endedAt: new Date() }).where(eq(schema.loads.id, ids.now));
    await driverApp();
    const t = await row(ids.tomorrow);
    expect(t.status).toBe("tracking");
    expect(t.acceptedAt).not.toBeNull();
    expect((await row(ids.march)).status).toBe("invited");
    expect(await feedingLoadIds(PHONE)).toEqual([ids.tomorrow]);
    const list = await listLoads(orgId, { filter: "active" });
    expect(list.find((l) => l.id === ids.tomorrow)!.startsLater).toBeUndefined();
    expect(list.find((l) => l.id === ids.march)!.startsLater).toBe(true);
  });
});
