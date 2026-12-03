import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clearMapsSettingsCache } from "@/lib/maps-settings";
import { statementCsv, usageStatement } from "@/lib/plans";

let paying = "";
let free = "";

beforeAll(async () => {
  process.env.RIO_HERE_KEY = "test-here-key";
  const db = getDb();
  await db.execute(sql`truncate map_usage, organization_map_settings, organizations, platform_settings restart identity cascade`);
  clearMapsSettingsCache();
  const [a, b] = await db.insert(schema.organizations).values([{ name: "Paying Haulers", slug: "paying" }, { name: "Free Haulers", slug: "free" }]).returning();
  paying = a!.id;
  free = b!.id;
  // Paying: add-ons free until the end of October, then $10/month + $3 per 1,000 truck routes.
  await db.insert(schema.organizationMapSettings).values([
    { organizationId: paying, truckRouting: "on", freeUntil: "2026-10-31", prices: { truckRoutingMonthly: 1000, "here.truck_route": 300 } },
    { organizationId: free, truckRouting: "on", freeUntil: "2027-06-30", prices: { truckRoutingMonthly: 1000 } }
  ]);
  await db.insert(schema.mapUsage).values([
    { day: "2026-11-10", organizationId: paying, provider: "here", item: "truck_route", count: 2_000 },
    { day: "2026-11-11", organizationId: free, provider: "here", item: "truck_route", count: 500 }
  ]);
});
afterAll(async () => {
  delete process.env.RIO_HERE_KEY;
  await closeDb();
});

describe("map add-ons on the monthly statement", () => {
  it("charges the fee and usage once the free period is over, nothing before", async () => {
    const lines = await usageStatement("2026-11");
    const p = lines.find((l) => l.organizationId === paying)!;
    expect(p.amounts.mapAddonsCents).toBe(1000 + 600);
    expect(p.amounts.totalCents).toBe(1600);
    expect(p.mapAddons.map((a) => a.cents)).toEqual([1000, 600]);
    const f = lines.find((l) => l.organizationId === free)!;
    expect(f.amounts.mapAddonsCents).toBe(0);
    expect(statementCsv([p])).toContain(",16.00,16.00,");
  });
});
