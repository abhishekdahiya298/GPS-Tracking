import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { GET as exportGET } from "@/app/api/loads/export/route";
import { listLoadsPage, LoadListQuery } from "@/lib/load-list";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
let orgA = "";
let orgB = "";
let cookie = "";
const TZ = "America/Toronto";
const NOW = new Date();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function row(org: string, reference: string, status: string, createdAt: Date, extra: Record<string, unknown> = {}) {
  return {
    organizationId: org,
    reference,
    status,
    driverName: "Sam Driver",
    driverPhone: "+14165550123",
    trackingMode: "phone",
    pickupName: "Acme DC",
    pickupAddress: "100 Front St W, Toronto, ON",
    pickupLat: 43.6453,
    pickupLon: -79.3806,
    deliveryName: null,
    deliveryAddress: "1 Rue Notre-Dame, Montreal, QC",
    deliveryLat: 45.5048,
    deliveryLon: -73.5566,
    driverTokenHash: `hash-${org}-${reference}`,
    createdAt,
    updatedAt: createdAt,
    ...extra
  } as typeof schema.loads.$inferInsert;
}

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const orgs = await db.insert(schema.organizations).values([{ name: "List Co", slug: "list-a", timeZone: TZ }, { name: "Other Co", slug: "list-b" }]).returning({ id: schema.organizations.id });
  orgA = orgs[0]!.id;
  orgB = orgs[1]!.id;
  await createUserWithMembership({ email: "viewer@list.test", name: "Viewer", password: PASSWORD, organizationSlug: "list-a", role: "VIEWER" });
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "198.18.9.1" }, body: JSON.stringify({ email: "viewer@list.test", password: PASSWORD }) })
  );
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const rows = [
    // 30 on the road (active loads always show, however old).
    ...Array.from({ length: 30 }, (_, i) => row(orgA, `ROAD-${i + 1}`, "in_transit", daysAgo(40))),
    row(orgA, "NEEDS-DRIVER", "invited", daysAgo(0), { driverName: null, driverPhone: null }),
    // Finished today, and finished long ago (only in "All time").
    row(orgA, "DONE-TODAY", "delivered", daysAgo(0)),
    row(orgA, "DONE-OLD", "delivered", daysAgo(60)),
    // Another company's load never shows.
    row(orgB, "OTHER-CO", "in_transit", daysAgo(0))
  ];
  await db.insert(schema.loads).values(rows);
});

afterAll(async () => {
  await closeDb();
});

describe("Loads list paging (server)", () => {
  it("pages on the server and counts every chip in the window", async () => {
    const p = await listLoadsPage(orgA, LoadListQuery.parse({ pageSize: 10, when: "week" }), TZ, NOW);
    expect(p.items).toHaveLength(10);
    expect(p.total).toBe(32); // 30 on the road + needs a driver + finished today
    expect(p.counts.road).toBe(30);
    expect(p.counts.nodriver).toBe(1);
    expect(p.counts.delivered).toBe(1);
    expect(p.items.every((l) => l.reference !== "OTHER-CO")).toBe(true);
    const last = await listLoadsPage(orgA, LoadListQuery.parse({ pageSize: 10, page: 4, when: "week" }), TZ, NOW);
    expect(last.items).toHaveLength(2);
  });

  it("filters by chip and keeps old finished loads out of this week", async () => {
    const road = await listLoadsPage(orgA, LoadListQuery.parse({ chip: "road", pageSize: 100 }), TZ, NOW);
    expect(road.total).toBe(30);
    const week = await listLoadsPage(orgA, LoadListQuery.parse({ chip: "delivered", when: "week" }), TZ, NOW);
    expect(week.items.map((l) => l.reference)).toEqual(["DONE-TODAY"]);
    const ever = await listLoadsPage(orgA, LoadListQuery.parse({ chip: "delivered", when: "any" }), TZ, NOW);
    expect(ever.items.map((l) => l.reference).sort()).toEqual(["DONE-OLD", "DONE-TODAY"]);
  });

  it("opens on All time: with no period chosen, old finished loads are listed and exported", async () => {
    const p = await listLoadsPage(orgA, LoadListQuery.parse({ chip: "delivered" }), TZ, NOW);
    expect(p.items.map((l) => l.reference).sort()).toEqual(["DONE-OLD", "DONE-TODAY"]);
    expect(p.inWindow).toBe(33);
    const csv = await (await exportGET(new Request(`${BASE}/api/loads/export?chip=delivered`, { headers: { cookie } }))).text();
    expect(csv).toContain("DONE-OLD");
    const week = await (await exportGET(new Request(`${BASE}/api/loads/export?chip=delivered&when=week`, { headers: { cookie } }))).text();
    expect(week).not.toContain("DONE-OLD");
  });

  it("searches in the database", async () => {
    const p = await listLoadsPage(orgA, LoadListQuery.parse({ q: "needs", when: "any" }), TZ, NOW);
    expect(p.items.map((l) => l.reference)).toEqual(["NEEDS-DRIVER"]);
    const none = await listLoadsPage(orgA, LoadListQuery.parse({ q: "OTHER-CO", when: "any" }), TZ, NOW);
    expect(none.total).toBe(0);
  });

  it("exports the whole filtered view as CSV, for this company only", async () => {
    const res = await exportGET(new Request(`${BASE}/api/loads/export?chip=road`, { headers: { cookie } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const lines = (await res.text()).trim().split("\r\n");
    expect(lines).toHaveLength(31); // header + 30 loads, not just one page
    expect(lines.some((l) => l.includes("OTHER-CO"))).toBe(false);
  });

  it("writes times in the company's zone and status words, not UTC ISO (bug 6)", async () => {
    await getDb().insert(schema.loads).values(row(orgA, "APPT-1", "in_transit", daysAgo(0), { pickupAppointmentAt: new Date("2026-12-10T15:00:00Z") }));
    const res = await exportGET(new Request(`${BASE}/api/loads/export?chip=road&q=APPT-1`, { headers: { cookie } }));
    const bytes = new Uint8Array(await res.arrayBuffer());
    // UTF-8 byte order mark first, so Excel reads accents (bugs-edge E-14).
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    const [head, line] = text.trim().split("\r\n");
    // Each time with its own zone (bugs-edge E-15).
    expect(head).toContain("Pickup time,Pickup zone,Delivery,Delivery time,Delivery zone,ETA,ETA zone");
    expect(line).toContain("2026-12-10 10:00,EST,");
    expect(line).not.toMatch(/\d{4}-\d\d-\d\dT\d\d|in_transit/);
  });

  it("needs a signed-in member", async () => {
    const res = await exportGET(new Request(`${BASE}/api/loads/export`));
    expect(res.status).toBe(401);
  });
});
