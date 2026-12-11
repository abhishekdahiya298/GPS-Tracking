import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DriverListQuery, listDriversPage } from "@/lib/drivers";
import { listVehiclesPage, VehicleListQuery } from "@/lib/fleet-list";
import { getLoad, listLoads } from "@/lib/loads";

/**
 * The Drivers, Vehicles and Loads pages ask the database a fixed number of questions, however
 * many drivers, vehicles or loads a company has (2026-12-10: "Drivers takes 7 s"). A query per
 * row (N+1) would make the count grow with the company; this fails if one creeps in.
 */
let small = "";
let big = "";
const loadIds: Record<string, string> = {};

async function company(name: string, n: number): Promise<string> {
  const db = getDb();
  const [org] = await db.insert(schema.organizations).values({ name, slug: name.toLowerCase().replace(/\W+/g, "-") }).returning();
  const orgId = org!.id;
  const [prov] = await db.insert(schema.gpsProviders).values({ organizationId: orgId, name: "T", apiBaseUrl: "http://t" }).returning();
  for (let i = 0; i < n; i++) {
    const [v] = await db.insert(schema.vehicles).values({ organizationId: orgId, name: `${name} truck ${i}` }).returning();
    const imei = `86${name.length}${String(i).padStart(12, "0")}`.slice(0, 15);
    const [dev] = await db.insert(schema.gpsDevices).values({ organizationId: orgId, providerId: prov!.id, externalDeviceId: `${name}-${i}`, imei: `${imei}${name.length}`.slice(0, 15), model: "FTM880", lastSeenAt: new Date() }).returning();
    await db.insert(schema.deviceAssignments).values({ organizationId: orgId, deviceId: dev!.id, vehicleId: v!.id });
    await db.insert(schema.currentLocations).values({ deviceId: dev!.id, organizationId: orgId, latitude: 43.6, longitude: -79.4, speedKph: i % 2 ? 80 : 0, recordedAt: new Date(), receivedAt: new Date() });
    const phone = `+1416555${String(1000 + i)}`;
    const [d] = await db.insert(schema.drivers).values({ organizationId: orgId, name: `${name} driver ${i}`, phone, vehicleId: v!.id }).returning();
    await db.insert(schema.driverAppStatus).values({ driverId: d!.id, organizationId: orgId, signedIn: true, lastReportAt: new Date() });
    const [l] = await db
      .insert(schema.loads)
      .values({
        organizationId: orgId, reference: `PO-${i}`, status: "in_transit", driverPhone: phone, driverName: `${name} driver ${i}`, trackingMode: i % 2 ? "vehicle" : "phone", vehicleId: i % 2 ? v!.id : null,
        pickupAddress: "Toronto", pickupLat: 43.6, pickupLon: -79.4, deliveryAddress: "Montreal", deliveryLat: 45.5, deliveryLon: -73.6, driverTokenHash: `h-${name}-${i}`, acceptedAt: new Date()
      })
      .returning();
    loadIds[`${name}-${i}`] = l!.id;
  }
  return orgId;
}

/** Number of statements sent to Postgres while `fn` runs. */
async function queries(fn: () => Promise<unknown>): Promise<number> {
  const client = (getDb() as unknown as { $client: { unsafe: (...a: unknown[]) => unknown } }).$client;
  const spy = vi.spyOn(client, "unsafe");
  try {
    await fn();
    return spy.mock.calls.length;
  } finally {
    spy.mockRestore();
  }
}

beforeAll(async () => {
  await getDb().execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  small = await company("Small", 2);
  big = await company("Big", 20);
});
afterAll(async () => {
  await closeDb();
});

describe("list pages use a bounded number of queries", () => {
  it("Drivers list: the same number for 2 drivers and for 20", async () => {
    const q = DriverListQuery.parse({ state: "all", pageSize: 50 });
    await listDriversPage(small, q); // warm the platform settings cache
    const a = await queries(() => listDriversPage(small, q));
    const b = await queries(() => listDriversPage(big, q));
    expect((await listDriversPage(big, q)).items).toHaveLength(20);
    expect(b).toBe(a);
    expect(b).toBeLessThanOrEqual(8);
  });

  it("Vehicles list: the same number for 2 vehicles and for 20", async () => {
    const q = VehicleListQuery.parse({ pageSize: 50 });
    const a = await queries(() => listVehiclesPage(small, q, new Date(), 16_200));
    const b = await queries(() => listVehiclesPage(big, q, new Date(), 16_200));
    expect(b).toBe(a);
    expect(b).toBeLessThanOrEqual(2);
  });

  it("Loads list and load detail: the same number for 2 loads and for 20", async () => {
    const a = await queries(() => listLoads(small, { filter: "active" }));
    const b = await queries(() => listLoads(big, { filter: "active" }));
    expect(b).toBe(a);
    expect(b).toBeLessThanOrEqual(6);
    const phoneLoad = await queries(() => getLoad(big, loadIds["Big-0"]!));
    const truckLoad = await queries(() => getLoad(big, loadIds["Big-1"]!));
    expect(phoneLoad).toBeLessThanOrEqual(8);
    expect(truckLoad).toBeLessThanOrEqual(8);
  });
});
