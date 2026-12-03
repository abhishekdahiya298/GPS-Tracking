import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flushMapUsage, meterNow, orgMonthCount, usageByOrganization, usageByPerson } from "@/lib/map-usage";
import { getReadyRedisPublisher } from "@/lib/redis";

let orgA = "";
let orgB = "";
let userA = "";
const NOW = new Date("2026-12-03T12:00:00Z");

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate map_usage, memberships, users, organizations restart identity cascade`);
  const redis = await getReadyRedisPublisher();
  for (const k of await redis.keys("mapuse:*")) await redis.del(k);
  const [a, b] = await db.insert(schema.organizations).values([{ name: "Usage A", slug: "usage-a" }, { name: "Usage B", slug: "usage-b" }]).returning();
  orgA = a!.id;
  orgB = b!.id;
  const [u] = await db.insert(schema.users).values({ email: `usage-${Date.now()}@rio.test`, name: "Dana Dispatch", emailVerified: true }).returning();
  userA = u!.id;
});
afterAll(async () => {
  await closeDb();
});

describe("map usage", () => {
  it("counts in Redis, adds to the table once, and splits by company and person", async () => {
    await meterNow({ organizationId: orgA, userId: userA }, "google", "web_map_load", 15_000, NOW);
    await meterNow({ organizationId: orgB }, "google", "web_map_load", 5_000, NOW);
    await meterNow({ organizationId: orgA, userId: userA }, "osm", "address_search", 3, NOW);
    await meterNow(null, "geoapify", "reverse_address", 2, NOW);
    // Not yet flushed: caps still see today's counts.
    expect(await orgMonthCount(orgA, "google", "web_map_load", NOW)).toBe(15_000);

    expect(await flushMapUsage(NOW)).toBe(20_005);
    expect(await flushMapUsage(NOW)).toBe(0);
    await meterNow({ organizationId: orgA, userId: userA }, "google", "web_map_load", 1, NOW);
    await flushMapUsage(NOW);
    expect(await orgMonthCount(orgA, "google", "web_map_load", NOW)).toBe(15_001);

    const { lines, orgs } = await usageByOrganization("2026-12");
    const maps = lines.find((l) => l.provider === "google" && l.item === "web_map_load")!;
    // 20,001 loads: 10,000 free, 10,001 at $7 per 1,000.
    expect(maps).toMatchObject({ count: 20_001, billable: 10_001, cents: 7_001 });
    const a = orgs.find((o) => o.organizationId === orgA)!;
    const b = orgs.find((o) => o.organizationId === orgB)!;
    expect(a.costCents + b.costCents).toBeGreaterThanOrEqual(7_000);
    expect(a.costCents).toBeGreaterThan(b.costCents * 2);
    expect(orgs.find((o) => o.organizationId === null)?.name).toBe("Platform (no customer)");

    const people = await usageByPerson(orgA, "2026-12");
    expect(people[0]).toMatchObject({ name: "Dana Dispatch", uses: 15_004 });
    expect(await usageByPerson(orgB, "2026-11")).toEqual([]);
  });

  it("an unknown company id is counted as platform work, not lost", async () => {
    await meterNow({ organizationId: "00000000-0000-4000-8000-000000000001" }, "here", "truck_route", 1, NOW);
    await flushMapUsage(NOW);
    const [r] = await getDb().execute<{ n: number }>(sql`select coalesce(sum(count), 0)::int as n from map_usage where organization_id is null and provider = 'here'`);
    expect(r!.n).toBe(1);
  });
});
