import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { ingestPosition } from "@/lib/ingest";
import { GET as vehicleGET } from "@/app/api/vehicles/[id]/route";
import { GET as devicesGET } from "@/app/api/devices/route";
import { GET as vehiclesGET } from "@/app/api/vehicles/route";
import { phoneVehicleState, vehicleLiveState } from "@rio-gps/core/vehicle-status";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
const vid: Record<string, string> = {};
let ipN = 1;

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.19.0.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const get = (fn: (r: Request) => Promise<Response>, path: string, who: string) => fn(new Request(`${BASE}${path}`, { headers: { cookie: cookies[who]! } }));
const json = async (res: Response) => {
  expect(res.status).toBe(200);
  return res.json();
};

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const [a] = await db.insert(schema.organizations).values({ name: "Org A", slug: "org-a" }).returning();
  const [b] = await db.insert(schema.organizations).values({ name: "Org B", slug: "org-b" }).returning();
  const pa = (await db.insert(schema.gpsProviders).values({ organizationId: a!.id, name: "T", apiBaseUrl: "http://t" }).returning())[0]!;
  const pb = (await db.insert(schema.gpsProviders).values({ organizationId: b!.id, name: "T", apiBaseUrl: "http://t" }).returning())[0]!;
  // Org A: 30 vehicles ("Truck 01".."Truck 30"), plus "100% Diesel" and "Van_X" for escaping tests.
  const names = [...Array.from({ length: 30 }, (_, i) => `Truck ${String(i + 1).padStart(2, "0")}`), "100% Diesel", "Van_X"];
  for (const n of names) vid[n] = (await db.insert(schema.vehicles).values({ organizationId: a!.id, name: n, licensePlate: n === "Van_X" ? "CA-777" : null }).returning())[0]!.id;
  vid.secret = (await db.insert(schema.vehicles).values({ organizationId: b!.id, name: "Truck B secret" }).returning())[0]!.id;
  // Devices: Truck 01 moving, Truck 02 stopped (engine off), Truck 03 never seen; one unassigned device.
  const mkDev = async (org: string, prov: string, imei: string, name: string | null) =>
    (await db.insert(schema.gpsDevices).values({ organizationId: org, providerId: prov, externalDeviceId: imei, imei, model: "FTM880", name }).returning())[0]!.id;
  const d1 = await mkDev(a!.id, pa.id, "860000000000011", "Tracker one");
  const d2 = await mkDev(a!.id, pa.id, "860000000000022", null);
  const d3 = await mkDev(a!.id, pa.id, "860000000000033", null);
  await mkDev(a!.id, pa.id, "860000000000044", "Spare");
  await mkDev(b!.id, pb.id, "860000000000099", "B tracker");
  await db.insert(schema.deviceAssignments).values([
    { organizationId: a!.id, deviceId: d1, vehicleId: vid["Truck 01"]! },
    { organizationId: a!.id, deviceId: d2, vehicleId: vid["Truck 02"]! },
    { organizationId: a!.id, deviceId: d3, vehicleId: vid["Truck 03"]! }
  ]);
  const now = Date.now();
  const fix = (imei: string, speed: number) =>
    ingestPosition({ externalDeviceId: imei, imei, latitude: 34, longitude: -118, speedKph: speed, headingDeg: 90, altitudeM: 0, recordedAt: new Date(now - 30_000), valid: true, ignition: speed > 0, motion: speed > 0 });
  await fix("860000000000011", 60);
  await fix("860000000000022", 0);
  await createUserWithMembership({ email: "admin@a.test", name: "A", password: PASSWORD, organizationSlug: "org-a", role: "ORG_ADMIN" });
  await createUserWithMembership({ email: "viewer@a.test", name: "V", password: PASSWORD, organizationSlug: "org-a", role: "VIEWER" });
  await createUserWithMembership({ email: "bob@b.test", name: "B", password: PASSWORD, organizationSlug: "org-b", role: "ORG_ADMIN" });
  cookies.admin = await signIn("admin@a.test");
  cookies.viewer = await signIn("viewer@a.test");
  cookies.bob = await signIn("bob@b.test");
});
afterAll(async () => {
  await closeDb();
});

