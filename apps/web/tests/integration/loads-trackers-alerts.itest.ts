import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { setEmailTransportForTests, type EmailMessage } from "@/lib/email";
import { runLoadChecks, updateTruckLoadsFromDriverPhone } from "@/lib/load-tracking";
import { setPushTransportForTests } from "@/lib/push";
import { POST as createPOST } from "@/app/api/loads/route";
import { openLoadsForDrivers } from "@/lib/loads";
import { GET as loadGET, PATCH as loadPATCH } from "@/app/api/loads/[id]/route";
import { POST as driverLinkPOST } from "@/app/api/loads/[id]/driver-link/route";
import { driverPhone } from "./driver-app-client";
import { POST as webhookPOST } from "@/app/api/webhooks/traccar/route";
import { POST as pushRegisterPOST } from "@/app/api/push/devices/route";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const IMEI = "350000000000111";
const IMEI_B = "350000000000222";
const cookies: Record<string, string> = {};
let ipN = 1;
let orgA: string, vehA: string, vehNoTracker: string, vehB: string;
let outbox: EmailMessage[] = [];
let pushed: { title: string; body: string }[] = [];

// Toronto → Montreal.
const PICKUP = { name: null, address: "100 Front Street West, Toronto, ON M5J 1E3, Canada", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: "Port DC", address: "1 Rue Notre-Dame, Montréal, QC H2Y 1B5, Canada", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };
const north = (s: { latitude: number; longitude: number }, m: number) => ({ latitude: s.latitude + m / 111_195, longitude: s.longitude });

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.8.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });

