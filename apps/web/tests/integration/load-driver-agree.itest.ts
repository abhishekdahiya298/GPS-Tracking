import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DriverListQuery, listDriversPage } from "@/lib/drivers";
import { getLoad, listLoads, openLoadsForDrivers } from "@/lib/loads";

/**
 * Drivers list and load card agree (2026-12-10, Priya Nair on PO-4464): the driver card said
 * "Driving · 60 mph" from her phone while the load card said "Location off · last seen 47 min ago"
 * from the load's own last position. One rule (core loadSignal): the driver's phone counts.
 */
const MIN = 60_000;
let orgId = "";
let otherOrg = "";
const ids: Record<string, string> = {};

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const [org, other] = await db.insert(schema.organizations).values([{ name: "Org P", slug: "org-p" }, { name: "Org Q", slug: "org-q" }]).returning();
  orgId = org!.id;
  otherOrg = other!.id;
  const prov = (await db.insert(schema.gpsProviders).values({ organizationId: orgId, name: "T", apiBaseUrl: "http://t" }).returning())[0]!;
  const now = Date.now();
  const mkPhone = async (ext: string) => (await db.insert(schema.gpsDevices).values({ organizationId: orgId, providerId: prov.id, externalDeviceId: ext, imei: ext, kind: "phone", model: "Phone (driver app)" }).returning())[0]!.id;
  const mkLoad = (reference: string, phone: string, lastAgoMin: number, org = orgId) =>
    db
      .insert(schema.loads)
      .values({
        // In transit (under way): two loads for one phone both track (core phoneLoadTurn; heading-to-pickup loads take turns).
        organizationId: org, reference, status: "in_transit", stopIndex: 1, trackingMode: "phone", driverName: reference, driverPhone: phone,
        pickupAddress: "Kitchener", pickupLat: 43.45, pickupLon: -80.49, deliveryAddress: "Windsor", deliveryLat: 42.3, deliveryLon: -83.03,
        driverTokenHash: `hash-${reference}`, acceptedAt: new Date(now - 120 * MIN), createdAt: new Date(now - 130 * MIN),
        lastLat: 43.57, lastLon: -80.31, lastSpeedKph: 0, lastPositionAt: new Date(now - lastAgoMin * MIN)
      })
      .returning();

  // Priya: phone-tracked load whose own last position is 47 min old, phone driving now.
  const phoneP = await mkPhone("phone:priya");
  const [priya] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Priya Nair", phone: "+14165550101", phoneDeviceId: phoneP }).returning();
  await db.insert(schema.driverAppStatus).values({ driverId: priya!.id, organizationId: orgId, signedIn: true, permission: "always", locationEnabled: true, lastReportAt: new Date(now - 1 * MIN) });
  await db.insert(schema.currentLocations).values({ deviceId: phoneP, organizationId: orgId, latitude: 44.0, longitude: -78.0, speedKph: 96, recordedAt: new Date(now - 1 * MIN) });
  ids.priyaLoad = (await mkLoad("PO-4464", "+14165550101", 47))[0]!.id;
  ids.priya = priya!.id;

  // Omar: location turned off on the phone; the load's own position is only 5 min old.
  const phoneO = await mkPhone("phone:omar");
  const [omar] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Omar Ali", phone: "+14165550102", phoneDeviceId: phoneO }).returning();
  await db.insert(schema.driverAppStatus).values({ driverId: omar!.id, organizationId: orgId, signedIn: true, permission: "off", locationEnabled: false, lastReportAt: new Date(now - 1 * MIN) });
  await db.insert(schema.currentLocations).values({ deviceId: phoneO, organizationId: orgId, latitude: 43.6, longitude: -80.2, speedKph: 0, recordedAt: new Date(now - 5 * MIN) });
  ids.omarLoad = (await mkLoad("PO-4465", "+14165550102", 5))[0]!.id;
  ids.omar = omar!.id;

  // Another company's load for Priya's number: never uses this company's driver row.
  ids.otherLoad = (await mkLoad("Q-1", "+14165550101", 47, otherOrg))[0]!.id;
});
afterAll(async () => {
  await closeDb();
});

describe("driver card and load card agree", () => {
  it("a phone sending fresh positions: the load is not location off and shows the phone's position", async () => {
    const loads = await listLoads(orgId, { filter: "active" });
    const p = loads.find((l) => l.reference === "PO-4464")!;
    expect(p.stale).toBe(false);
    expect(p.lastPosition).toMatchObject({ latitude: 44, longitude: -78, speedKph: 96 });
    expect(Date.now() - Date.parse(p.lastPosition!.at)).toBeLessThan(5 * MIN);
    expect((await getLoad(orgId, ids.priyaLoad!)).stale).toBe(false);

    const page = await listDriversPage(orgId, DriverListQuery.parse({ state: "all", sort: "name" }));
    const row = page.items.find((d) => d.id === ids.priya)!;
    expect(row.app.state).toBe("sharing");
    expect(row.load?.reference).toBe("PO-4464");
    expect(row.load?.stale).toBe(false);
    const map = await openLoadsForDrivers(orgId, [{ id: ids.priya!, phone: "+14165550101", vehicleId: null }]);
    expect(map.get(ids.priya!)?.stale).toBe(false);
  });

  it("location off on the phone: the load says location off too, whatever its last position", async () => {
    const loads = await listLoads(orgId, { filter: "active" });
    expect(loads.find((l) => l.reference === "PO-4465")!.stale).toBe(true);
    const page = await listDriversPage(orgId, DriverListQuery.parse({ state: "all", sort: "name" }));
    const row = page.items.find((d) => d.id === ids.omar)!;
    expect(row.app.state).toBe("location_off");
    expect(row.load?.stale).toBe(true);
  });

  it("another company's load only uses its own drivers (tenant scoping)", async () => {
    const q = await listLoads(otherOrg, { filter: "active" });
    const l = q.find((x) => x.reference === "Q-1")!;
    expect(l.stale).toBe(true);
    expect(l.lastPosition).toMatchObject({ latitude: 43.57, longitude: -80.31 });
  });
});