describe("vehicles list (server-side)", () => {
  it("paginates with totals and never leaks another organization", async () => {
    const p1 = await json(await get(vehiclesGET, "/api/vehicles?page=1&pageSize=10&sort=name", "viewer"));
    expect(p1.items).toHaveLength(10);
    expect(p1.total).toBe(32);
    expect(p1.counts).toMatchObject({ all: 32, moving: 1, stopped: 1, never_seen: 1, no_device: 29 });
    const p4 = await json(await get(vehiclesGET, "/api/vehicles?page=4&pageSize=10&sort=name", "viewer"));
    expect(p4.items).toHaveLength(2);
    const bob = await json(await get(vehiclesGET, "/api/vehicles?page=1&search=Truck", "bob"));
    expect(bob.items.map((v: { name: string }) => v.name)).toEqual(["Truck B secret"]);
  });

  it("default sort puts moving then standing vehicles first, with live status", async () => {
    const r = await json(await get(vehiclesGET, "/api/vehicles?page=1&pageSize=10", "viewer"));
    expect(r.items[0]).toMatchObject({ name: "Truck 01", state: "moving", device: { name: "Tracker one" } });
    expect(r.items[0].location.speedKph).toBe(60);
    expect(r.items[1]).toMatchObject({ name: "Truck 02", state: "stopped" });
  });

  it("search treats % and _ literally and matches plates", async () => {
    const pct = await json(await get(vehiclesGET, `/api/vehicles?search=${encodeURIComponent("100%")}`, "viewer"));
    expect(pct.items.map((v: { name: string }) => v.name)).toEqual(["100% Diesel"]);
    const us = await json(await get(vehiclesGET, `/api/vehicles?search=${encodeURIComponent("n_")}`, "viewer"));
    expect(us.items.map((v: { name: string }) => v.name)).toEqual(["Van_X"]);
    const plate = await json(await get(vehiclesGET, "/api/vehicles?search=ca-777", "viewer"));
    expect(plate.total).toBe(1);
  });

  it("state filter and descending sort", async () => {
    const moving = await json(await get(vehiclesGET, "/api/vehicles?state=moving", "viewer"));
    expect(moving.items.map((v: { name: string }) => v.name)).toEqual(["Truck 01"]);
    const desc = await json(await get(vehiclesGET, "/api/vehicles?sort=name&direction=desc&pageSize=10", "viewer"));
    expect(desc.items[0].name).toBe("Van_X");
  });

  it("a silent trailer shows as Parked (unhooked) and is listed under Stopped", async () => {
    const db = getDb();
    await db.update(schema.vehicles).set({ type: "trailer" }).where(eq(schema.vehicles.id, vid["Truck 02"]!));
    await db.update(schema.gpsDevices).set({ lastSeenAt: new Date(Date.now() - 6 * 3600_000) }).where(eq(schema.gpsDevices.imei, "860000000000022"));
    try {
      const r = await json(await get(vehiclesGET, "/api/vehicles?state=stopped", "viewer"));
      expect(r.items.map((v: { name: string; state: string }) => [v.name, v.state])).toEqual([["Truck 02", "parked"]]);
      expect(r.counts.parked).toBe(1);
      expect(r.counts.offline ?? 0).toBe(0);
    } finally {
      await db.update(schema.vehicles).set({ type: "truck" }).where(eq(schema.vehicles.id, vid["Truck 02"]!));
      await db.update(schema.gpsDevices).set({ lastSeenAt: new Date() }).where(eq(schema.gpsDevices.imei, "860000000000022"));
    }
  });

  it("Power cut, No signal and old driving fixes: the list uses the shared status rule (packages/core vehicle-status)", async () => {
    const db = getDb();
    const imei = "860000000000022"; // Truck 02
    const [dev] = await db.select({ id: schema.gpsDevices.id }).from(schema.gpsDevices).where(eq(schema.gpsDevices.imei, imei));
    const [before] = await db.select().from(schema.currentLocations).where(eq(schema.currentLocations.deviceId, dev!.id));
    const min = 60_000;
    // [type, last seen (min ago), fix age (min), speed, ignition, vehicle voltage]
    const cases: [string, number, number, number, boolean, number | null | "text"][] = [
      ["truck", 1, 1, 90, true, 14.3],
      ["truck", 1, 1, 0, true, 14.1],
      ["truck", 1, 1, 0, false, 12.6],
      ["truck", 200, 200, 0, false, 12.6], // parked, between 4-hourly reports
      ["truck", 300, 300, 0, false, 12.6], // parked and silent with power: No signal
      ["truck", 20, 20, 99, true, 14.3], // was driving, silent 20 min: No signal (TRUCK-202)
      ["truck", 10, 10, 99, true, 14.3],
      ["truck", 5, 5, 0, false, 5.7], // reporting on its own battery
      ["truck", 2880, 2880, 0, false, 0], // battery ran out two days ago (TRUCK-15)
      ["truck", 7200, 7200, 0, false, 6.0], // truck battery died (TRUCK-205)
      ["truck", 7200, 7200, 0, false, null], // voltage unknown: don't guess
      ["truck", 7200, 7200, 0, false, "text"], // junk in the payload never breaks the list
      ["truck", 5, 5, 0, false, 10.6], // weak battery, not cut
      ["truck", 1, 120, 80, true, 14], // reporting, but the driving fix is 2 h old
      ["truck", 1, 1, 60, true, 7], // moving wins over a low reading
      ["trailer", 600, 600, 0, false, 0],
      ["trailer", 5, 5, 0, false, 0]
    ];
    const expected = ["moving", "idle", "stopped", "stopped", "offline", "offline", "moving", "power_cut", "power_cut", "power_cut", "offline", "offline", "stopped", "stopped", "moving", "parked", "stopped"];
    try {
      const got: string[] = [];
      for (const [type, seen, fixAge, speed, ignition, power] of cases) {
        const now = Date.now();
        const recordedAt = new Date(now - fixAge * min);
        await db.update(schema.vehicles).set({ type }).where(eq(schema.vehicles.id, vid["Truck 02"]!));
        await db.update(schema.gpsDevices).set({ lastSeenAt: new Date(now - seen * min) }).where(eq(schema.gpsDevices.imei, imei));
        await db.update(schema.currentLocations).set({ speedKph: speed, ignition, recordedAt, rawPayload: { externalPowerV: power } }).where(eq(schema.currentLocations.deviceId, dev!.id));
        const d = await json(await get((r) => vehicleGET(r, { params: Promise.resolve({ id: vid["Truck 02"]! }) }), "/", "viewer"));
        got.push(d.state);
        // GPS devices (and the console) use the same SQL: the tracker's row says the same.
        const devs = await json(await get(devicesGET, "/api/devices?pageSize=100", "admin"));
        expect([type, seen, speed, power, devs.items.find((x: { vehicle: { name: string } | null }) => x.vehicle?.name === "Truck 02").state]).toEqual([type, seen, speed, power, d.state]);
        // The SQL and the shared rule must give the same answer for every case.
        expect([type, seen, speed, power, d.state]).toEqual([type, seen, speed, power, vehicleLiveState({ towed: type === "trailer", lastSeenAt: new Date(now - seen * min), fix: { recordedAt, speedKph: speed, ignition }, powerV: typeof power === "number" ? power : null }, now, 16_200)]);
      }
      expect(got).toEqual(expected);

      // Left as the last case's sibling: a truck whose battery ran out is under "Power cut", not "No signal".
      await db.update(schema.vehicles).set({ type: "truck" }).where(eq(schema.vehicles.id, vid["Truck 02"]!));
      await db.update(schema.gpsDevices).set({ lastSeenAt: new Date(Date.now() - 2880 * min) }).where(eq(schema.gpsDevices.imei, imei));
      await db.update(schema.currentLocations).set({ speedKph: 0, ignition: false, rawPayload: { externalPowerV: 0 } }).where(eq(schema.currentLocations.deviceId, dev!.id));
      const cut = await json(await get(vehiclesGET, "/api/vehicles?state=power_cut", "viewer"));
      expect(cut.items.map((v: { name: string; state: string }) => [v.name, v.state])).toEqual([["Truck 02", "power_cut"]]);
      expect(cut.counts).toMatchObject({ power_cut: 1 });
      expect(cut.counts.offline ?? 0).toBe(0);
      const silent = await json(await get(vehiclesGET, "/api/vehicles?state=offline", "viewer"));
      expect(silent.items.map((v: { name: string }) => v.name)).not.toContain("Truck 02");
    } finally {
      await db.update(schema.vehicles).set({ type: "truck" }).where(eq(schema.vehicles.id, vid["Truck 02"]!));
      await db.update(schema.gpsDevices).set({ lastSeenAt: new Date() }).where(eq(schema.gpsDevices.imei, imei));
      await db.update(schema.currentLocations).set({ speedKph: before!.speedKph, ignition: before!.ignition, recordedAt: before!.recordedAt, rawPayload: before!.rawPayload }).where(eq(schema.currentLocations.deviceId, dev!.id));
    }
  });

  it("a truck followed by its driver's phone is kept apart from tracker statuses (state \"phone\" + phoneState)", async () => {
    const db = getDb();
    const imei = "860000000000022"; // Truck 02's device, turned into a driver's phone for this test
    const [dev] = await db.select({ id: schema.gpsDevices.id, organizationId: schema.gpsDevices.organizationId, providerId: schema.gpsDevices.providerId }).from(schema.gpsDevices).where(eq(schema.gpsDevices.imei, imei));
    const [before] = await db.select().from(schema.currentLocations).where(eq(schema.currentLocations.deviceId, dev!.id));
    const [driver] = await db.insert(schema.drivers).values({ organizationId: dev!.organizationId!, name: "Phone Driver", phoneDeviceId: dev!.id }).returning();
    await db.insert(schema.driverAppStatus).values({ driverId: driver!.id, organizationId: dev!.organizationId!, signedIn: true });
    await db.update(schema.gpsDevices).set({ kind: "phone" }).where(eq(schema.gpsDevices.id, dev!.id));
    const min = 60_000;
    // [last position (min ago), speed, last check-in without a position (min ago, null = none)]
    const cases: [number, number, number | null][] = [
      [0, 104, null], // driving now
      [9, 60, null],
      [18, 106, null], // TRUCK-201 on 9 Dec: the tracker rule (driving and silent 15 min) called this "No signal"
      [25, 106, 1], // parked phone: checks in, no new position
      [31, 7, null], // no check-in for 30 min
      [136, 7.4, null], // TRUCK-04
      [136, 7.4, 5], // old position, but the phone checked in 5 min ago
      [5, 0, null]
    ];
    const expected = ["moving", "moving", "stopped", "stopped", "offline", "offline", "stopped", "stopped"];
    let tracker: string | null = null;
    try {
      const got: string[] = [];
      for (const [fixAge, speed, checkIn] of cases) {
        const now = Date.now();
        const recordedAt = new Date(now - fixAge * min);
        await db.update(schema.gpsDevices).set({ lastSeenAt: recordedAt }).where(eq(schema.gpsDevices.id, dev!.id));
        await db.update(schema.currentLocations).set({ speedKph: speed, ignition: null, recordedAt, rawPayload: { externalPowerV: 0 } }).where(eq(schema.currentLocations.deviceId, dev!.id));
        await db.update(schema.driverAppStatus).set({ lastReportAt: checkIn === null ? null : new Date(now - checkIn * min) }).where(eq(schema.driverAppStatus.driverId, driver!.id));
        const d = await json(await get((r) => vehicleGET(r, { params: Promise.resolve({ id: vid["Truck 02"]! }) }), "/", "viewer"));
        // Never a tracker status (no "No signal", no "Power cut" from a phone): always "phone".
        expect(d.state).toBe("phone");
        got.push(d.phoneState);
        const lastCheckInAt = new Date(now - Math.min(fixAge, checkIn ?? fixAge) * min);
        expect([fixAge, speed, checkIn, d.phoneState]).toEqual([fixAge, speed, checkIn, phoneVehicleState({ lastCheckInAt, fix: { recordedAt, speedKph: speed } }, now)]);
      }
      expect(got).toEqual(expected);

      // Its own filter and count; tracker counts don't include it.
      const list = await json(await get(vehiclesGET, "/api/vehicles?state=phone", "viewer"));
      expect(list.items.map((v: { name: string; state: string; phoneState: string }) => [v.name, v.state, v.phoneState])).toEqual([["Truck 02", "phone", "stopped"]]);
      expect(list.counts).toMatchObject({ phone: 1, moving: 1 });
      expect(list.counts.stopped ?? 0).toBe(0);
      expect(list.counts.offline ?? 0).toBe(0);

      // A tracker on the same truck always wins over the phone, even when the phone was heard from last.
      tracker = (await db.insert(schema.gpsDevices).values({ organizationId: dev!.organizationId!, providerId: dev!.providerId, externalDeviceId: "860000000000055", imei: "860000000000055", model: "FTM880", lastSeenAt: new Date(Date.now() - 20 * min) }).returning())[0]!.id;
      await db.insert(schema.deviceAssignments).values({ organizationId: dev!.organizationId!, deviceId: tracker, vehicleId: vid["Truck 02"]! });
      await db.insert(schema.currentLocations).values({ deviceId: tracker, organizationId: dev!.organizationId!, latitude: 34, longitude: -118, speedKph: 0, ignition: false, recordedAt: new Date(Date.now() - 20 * min), receivedAt: new Date(), rawPayload: { externalPowerV: 12.6 } });
      const both = await json(await get((r) => vehicleGET(r, { params: Promise.resolve({ id: vid["Truck 02"]! }) }), "/", "viewer"));
      expect(both).toMatchObject({ state: "stopped", phoneState: null, device: { model: "FTM880" } });
    } finally {
      if (tracker) await db.delete(schema.gpsDevices).where(eq(schema.gpsDevices.id, tracker));
      await db.delete(schema.drivers).where(eq(schema.drivers.id, driver!.id));
      await db.update(schema.gpsDevices).set({ kind: "tracker", lastSeenAt: new Date() }).where(eq(schema.gpsDevices.id, dev!.id));
      await db.update(schema.currentLocations).set({ speedKph: before!.speedKph, ignition: before!.ignition, recordedAt: before!.recordedAt, rawPayload: before!.rawPayload }).where(eq(schema.currentLocations.deviceId, dev!.id));
    }
  });

  it("invalid parameters fall back to safe defaults instead of erroring", async () => {
    const r = await json(await get(vehiclesGET, "/api/vehicles?page=-5&pageSize=100000&sort=password&direction=sideways&state=x", "viewer"));
    expect(r).toMatchObject({ page: 1, pageSize: 25 });
    expect(r.items).toHaveLength(25);
  });

  it("the legacy (unpaged) shape still works", async () => {
    const r = await json(await get(vehiclesGET, "/api/vehicles", "viewer"));
    expect(r.vehicles).toHaveLength(32);
  });
});

