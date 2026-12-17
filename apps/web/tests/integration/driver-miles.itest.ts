import "./setup-env";
import { createHash } from "node:crypto";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { getServerEnv } from "@/lib/env";
import { listPlans } from "@/lib/plans";
import { GET as reportGET } from "@/app/api/reports/driver-miles/route";
import { GET as myMilesGET } from "@/app/api/driver-app/miles/route";

/** Driver miles: the owner's report (Reports → Driver miles) and the driver's own miles in the app. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const meta = { ipAddress: null, userAgent: null };
let orgA = "", orgB = "", orgFree = "";
let cookieA = "", cookieFree = "";
let driverA = "", driverB = "", driverOther = "";
const TOKEN = "miles-test-driver-token";
let ip = 10;

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `192.0.2.${ip++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const get = (path: string, h: Record<string, string>) => new Request(`${BASE}${path}`, { headers: { ...h, "x-forwarded-for": `192.0.2.${ip++}` } });
const range = { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z" };
const q = (extra: Record<string, string> = {}) => `/api/reports/driver-miles?${new URLSearchParams({ ...range, ...extra })}`;

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const plans = await listPlans();
  const plan = (n: string) => plans.find((p) => p.name === n)!.id;
  const [root] = await db.insert(schema.users).values({ email: "root@miles.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  const mk = async (slug: string, planId: string) => (await createCustomer(root!.id, { name: slug, slug, timeZone: "America/Toronto", unitSystem: "imperial", planId, admin: { email: `first@${slug}.test`, name: slug } }, meta)).organizationId;
  orgA = await mk("miles-a", plan("RIO Fleet"));
  orgB = await mk("miles-b", plan("RIO Fleet"));
  orgFree = await mk("miles-free", plan("Free Basic"));
  await createUserWithMembership({ email: "viewer@miles-a.test", name: "Viewer", password: PASSWORD, organizationSlug: "miles-a", role: "VIEWER" });
  // A company whose plan has no loads.
  await db.execute(sql`update subscriptions set locked_features = array['loads'] where organization_id = ${orgFree}`);
  await createUserWithMembership({ email: "admin@miles-free.test", name: "Free", password: PASSWORD, organizationSlug: "miles-free", role: "ORG_ADMIN" });
  cookieA = await signIn("viewer@miles-a.test");
  cookieFree = await signIn("admin@miles-free.test");

  const [a, b] = await db.insert(schema.drivers).values([
    { organizationId: orgA, name: "Ann Lead", phone: "+14165550101" },
    { organizationId: orgA, name: "Bo Team", phone: "+14165550102" }
  ]).returning();
  driverA = a!.id;
  driverB = b!.id;
  const [o] = await db.insert(schema.drivers).values({ organizationId: orgB, name: "Other Co Driver", phone: "+14165550109" }).returning();
  driverOther = o!.id;
  const L = (reference: string, status: "delivered" | "cancelled" | "in_transit", startAt: string, p: number, d: number, extra: Partial<typeof schema.loads.$inferInsert> = {}) => ({
    organizationId: orgA, reference, status, trackingMode: "phone" as const, driverPhone: "+14165550101", pickupAddress: "P", pickupLat: p, pickupLon: -90, deliveryAddress: "D", deliveryLat: d, deliveryLon: -90,
    driverTokenHash: `miles-${reference}`, pickupAppointmentAt: new Date(startAt), ...extra
  });
  await db.insert(schema.loads).values([
    // Before the range: starts the first empty leg.
    L("NOV-1", "delivered", "2026-11-25T10:00:00Z", 30, 31),
    // Road distance known: 200 km. Team load: Bo drives it too.
    L("DEC-1", "delivered", "2026-12-03T10:00:00Z", 32, 33, { routeDistanceM: 200_000, coDriverPhone: "+14165550102" }),
    L("DEC-X", "cancelled", "2026-12-05T10:00:00Z", 40, 41),
    L("DEC-2", "in_transit", "2026-12-08T10:00:00Z", 33, 35),
    // Another company's load on the same number never counts here.
    { ...L("B-1", "delivered", "2026-12-04T10:00:00Z", 50, 51), organizationId: orgB }
  ]);
  const hash = createHash("sha256").update(`${getServerEnv().AUTH_SECRET}:driver-app:${TOKEN}`).digest("hex");
  await db.insert(schema.driverAppSessions).values({ organizationId: orgA, driverId: driverA, tokenHash: hash });
});
afterAll(async () => {
  await closeDb();
});

describe("GET /api/reports/driver-miles", () => {
  it("gives loaded and empty miles per driver, team drivers full miles, cancelled loads nothing", async () => {
    const res = await reportGET(get(q(), { cookie: cookieA }));
    expect(res.status).toBe(200);
    const r = (await res.json()) as { drivers: { driverId: string; loads: number; loadedM: number; emptyM: number; legs: { kind: string; reference: string; fromReference?: string }[] }[]; totals: { loads: number } };
    const ann = r.drivers.find((d) => d.driverId === driverA)!;
    expect(ann.loads).toBe(2);
    expect(ann.legs.map((l) => `${l.kind}:${l.reference}:${l.fromReference ?? ""}`)).toEqual(["empty:DEC-1:NOV-1", "loaded:DEC-1:", "empty:DEC-2:DEC-1", "loaded:DEC-2:"]);
    expect(ann.legs.find((l) => l.reference === "DEC-1" && l.kind === "loaded")).toMatchObject({ meters: 200_000, estimated: false });
    // DEC-1 delivered at 33, DEC-2 picks up at 33: no empty miles between them.
    expect(ann.legs.find((l) => l.reference === "DEC-2" && l.kind === "empty")).toMatchObject({ meters: 0 });
    const bo = r.drivers.find((d) => d.driverId === driverB)!;
    expect(bo.loads).toBe(1);
    expect(bo.loadedM).toBe(200_000);
    expect(r.drivers.some((d) => d.driverId === driverOther)).toBe(false);
  });

  it("one driver, as a spreadsheet and as a PDF", async () => {
    const one = (await (await reportGET(get(q({ driverId: driverB }), { cookie: cookieA }))).json()) as { drivers: { driverId: string }[] };
    expect(one.drivers.map((d) => d.driverId)).toEqual([driverB]);
    const csv = await reportGET(get(q({ format: "csv" }), { cookie: cookieA }));
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const text = await csv.text();
    expect(text).toContain("Ann Lead");
    expect(text).toContain("All drivers");
    const pdf = await reportGET(get(q({ format: "pdf" }), { cookie: cookieA }));
    expect(pdf.status).toBe(200);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
  });

  it("another company's driver is a 404, no sign-in is a 401, bad dates are a 400", async () => {
    expect((await reportGET(get(q({ driverId: driverOther }), { cookie: cookieA }))).status).toBe(404);
    expect((await reportGET(get(q(), {}))).status).toBe(401);
    expect((await reportGET(get(`/api/reports/driver-miles?from=${range.to}&to=${range.from}`, { cookie: cookieA }))).status).toBe(400);
  });

  it("a plan without loads answers FEATURE_LOCKED", async () => {
    const res = await reportGET(get(q(), { cookie: cookieFree }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("FEATURE_LOCKED");
  });
});

describe("GET /api/driver-app/miles", () => {
  it("gives the signed-in driver only their own miles", async () => {
    const res = await myMilesGET(get("/api/driver-app/miles?range=last_month", { authorization: `Bearer ${TOKEN}` }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { range: string; miles: { loads: number } };
    expect(body.range).toBe("last_month");
    expect(typeof body.miles.loads).toBe("number");
  });
  it("needs a sign-in", async () => {
    expect((await myMilesGET(get("/api/driver-app/miles", {}))).status).toBe(401);
  });
});