let fixTime = Date.now() - 60 * 60_000;
/** A real Traccar-shaped position through the webhook. */
async function drive(imei: string, pos: { latitude: number; longitude: number }, kph = 80) {
  fixTime += 60_000;
  const res = await webhookPOST(
    new Request(`${BASE}/api/webhooks/traccar`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.TRACCAR_WEBHOOK_SECRET}` },
      body: JSON.stringify({ position: { id: 1, deviceId: 1, fixTime: new Date(fixTime).toISOString(), valid: true, latitude: pos.latitude, longitude: pos.longitude, speed: kph / 1.852, course: 0, attributes: { ignition: true } }, device: { id: 1, uniqueId: imei } })
    })
  );
  expect(res.status).toBe(200);
}
const alertsOf = async (loadId: string) =>
  (await getDb().select().from(schema.alertEvents).where(eq(schema.alertEvents.organizationId, orgA)).orderBy(schema.alertEvents.id)).filter((e) => (e.details as { loadId?: string } | null)?.loadId === loadId);
async function create(body: Record<string, unknown>) {
  const res = await createPOST(req("POST", "/api/loads", "dispatch", body));
  return { status: res.status, json: (await res.json()) as { id: string; driverLink: string | null; error?: { message: string } } };
}

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  orgA = (await db.insert(schema.organizations).values({ name: "Fleet Broker A", slug: "fba" }).returning())[0]!.id;
  const orgB = (await db.insert(schema.organizations).values({ name: "Other", slug: "other" }).returning())[0]!.id;
  const pa = (await db.insert(schema.gpsProviders).values({ organizationId: orgA, name: "T", apiBaseUrl: "http://t" }).returning())[0]!;
  const pb = (await db.insert(schema.gpsProviders).values({ organizationId: orgB, name: "T", apiBaseUrl: "http://t" }).returning())[0]!;
  const devA = (await db.insert(schema.gpsDevices).values({ organizationId: orgA, providerId: pa.id, externalDeviceId: IMEI, imei: IMEI }).returning())[0]!.id;
  const devB = (await db.insert(schema.gpsDevices).values({ organizationId: orgB, providerId: pb.id, externalDeviceId: IMEI_B, imei: IMEI_B }).returning())[0]!.id;
  vehA = (await db.insert(schema.vehicles).values({ organizationId: orgA, name: "Truck 12" }).returning())[0]!.id;
  vehNoTracker = (await db.insert(schema.vehicles).values({ organizationId: orgA, name: "Spare" }).returning())[0]!.id;
  vehB = (await db.insert(schema.vehicles).values({ organizationId: orgB, name: "B truck" }).returning())[0]!.id;
  await db.insert(schema.deviceAssignments).values([
    { organizationId: orgA, deviceId: devA, vehicleId: vehA },
    { organizationId: orgB, deviceId: devB, vehicleId: vehB }
  ]);
  for (const [who, slug, role] of [["dispatch", "fba", "DISPATCHER"], ["admin", "fba", "ORG_ADMIN"]] as const) {
    await createUserWithMembership({ email: `${who}@fba.test`, name: who, password: PASSWORD, organizationSlug: slug, role });
    cookies[who] = await signIn(`${who}@fba.test`);
  }
  setEmailTransportForTests(async (m) => {
    outbox.push(m);
  });
  setPushTransportForTests(async (messages) => {
    pushed.push(...messages.map((m) => ({ title: m.title, body: m.body })));
    return messages.map(() => ({ ok: true }));
  });
  // The dispatcher's phone wants load alerts.
  const reg = await pushRegisterPOST(req("POST", "/api/push/devices", "dispatch", { token: "ExponentPushToken[abcdefghijklmnop]", platform: "android" }));
  expect(reg.status).toBeLessThan(300);
  // The truck is parked near the pickup before the load is created.
  await drive(IMEI, north(PICKUP, 8_000), 0);
});
beforeEach(() => {
  outbox = [];
  pushed = [];
});
afterAll(async () => {
  setEmailTransportForTests(null);
  setPushTransportForTests(null);
  await closeDb();
});

describe("loads tracked by the organization's own tracker", () => {
  let id: string;

  it("needs a vehicle of the same organization; a phone number is optional", async () => {
    const missing = await create({ reference: "V-1", trackingMode: "vehicle", pickup: PICKUP, delivery: DELIVERY });
    expect(missing.status).toBe(400);
    const foreign = await create({ reference: "V-1", trackingMode: "vehicle", vehicleId: vehB, pickup: PICKUP, delivery: DELIVERY });
    expect(foreign.status).toBe(400);
    const phoneMissing = await create({ reference: "P-1", pickup: PICKUP, delivery: DELIVERY });
    expect(phoneMissing.status).toBe(400);
  });

  it("tells the truck's driver about a new truck load (no accept needed)", async () => {
    const db = getDb();
    const [drv] = await db.insert(schema.drivers).values({ organizationId: orgA, name: "Raj Truck", phone: "+14165550177", vehicleId: vehA, appLink: "active" }).returning();
    await db.insert(schema.driverAppSessions).values({ driverId: drv!.id, organizationId: orgA, tokenHash: "t".repeat(64), pushToken: "ExponentPushToken[rajrajrajrajraj]" });
    const { status } = await create({ reference: "V-099", trackingMode: "vehicle", vehicleId: vehA, pickup: PICKUP, delivery: DELIVERY });
    expect(status).toBe(201);
    expect(pushed.find((m) => m.title.endsWith("new load V-099"))?.body).toBe("100 Front Street West → Port DC. Your truck's tracker follows it.");
    await db.delete(schema.drivers).where(eq(schema.drivers.id, drv!.id));
  });

  it("starts tracking at once from the tracker's current position, with no driver link", async () => {
    const { status, json } = await create({ reference: "V-100", trackingMode: "vehicle", vehicleId: vehA, driverName: "Raj", pickup: PICKUP, delivery: DELIVERY });
    expect(status).toBe(201);
    expect(json.driverLink).toBeNull();
    id = json.id;
    const d = (await (await loadGET(req("GET", `/api/loads/${id}`, "dispatch"), p(id))).json()) as { status: string; trackingMode: string; vehicle: { name: string }; lastPosition: unknown; eta: { target: string } | null };
    expect(d).toMatchObject({ status: "tracking", trackingMode: "vehicle", vehicle: { name: "Truck 12" } });
    expect(d.lastPosition).not.toBeNull();
    expect(d.eta?.target).toBe("pickup");
    // No driver link exists for it.
    expect((await driverLinkPOST(req("POST", `/api/loads/${id}/driver-link`, "dispatch", {}), p(id))).status).toBe(400);
  });

  it("tracker positions from the webhook move the status and raise arrival alerts", async () => {
    fixTime = Date.now();
    await drive(IMEI, north(PICKUP, 100), 0);
    let d = (await (await loadGET(req("GET", `/api/loads/${id}`, "dispatch"), p(id))).json()) as { status: string; trail: unknown[] };
    expect(d.status).toBe("at_pickup");
    await drive(IMEI, north(PICKUP, 5_000));
    await drive(IMEI, north(DELIVERY, 50), 0);
    d = (await (await loadGET(req("GET", `/api/loads/${id}`, "dispatch"), p(id))).json()) as { status: string; trail: unknown[] };
    expect(d.status).toBe("at_delivery");
    // The trail is the vehicle's own track while the load ran.
    expect(d.trail.length).toBeGreaterThanOrEqual(3);
    const a = await alertsOf(id);
    expect(a.map((e) => e.type)).toEqual(["load_arrived", "load_arrived"]);
    expect(a[0]!.ruleName).toBe("Load V-100");
    expect(a[0]!.details).toMatchObject({ reference: "V-100", stop: "pickup" });
    // Arrivals are pushed, not emailed.
    expect(pushed.some((m) => m.title === "Load V-100 arrived")).toBe(true);
    expect(outbox).toHaveLength(0);
  });

  it("leaving the delivery delivers it and the tracker no longer moves it", async () => {
    await drive(IMEI, north(DELIVERY, 3_000));
    const d = (await (await loadGET(req("GET", `/api/loads/${id}`, "dispatch"), p(id))).json()) as { status: string };
    expect(d.status).toBe("delivered");
    expect((await alertsOf(id)).at(-1)?.type).toBe("load_delivered");
    const before = (await getDb().select().from(schema.loads).where(eq(schema.loads.id, id)))[0]!.lastPositionAt;
    await drive(IMEI, north(PICKUP, 0));
    const after = (await getDb().select().from(schema.loads).where(eq(schema.loads.id, id)))[0]!;
    expect(after.status).toBe("delivered");
    expect(after.lastPositionAt).toEqual(before);
  });

  it("can switch to another vehicle; a phone load cannot take a vehicle", async () => {
    const { json } = await create({ reference: "V-101", trackingMode: "vehicle", vehicleId: vehA, pickup: PICKUP, delivery: DELIVERY });
    const r = await loadPATCH(req("PATCH", `/api/loads/${json.id}`, "dispatch", { vehicleId: vehNoTracker }), p(json.id));
    expect(((await r.json()) as { vehicle: { name: string } }).vehicle.name).toBe("Spare");
    const phone = await create({ reference: "P-101", driverPhone: "4165550101", pickup: PICKUP, delivery: DELIVERY });
    expect((await loadPATCH(req("PATCH", `/api/loads/${phone.json.id}`, "dispatch", { vehicleId: vehA }), p(phone.json.id))).status).toBe(400);
  });

  it("before pickup, Assign can move a phone load to the driver's truck tracker and back", async () => {
    const { json } = await create({ reference: "P-102", driverPhone: "4165550103", pickup: PICKUP, delivery: DELIVERY });
    const toTruck = await loadPATCH(req("PATCH", `/api/loads/${json.id}`, "dispatch", { trackingMode: "vehicle", vehicleId: vehA }), p(json.id));
    expect(toTruck.status).toBe(200);
    const row = (await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id)))[0]!;
    expect(row.trackingMode).toBe("vehicle");
    expect(row.vehicleId).toBe(vehA);
    expect(row.status).toBe("tracking");
    const back = await loadPATCH(req("PATCH", `/api/loads/${json.id}`, "dispatch", { trackingMode: "phone" }), p(json.id));
    expect(back.status).toBe(200);
    const again = (await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id)))[0]!;
    expect(again.trackingMode).toBe("phone");
    expect(again.vehicleId).toBeNull();
    expect(again.status).toBe("invited");
    // Moving to a truck needs the truck.
    expect((await loadPATCH(req("PATCH", `/api/loads/${json.id}`, "dispatch", { trackingMode: "vehicle" }), p(json.id))).status).toBe(400);
  });
});

describe("a silent tracker: the driver's phone moves the truck load", () => {
  it("only while the tracker is silent, only for the driver on the load, only in companies the driver shares with", async () => {
    const db = getDb();
    const { json } = await create({ reference: "V-150", trackingMode: "vehicle", vehicleId: vehA, driverName: "Raj", driverPhone: "(416) 555-0199", pickup: PICKUP, delivery: DELIVERY });
    const [made] = await db.select().from(schema.loads).where(eq(schema.loads.id, json.id));
    const phone = made!.driverPhone!;
    const atPickup = (minsAgo: number) => [{ latitude: PICKUP.latitude, longitude: PICKUP.longitude, accuracyM: 10, speedKph: 0, at: new Date(Date.now() - minsAgo * 60_000) }];
    const devA = (await db.select({ deviceId: schema.deviceAssignments.deviceId }).from(schema.deviceAssignments).where(eq(schema.deviceAssignments.vehicleId, vehA)))[0]!.deviceId;
    const orgB = (await db.select({ organizationId: schema.vehicles.organizationId }).from(schema.vehicles).where(eq(schema.vehicles.id, vehB)))[0]!.organizationId;
    // The tracker's newest fix, moved in time (made by the webhook in the tests above, else here).
    const freshen = (minsAgo: number) =>
      db.insert(schema.currentLocations).values({ deviceId: devA, organizationId: orgA, latitude: 44, longitude: -79, recordedAt: new Date(Date.now() - minsAgo * 60_000) })
        .onConflictDoUpdate({ target: schema.currentLocations.deviceId, set: { recordedAt: new Date(Date.now() - minsAgo * 60_000) } });

    // The tracker reported a minute ago: it stays the source.
    await freshen(1);
    await db.update(schema.loads).set({ lastPositionAt: null, status: "tracking", stopIndex: 0 }).where(eq(schema.loads.id, json.id));
    expect(await updateTruckLoadsFromDriverPhone(phone, [orgA], atPickup(0))).toBe(0);
    // Silent for two hours: the phone takes over.
    await freshen(120);
    expect(await updateTruckLoadsFromDriverPhone("+14165550000", [orgA], atPickup(0))).toBe(0);
    expect(await updateTruckLoadsFromDriverPhone(phone, [orgB], atPickup(0))).toBe(0);
    expect(await updateTruckLoadsFromDriverPhone(phone, [orgA], atPickup(0))).toBe(1);
    const [row] = await db.select().from(schema.loads).where(eq(schema.loads.id, json.id));
    expect(row!.status).toBe("at_pickup");
    expect(row!.lastLat).toBeCloseTo(PICKUP.latitude, 4);
    await db.update(schema.loads).set({ status: "cancelled", endedAt: new Date() }).where(eq(schema.loads.id, json.id));
    expect(await updateTruckLoadsFromDriverPhone(phone, [orgA], atPickup(0))).toBe(0);
  });
});

describe("tracker first for phone loads (owner 2026-12-19)", () => {
  it("an accepted phone load moves with the tracker of the truck its driver drives, and says so", async () => {
    const db = getDb();
    const [drv] = await db.insert(schema.drivers).values({ organizationId: orgA, name: "Gurpreet", phone: "+14165550177", vehicleId: vehA }).returning();
    const { json } = await create({ reference: "P-300", driverName: "Gurpreet", driverPhone: "4165550177", pickup: PICKUP, delivery: DELIVERY });
    const invited = await create({ reference: "P-301", driverName: "Gurpreet", driverPhone: "4165550177", pickup: PICKUP, delivery: DELIVERY });
    // Only the accepted one (P-300) follows the truck; P-301 still waits for the driver.
    await db.update(schema.loads).set({ status: "tracking", acceptedAt: new Date(Date.now() - 5 * 60_000), lastPositionAt: null }).where(eq(schema.loads.id, json.id));
    fixTime = Date.now() - 60_000;
    await drive(IMEI, north(PICKUP, 100), 0);
    const [row] = await db.select().from(schema.loads).where(eq(schema.loads.id, json.id));
    expect(row!.status).toBe("at_pickup");
    expect((await db.select().from(schema.loads).where(eq(schema.loads.id, invited.json.id)))[0]!.status).toBe("invited");
    const d = (await (await loadGET(req("GET", `/api/loads/${json.id}`, "dispatch"), p(json.id))).json()) as { trackingMode: string; truckTracker?: string; stale: boolean; lastPosition: unknown };
    expect(d).toMatchObject({ trackingMode: "phone", truckTracker: "Truck 12", stale: false });
    expect(d.lastPosition).not.toBeNull();
    // The driver moves to the spare truck (no tracker): the tracker no longer moves it.
    await db.update(schema.drivers).set({ vehicleId: vehNoTracker }).where(eq(schema.drivers.id, drv!.id));
    const before = (await db.select().from(schema.loads).where(eq(schema.loads.id, json.id)))[0]!.lastPositionAt;
    await drive(IMEI, north(PICKUP, 5_000));
    expect((await db.select().from(schema.loads).where(eq(schema.loads.id, json.id)))[0]!.lastPositionAt).toEqual(before);
    const d2 = (await (await loadGET(req("GET", `/api/loads/${json.id}`, "dispatch"), p(json.id))).json()) as { truckTracker?: string };
    expect(d2.truckTracker).toBeUndefined();
    await db.update(schema.loads).set({ status: "cancelled", endedAt: new Date() }).where(inArray(schema.loads.id, [json.id, invited.json.id]));
    await db.delete(schema.drivers).where(eq(schema.drivers.id, drv!.id));
  });
});

describe("the load a driver is on", () => {
  it("is the one under way, not the newest one made for the same truck", async () => {
    const db = getDb();
    const first = await create({ reference: "V-160", trackingMode: "vehicle", vehicleId: vehNoTracker, pickup: PICKUP, delivery: DELIVERY });
    const next = await create({ reference: "V-161", trackingMode: "vehicle", vehicleId: vehNoTracker, pickup: PICKUP, delivery: DELIVERY });
    await db.update(schema.loads).set({ status: "in_transit", stopIndex: 1 }).where(eq(schema.loads.id, first.json.id));
    const now = await openLoadsForDrivers(orgA, [{ id: "d1", phone: null, vehicleId: vehNoTracker }]);
    expect(now.get("d1")).toMatchObject({ reference: "V-160", status: "in_transit" });
    for (const id of [first.json.id, next.json.id]) await db.update(schema.loads).set({ status: "cancelled", endedAt: new Date() }).where(eq(schema.loads.id, id));
  });
});

describe("load alerts", () => {
  it("driver pausing is alerted and emailed to the team", async () => {
    const { json } = await create({ reference: "P-200", driverPhone: "4165550102", pickup: PICKUP, delivery: DELIVERY });
    const phone = driverPhone();
    await phone.signIn(json.driverLink!);
    expect((await phone.answer(json.id, "accept")).status).toBe(200);
    expect((await phone.answer(json.id, "stop")).status).toBe(200);
    const a = await alertsOf(json.id);
    expect(a.map((e) => e.type)).toEqual(["load_paused"]);
    expect(outbox.length).toBeGreaterThan(0);
    expect(outbox[0]!.subject).toBe("RIO GPS alert: Load P-200 driver paused location sharing");
    expect(outbox[0]!.text).toContain(`/loads/${json.id}`);
  });

  it("no signal is raised once, and again only after a new position", async () => {
    const { json } = await create({ reference: "P-201", driverPhone: "4165550103", pickup: PICKUP, delivery: DELIVERY });
    const phone = driverPhone();
    await phone.signIn(json.driverLink!);
    await phone.answer(json.id, "accept");
    // Accepted 40 minutes ago with no position since.
    await getDb().update(schema.loads).set({ acceptedAt: new Date(Date.now() - 40 * 60_000) }).where(eq(schema.loads.id, json.id));
    await runLoadChecks();
    await runLoadChecks();
    expect((await alertsOf(json.id)).filter((e) => e.type === "load_no_signal")).toHaveLength(1);
    // A new position clears it; a later silence raises it again.
    await phone.positions(json.id, [{ latitude: 43.7, longitude: -79.4, accuracyM: 10, at: new Date().toISOString() }]);
    expect((await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id)))[0]!.staleAlertedAt).toBeNull();
    await runLoadChecks(new Date(Date.now() + 31 * 60_000));
    expect((await alertsOf(json.id)).filter((e) => e.type === "load_no_signal")).toHaveLength(2);
  });

  it("running late is raised once per stop", async () => {
    const lateDelivery = { ...DELIVERY, appointmentAt: new Date(Date.now() + 60 * 60_000).toISOString() }; // Montreal in 1 hour from Toronto: late
    const { json } = await create({ reference: "V-300", trackingMode: "vehicle", vehicleId: vehA, pickup: PICKUP, delivery: lateDelivery });
    await drive(IMEI, north(PICKUP, 0), 0);
    await drive(IMEI, north(PICKUP, 5_000));
    expect((await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id)))[0]!.status).toBe("in_transit");
    await runLoadChecks();
    await runLoadChecks();
    const late = (await alertsOf(json.id)).filter((e) => e.type === "load_late");
    expect(late).toHaveLength(1);
    expect(late[0]!.details).toMatchObject({ target: "delivery", reference: "V-300" });
    expect(outbox.some((m) => m.subject === "RIO GPS alert: Load V-300 is running late")).toBe(true);
  });

  it("late, then missed: one company alert and one driver push per stop (2026-12-10, load 4903116-1)", async () => {
    const db = getDb();
    const [drv] = await db.insert(schema.drivers).values({ organizationId: orgA, name: "Gurpreet", phone: "+14165550188", vehicleId: vehA, appLink: "active" }).returning();
    await db.insert(schema.driverAppSessions).values({ driverId: drv!.id, organizationId: orgA, tokenHash: "g".repeat(64), pushToken: "ExponentPushToken[gurpreetgurpreet]" });
    // A revoked phone hears nothing.
    await db.insert(schema.driverAppSessions).values({ driverId: drv!.id, organizationId: orgA, tokenHash: "h".repeat(64), pushToken: "ExponentPushToken[oldphoneoldphone]", revokedAt: new Date() });
    const sentTo = (title: string) => pushed.filter((m) => m.title === title);
    try {
      // Running late (ETA past the appointment): alert + push once.
      const soon = { ...DELIVERY, appointmentAt: new Date(Date.now() + 60 * 60_000).toISOString() };
      const late = await create({ reference: "V-400", trackingMode: "vehicle", vehicleId: vehA, pickup: PICKUP, delivery: soon });
      await drive(IMEI, north(PICKUP, 0), 0);
      await drive(IMEI, north(PICKUP, 5_000));
      await runLoadChecks();
      await runLoadChecks();
      expect((await alertsOf(late.json.id)).filter((e) => e.type === "load_late")).toHaveLength(1);
      expect(sentTo("Load V-400: running late")).toHaveLength(1);
      expect(sentTo("Load V-400: running late")[0]!.body).toMatch(/^Delivery appointment at \d{1,2}:\d{2} [AP]M E[SD]T — you're running about .+ late\. Call dispatch if needed\.$/);
      // The appointment then passes: still one alert and one push for that stop.
      await runLoadChecks(new Date(Date.now() + 3 * 60 * 60_000));
      expect((await alertsOf(late.json.id)).filter((e) => e.type === "load_late")).toHaveLength(1);
      expect(pushed.filter((m) => m.title.startsWith("Load V-400:"))).toHaveLength(1);

      // Missed with no ETA (the last position is old): Late on the list, one alert, one push.
      const missed = await create({ reference: "V-401", trackingMode: "vehicle", vehicleId: vehA, pickup: PICKUP, delivery: soon });
      await drive(IMEI, north(PICKUP, 0), 0);
      await drive(IMEI, north(PICKUP, 5_000));
      await db.update(schema.loads).set({ deliveryAppointmentAt: new Date(Date.now() - 60 * 60_000), lastPositionAt: new Date(Date.now() - 13 * 60 * 60_000), lateAlertTarget: null }).where(eq(schema.loads.id, missed.json.id));
      pushed = [];
      outbox = [];
      await runLoadChecks();
      await runLoadChecks();
      const alerts = (await alertsOf(missed.json.id)).filter((e) => e.type === "load_late");
      expect(alerts).toHaveLength(1);
      expect(alerts[0]!.details).toMatchObject({ reference: "V-401", target: "delivery", missed: true, minutesAgo: 60, timeZone: "America/Toronto" });
      expect(sentTo("Load V-401: appointment missed")).toHaveLength(1);
      expect(sentTo("Load V-401: appointment missed")[0]!.body).toContain("you're running about 1 h late");
      expect(outbox.filter((m) => m.subject === "RIO GPS alert: Load V-401 missed its delivery appointment").length).toBeGreaterThan(0);
      const d = (await (await loadGET(req("GET", `/api/loads/${missed.json.id}`, "dispatch"), p(missed.json.id))).json()) as { status: string; eta: unknown; appointment: { state: string; kind: string; minutesAgo: number } | null };
      expect(d.status).toBe("in_transit");
      expect(d.eta).toBeNull();
      expect(d.appointment).toMatchObject({ state: "missed", kind: "delivery", minutesAgo: 60 });
    } finally {
      await db.delete(schema.drivers).where(eq(schema.drivers.id, drv!.id));
    }
  });

  it("a missed appointment long ago pages nobody (an old open load)", async () => {
    const db = getDb();
    const { json } = await create({ reference: "V-402", trackingMode: "vehicle", vehicleId: vehA, pickup: PICKUP, delivery: { ...DELIVERY, appointmentAt: new Date(Date.now() + 60 * 60_000).toISOString() } });
    await db.update(schema.loads).set({ status: "in_transit", stopIndex: 1, deliveryAppointmentAt: new Date(Date.now() - 3 * 24 * 60 * 60_000), lastPositionAt: new Date(Date.now() - 20 * 60 * 60_000), lateAlertTarget: null }).where(eq(schema.loads.id, json.id));
    await runLoadChecks();
    expect((await alertsOf(json.id)).filter((e) => e.type === "load_late")).toHaveLength(0);
    const d = (await (await loadGET(req("GET", `/api/loads/${json.id}`, "dispatch"), p(json.id))).json()) as { appointment: { state: string } | null };
    expect(d.appointment?.state).toBe("missed");
  });

  it("load alerts show in the organization's alerts only", async () => {
    const n = await getDb().select({ n: sql<number>`count(*)::int` }).from(schema.alertEvents).where(and(eq(schema.alertEvents.type, "load_arrived"), sql`${schema.alertEvents.organizationId} <> ${orgA}`));
    expect(n[0]!.n).toBe(0);
  });
});