describe("vehicle detail", () => {
  it("returns device + position; IMEI last 4 only for Org Admins", async () => {
    const admin = await json(await get((r) => vehicleGET(r, { params: Promise.resolve({ id: vid["Truck 01"]! }) }), "/", "admin"));
    expect(admin).toMatchObject({ vehicle: { name: "Truck 01" }, state: "moving", device: { name: "Tracker one", imeiLast4: "0011" } });
    expect(admin.location.headingDeg).toBe(90);
    const viewer = await json(await get((r) => vehicleGET(r, { params: Promise.resolve({ id: vid["Truck 01"]! }) }), "/", "viewer"));
    expect(viewer.device.imeiLast4).toBeUndefined();
    expect(JSON.stringify(viewer)).not.toContain("860000000000011");
  });
  it("another organization's vehicle is a 404", async () => {
    const res = await get((r) => vehicleGET(r, { params: Promise.resolve({ id: vid.secret! }) }), "/", "admin");
    expect(res.status).toBe(404);
  });
});

describe("devices list (server-side)", () => {
  it("filters unassigned and counts states", async () => {
    const r = await json(await get(devicesGET, "/api/devices?page=1", "admin"));
    expect(r.total).toBe(4);
    expect(r.counts).toMatchObject({ all: 4, never_seen: 2, unassigned: 1 });
    // Live statuses like Vehicles; "online" (old links) still lists the reporting trackers.
    expect((r.counts.moving ?? 0) + (r.counts.idle ?? 0) + (r.counts.stopped ?? 0)).toBe(2);
    const online = await json(await get(devicesGET, "/api/devices?state=online", "admin"));
    expect(online.total).toBe(2);
    expect(online.items.every((d: { state: string }) => ["moving", "idle", "stopped"].includes(d.state))).toBe(true);
    const un = await json(await get(devicesGET, "/api/devices?state=unassigned", "admin"));
    expect(un.items.map((d: { name: string }) => d.name)).toEqual(["Spare"]);
  });
  it("IMEI suffix search only for Org Admins", async () => {
    const admin = await json(await get(devicesGET, "/api/devices?search=0044", "admin"));
    expect(admin.items.map((d: { name: string }) => d.name)).toEqual(["Spare"]);
    const viewer = await json(await get(devicesGET, "/api/devices?search=0044", "viewer"));
    expect(viewer.total).toBe(0);
  });
  it("deactivated devices show as inactive", async () => {
    await getDb().update(schema.gpsDevices).set({ status: "inactive" }).where(eq(schema.gpsDevices.name, "Spare"));
    const r = await json(await get(devicesGET, "/api/devices?state=inactive", "admin"));
    expect(r.items.map((d: { name: string; state: string }) => [d.name, d.state])).toEqual([["Spare", "inactive"]]);
  });
});
