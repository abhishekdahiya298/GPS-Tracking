import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { driverStatus, noSignalReason } from "@rio-gps/core/driver-status";
import { DriverListQuery, listDriversPage } from "@/lib/drivers";
import { ingestPosition } from "@/lib/ingest";

/**
 * Drivers page: a driver in a truck whose tracker reports is Driving / Stopped from the truck,
 * never "No signal" because their phone went quiet (owner report 2026-12-09, TRUCK-203).
 */
const MIN = 60_000;
let orgId = "";
const ids: Record<string, string> = {};

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const [org] = await db.insert(schema.organizations).values({ name: "Org D", slug: "org-d" }).returning();
  orgId = org!.id;
  const prov = (await db.insert(schema.gpsProviders).values({ organizationId: orgId, name: "T", apiBaseUrl: "http://t" }).returning())[0]!;
  const mkVehicle = async (name: string) => (await db.insert(schema.vehicles).values({ organizationId: orgId, name }).returning())[0]!.id;
  const mkTracker = async (imei: string) => (await db.insert(schema.gpsDevices).values({ organizationId: orgId, providerId: prov.id, externalDeviceId: imei, imei, model: "FTM164" }).returning())[0]!.id;
  const mkPhone = async (ext: string) => (await db.insert(schema.gpsDevices).values({ organizationId: orgId, providerId: prov.id, externalDeviceId: ext, imei: ext, kind: "phone", model: "Phone" }).returning())[0]!.id;
  const now = Date.now();

  // Truck A: tracker reporting now, standing still. Its driver's phone last checked in 4 h ago.
  ids.truckA = await mkVehicle("TRUCK-A");
  const trackerA = await mkTracker("861000000000001");
  const phoneA = await mkPhone("phone:a");
  // The phone is also assigned to the truck: one row per driver, and the tracker still wins.
  await db.insert(schema.deviceAssignments).values([
    { organizationId: orgId, deviceId: trackerA, vehicleId: ids.truckA },
    { organizationId: orgId, deviceId: phoneA, vehicleId: ids.truckA }
  ]);
  await ingestPosition({ externalDeviceId: "861000000000001", imei: "861000000000001", latitude: 36.2, longitude: -115.1, speedKph: 0, headingDeg: 0, altitudeM: 0, recordedAt: new Date(now - 1 * MIN), valid: true, ignition: true, motion: false });
  const [a] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Driver A", vehicleId: ids.truckA, phoneDeviceId: phoneA }).returning();
  ids.driverA = a!.id;
  await db.insert(schema.driverAppStatus).values({ driverId: a!.id, organizationId: orgId, signedIn: true, lastReportAt: new Date(now - 240 * MIN) });

  // Truck B: tracker driving now. Driver has no app yet.
  ids.truckB = await mkVehicle("TRUCK-B");
  const trackerB = await mkTracker("861000000000002");
  await db.insert(schema.deviceAssignments).values({ organizationId: orgId, deviceId: trackerB, vehicleId: ids.truckB });
  await ingestPosition({ externalDeviceId: "861000000000002", imei: "861000000000002", latitude: 35, longitude: -101, speedKph: 95, headingDeg: 90, altitudeM: 0, recordedAt: new Date(now - 20_000), valid: true, ignition: true, motion: true });
  const [b] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Driver B", vehicleId: ids.truckB }).returning();
  ids.driverB = b!.id;

  // Truck C: tracker silent for a day (No signal on Vehicles). The phone decides: quiet for 4 h.
  ids.truckC = await mkVehicle("TRUCK-C");
  const trackerC = await mkTracker("861000000000003");
  await db.insert(schema.deviceAssignments).values({ organizationId: orgId, deviceId: trackerC, vehicleId: ids.truckC });
  await ingestPosition({ externalDeviceId: "861000000000003", imei: "861000000000003", latitude: 34.5, longitude: -117.2, speedKph: 90, headingDeg: 0, altitudeM: 0, recordedAt: new Date(now - 1440 * MIN), valid: true, ignition: true, motion: true });
  await db.update(schema.gpsDevices).set({ lastSeenAt: new Date(now - 1440 * MIN) }).where(sql`id = ${trackerC}`);
  const [c] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Driver C", vehicleId: ids.truckC }).returning();
  ids.driverC = c!.id;
  await db.insert(schema.driverAppStatus).values({ driverId: c!.id, organizationId: orgId, signedIn: true, lastReportAt: new Date(now - 240 * MIN), permission: "always", platform: "ios", batteryPct: 65, charging: false });
});
afterAll(async () => {
  await closeDb();
});

const statusOf = (d: Awaited<ReturnType<typeof listDriversPage>>["items"][number]) =>
  driverStatus({ appState: d.app.state, lastReportAt: d.app.lastReportAt, position: d.where?.source === "phone" ? { at: d.where.at, speedKph: d.app.speedKph } : null, truck: d.vehicle?.live ?? null });

describe("Drivers page status follows a reporting truck tracker", () => {
  it("one row per driver, and the truck's tracker decides while it reports", async () => {
    const page = await listDriversPage(orgId, DriverListQuery.parse({ state: "all", sort: "name" }));
    expect(page.items.map((d) => d.name)).toEqual(["Driver A", "Driver B", "Driver C"]);
    const [a, b, c] = page.items;

    // A: phone quiet 4 h, truck reporting now → Stopped from the tracker, not No signal.
    expect(a!.app.state).toBe("stale");
    expect(a!.vehicle?.live).toMatchObject({ moving: false });
    expect(a!.where?.source).toBe("tracker");
    expect(statusOf(a!)).toMatchObject({ key: "stopped", source: "tracker" });

    // B: no app, truck driving → Driving.
    expect(b!.app.state).toBe("no_app");
    expect(b!.vehicle?.live).toMatchObject({ moving: true });
    expect(statusOf(b!)).toMatchObject({ key: "driving", source: "tracker" });

    // C: tracker silent → no live truck; the quiet phone makes it No signal.
    expect(c!.vehicle?.live).toBeNull();
    expect(statusOf(c!)).toMatchObject({ key: "no_signal", source: "phone" });
    // The row carries what the phone last said, so the page can explain the silence.
    expect(c!.app).toMatchObject({ permission: "always", platform: "ios", batteryPct: 65 });
    expect(noSignalReason({ permission: c!.app.permission, batteryPct: c!.app.batteryPct, charging: c!.app.charging, platform: c!.app.platform, lastSpeedKph: c!.app.speedKph }).action).toContain("swiped closed");

    // The Driving tile counts the truck that is driving.
    expect(page.counts.driving).toBe(1);
    // The tile and the "Driving" filter agree with the rows' own rule (driverStatus).
    expect(page.counts.driving).toBe(page.items.filter((d) => statusOf(d).key === "driving").length);
    const driving = await listDriversPage(orgId, DriverListQuery.parse({ state: "driving", sort: "name" }));
    expect(driving.items.map((d) => d.name)).toEqual(["Driver B"]);
  });
});
