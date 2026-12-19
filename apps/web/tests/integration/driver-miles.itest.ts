import "./setup-env";
import { createHash } from "node:crypto";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { getServerEnv } from "@/lib/env";
import { listPlans } from "@/lib/plans";
import { GET as reportGET } from "@/app/api/reports/driver-miles/route";
import { GET as myMilesGET } from "@/app/api/driver-app/miles/route";
import { GET as statementGET } from "@/app/api/drivers/[id]/miles/route";
import { POST as changePOST } from "@/app/api/drivers/[id]/miles/changes/route";
import { POST as closePOST } from "@/app/api/drivers/[id]/miles/periods/route";
import { POST as reopenPOST } from "@/app/api/drivers/[id]/miles/periods/[pid]/reopen/route";
import { DELETE as driverDELETE } from "@/app/api/drivers/[id]/route";
import { GET as recordGET } from "@/app/api/drivers/[id]/record/route";
import { GET as loadsGET } from "@/app/api/loads/route";

/** Driver miles: the owner's report (Reports → Driver miles) and the driver's own miles in the app. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const meta = { ipAddress: null, userAgent: null };
let orgA = "", orgB = "", orgFree = "";
let cookieA = "", cookieFree = "", cookieFM = "", cookieDisp = "", cookieB = "";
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
  await db.execute(sql`truncate road_distances, audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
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
  await createUserWithMembership({ email: "fm@miles-a.test", name: "Mike Manager", password: PASSWORD, organizationSlug: "miles-a", role: "FLEET_MANAGER" });
  await createUserWithMembership({ email: "disp@miles-a.test", name: "Dee Dispatch", password: PASSWORD, organizationSlug: "miles-a", role: "DISPATCHER" });
  await createUserWithMembership({ email: "admin@miles-b.test", name: "Other Admin", password: PASSWORD, organizationSlug: "miles-b", role: "ORG_ADMIN" });
  cookieA = await signIn("viewer@miles-a.test");
  cookieFM = await signIn("fm@miles-a.test");
  cookieDisp = await signIn("disp@miles-a.test");
  cookieB = await signIn("admin@miles-b.test");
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
  it("takes Last week and any days up to 93 (the app's ‹ › arrows); bad days fall back to this week", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-17T12:00:00Z") });
    const ask = async (qs: string) => (await (await myMilesGET(get(`/api/driver-app/miles?${qs}`, { authorization: `Bearer ${TOKEN}` }))).json()) as { range: string; days: [string, string] };
    try {
      expect((await ask("range=last_week")).days).toEqual(["2026-12-07", "2026-12-13"]);
      expect((await ask("range=week&from=2026-12-01&to=2026-12-16")).days).toEqual(["2026-12-01", "2026-12-16"]);
      // Backwards, too long, in the future or not a day: this week.
      for (const bad of ["from=2026-12-16&to=2026-12-01", "from=2026-01-01&to=2026-12-16", "from=2026-12-01&to=2027-01-31", "from=x&to=y"]) expect((await ask(`range=week&${bad}`)).days).toEqual(["2026-12-14", "2026-12-17"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

const post = (path: string, body: unknown, cookie: string) => new Request(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, cookie, "x-forwarded-for": `192.0.2.${ip++}` }, body: JSON.stringify(body) });
const p1 = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const loadId = async (reference: string) => (await getDb().select({ id: schema.loads.id }).from(schema.loads).where(sql`${schema.loads.reference} = ${reference}`))[0]!.id;
type Statement = { totals: { loaded: number; empty: number; total: number; loads: number }; closedPeriod: { id: string; live: unknown } | null; miles: { legs: { kind: string; reference: string; fromLoadId?: string; meters: number; mapMeters: number; removed: boolean; locked: boolean; change: { reason: string; by: string } | null }[] }; history: { action: string; reason: string; by: string; applies: boolean }[] };
const statement = async (r = range) => (await (await statementGET(get(`/api/drivers/${driverA}/miles?${new URLSearchParams(r)}`, { cookie: cookieA }), p1(driverA))).json()) as Statement;

describe("office changes to a driver's miles", () => {
  it("only admins and fleet managers change miles; a reason is required", async () => {
    const dec2 = await loadId("DEC-2");
    const body = { loadId: dec2, kind: "loaded", action: "set", value: "40", reason: "Yard move counted" };
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, body, cookieA), p1(driverA))).status).toBe(403);
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, body, cookieDisp), p1(driverA))).status).toBe(403);
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, { ...body, reason: "x" }, cookieFM), p1(driverA))).status).toBe(400);
  });

  it("changes one leg, shows the reason and who did it, and the driver sees it from the Office", async () => {
    const dec1 = await loadId("DEC-1");
    const dec2 = await loadId("DEC-2");
    const res = await changePOST(post(`/api/drivers/${driverA}/miles/changes`, { loadId: dec2, kind: "empty", fromLoadId: dec1, action: "set", value: "40", reason: "Drove from the yard, not from the delivery" }, cookieFM), p1(driverA));
    expect(res.status).toBe(201);
    const s = await statement();
    const leg = s.miles.legs.find((l) => l.kind === "empty" && l.reference === "DEC-2")!;
    expect(leg.meters).toBe(64_374);
    expect(leg.mapMeters).toBe(0);
    expect(leg.change!.reason).toBe("Drove from the yard, not from the delivery");
    expect(s.history[0]).toMatchObject({ action: "set", by: "Mike Manager", applies: true });
    expect(s.totals.total).toBe(s.totals.loaded + s.totals.empty);
    // "This month" is relative to today: pin the clock to Dec 17, 2026 (only Date; the database clock is unaffected).
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-17T12:00:00Z") });
    const mineRes = await myMilesGET(get("/api/driver-app/miles?range=month", { authorization: `Bearer ${TOKEN}` }));
    vi.useRealTimers();
    const mine = (await mineRes.json()) as { miles: { legs: { reference: string; kind: string; change: { by: string; reason: string } | null }[] }; changes: number };
    // "This month" (Dec 2026, the company's calendar) has DEC-2: the driver sees the change from the Office, with the reason.
    const seen = mine.miles.legs.find((l) => l.kind === "empty" && l.reference === "DEC-2")!;
    expect(seen.change).toEqual(expect.objectContaining({ by: "Office", reason: "Drove from the yard, not from the delivery" }));
    expect(mine.changes).toBe(1);
  });

  it("the same value again is refused; remove then put back changes the load count", async () => {
    const dec1 = await loadId("DEC-1");
    const dec2 = await loadId("DEC-2");
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, { loadId: dec2, kind: "empty", fromLoadId: dec1, action: "set", value: "40", reason: "same again" }, cookieFM), p1(driverA))).status).toBe(400);
    const before = (await statement()).totals.loads;
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, { loadId: dec2, kind: "loaded", action: "remove", reason: "Load was a test" }, cookieFM), p1(driverA))).status).toBe(201);
    expect((await statement()).totals.loads).toBe(before - 1);
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, { loadId: dec2, kind: "loaded", action: "restore", reason: "It was real after all" }, cookieFM), p1(driverA))).status).toBe(201);
    expect((await statement()).totals.loads).toBe(before);
  });

  it("another company's driver or load is a 404; a load that isn't this driver's trip is a 404", async () => {
    const dec2 = await loadId("DEC-2");
    const b1 = await loadId("B-1");
    expect((await changePOST(post(`/api/drivers/${driverOther}/miles/changes`, { loadId: dec2, kind: "loaded", action: "remove", reason: "nope nope" }, cookieFM), p1(driverOther))).status).toBe(404);
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, { loadId: b1, kind: "loaded", action: "remove", reason: "nope nope" }, cookieFM), p1(driverA))).status).toBe(404);
    expect((await statementGET(get(`/api/drivers/${driverA}/miles?${new URLSearchParams(range)}`, { cookie: cookieB }), p1(driverA))).status).toBe(404);
  });

  it("a period with a load still on the road can't be closed", async () => {
    const res = await closePOST(post(`/api/drivers/${driverA}/miles/periods`, { from: "2026-12-01T00:00:00Z", to: "2026-12-16T00:00:00Z" }, cookieFM), p1(driverA));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("DEC-2");
  });

  it("closing freezes the legs: no changes inside, later load edits don't move what was paid, reopening is recorded", async () => {
    const week = { from: "2026-12-01T00:00:00Z", to: "2026-12-06T00:00:00Z" };
    const res = await closePOST(post(`/api/drivers/${driverA}/miles/periods`, { ...week, note: "Paid Dec 6" }, cookieFM), p1(driverA));
    expect(res.status).toBe(201);
    const { period } = (await res.json()) as { period: { id: string } };
    // Overlapping close and a change inside are refused.
    expect((await closePOST(post(`/api/drivers/${driverA}/miles/periods`, { from: "2026-12-03T00:00:00Z", to: "2026-12-04T00:00:00Z" }, cookieFM), p1(driverA))).status).toBe(409);
    const dec1 = await loadId("DEC-1");
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, { loadId: dec1, kind: "loaded", action: "set", value: "10", reason: "should fail" }, cookieFM), p1(driverA))).status).toBe(409);
    const paid = (await statement(week)).totals.total;
    // Someone edits the load's road distance after closing: the closed statement doesn't move.
    await getDb().update(schema.loads).set({ routeDistanceM: 300_000 }).where(sql`${schema.loads.id} = ${dec1}`);
    const after = await statement(week);
    expect(after.closedPeriod!.id).toBe(period.id);
    expect(after.totals.total).toBe(paid);
    expect(after.closedPeriod!.live).not.toBeNull();
    // Reopen (reason required), twice is a 409, then changes work again.
    expect((await reopenPOST(post(`/api/drivers/${driverA}/miles/periods/${period.id}/reopen`, { reason: "ok" }, cookieFM), { params: Promise.resolve({ id: driverA, pid: period.id }) } as never)).status).toBe(400);
    expect((await reopenPOST(post(`/api/drivers/${driverA}/miles/periods/${period.id}/reopen`, { reason: "Wrong rate, redo" }, cookieFM), { params: Promise.resolve({ id: driverA, pid: period.id }) } as never)).status).toBe(200);
    expect((await reopenPOST(post(`/api/drivers/${driverA}/miles/periods/${period.id}/reopen`, { reason: "Wrong rate, redo" }, cookieFM), { params: Promise.resolve({ id: driverA, pid: period.id }) } as never)).status).toBe(409);
    expect((await changePOST(post(`/api/drivers/${driverA}/miles/changes`, { loadId: dec1, kind: "loaded", action: "set", value: "180", reason: "Agreed with driver" }, cookieFM), p1(driverA))).status).toBe(201);
    // Another driver's period id is a 404.
    expect((await reopenPOST(post(`/api/drivers/${driverB}/miles/periods/${period.id}/reopen`, { reason: "Wrong rate, redo" }, cookieFM), { params: Promise.resolve({ id: driverB, pid: period.id }) } as never)).status).toBe(404);
  });

  it("a team driver's legs are their own: changing Ann's leg leaves Bo's untouched", async () => {
    const r = (await (await reportGET(get(q({ driverId: driverB }), { cookie: cookieA }))).json()) as { drivers: { legs: { change: unknown }[] }[] };
    expect(r.drivers[0]!.legs.every((l) => l.change === null)).toBe(true);
  });

  it("the statement downloads as a PDF and a spreadsheet with the office notes", async () => {
    const csv = await statementGET(get(`/api/drivers/${driverA}/miles?${new URLSearchParams({ ...range, format: "csv" })}`, { cookie: cookieA }), p1(driverA));
    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain("Changed by office: Agreed with driver");
    const pdf = await statementGET(get(`/api/drivers/${driverA}/miles?${new URLSearchParams({ ...range, format: "pdf" })}`, { cookie: cookieA }), p1(driverA));
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
  });

  it("a driver with a miles record can't be deleted (archive keeps the record)", async () => {
    const res = await driverDELETE(new Request(`${BASE}/api/drivers/${driverA}`, { method: "DELETE", headers: { origin: BASE, cookie: cookieFM, "x-forwarded-for": `192.0.2.${ip++}` } }), p1(driverA));
    expect(res.status).toBe(409);
  });
});

describe("road miles and places on the statement (owner 2026-12-18)", () => {
  it("each trip shows where it starts and ends; empty miles get the road route in the background", async () => {
    const realFetch = globalThis.fetch;
    let asked = 0;
    process.env.RIO_GEOAPIFY_KEY = "test-key";
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith("https://api.geoapify.com/v1/routing")) return realFetch(input, init);
      asked++;
      return new Response(JSON.stringify({ results: [{ distance: 123_456 }] }), { status: 200 });
    });
    try {
      type Leg = { kind: string; estimated: boolean; from: string | null; to: string | null; stops?: number; mapMeters: number };
      const legs = async () => (await statement()).miles.legs as unknown as Leg[];
      const first = await legs();
      expect(first.every((l) => typeof l.from === "string" && typeof l.to === "string")).toBe(true);
      expect(first.find((l) => l.kind === "loaded")!.stops).toBeTypeOf("number");
      // The first view starts the empty-miles routes; the next view shows them.
      for (let i = 0; i < 50 && (await getDb().select().from(schema.roadDistances)).length === 0; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 1500));
      const empty = (await legs()).filter((l) => l.kind === "empty" && l.mapMeters > 0);
      expect(empty.length).toBeGreaterThan(0);
      expect(empty.every((l) => !l.estimated && l.mapMeters === 123_456)).toBe(true);
      const before = asked;
      await legs();
      expect(asked).toBe(before); // cached: no new routing calls
      const csv = await (await statementGET(get(`/api/drivers/${driverA}/miles?${new URLSearchParams({ ...range, format: "csv" })}`, { cookie: cookieA }), p1(driverA))).text();
      expect(csv.split("\n")[0]).toContain("From");
    } finally {
      vi.unstubAllGlobals();
      delete process.env.RIO_GEOAPIFY_KEY;
    }
  });
});

describe("a driver's whole load history for the phone (owner 2026-12-19)", () => {
  it("?loads=N returns up to N loads and the total; default 30; other company 404", async () => {
    const all = (await (await recordGET(get(`/api/drivers/${driverA}/record`, { cookie: cookieA }), p1(driverA))).json()) as { loads: { reference: string }[]; loadsTotal: number };
    expect(all.loadsTotal).toBeGreaterThan(2);
    expect(all.loads.length).toBe(Math.min(all.loadsTotal, 30));
    const two = (await (await recordGET(get(`/api/drivers/${driverA}/record?loads=2`, { cookie: cookieA }), p1(driverA))).json()) as { loads: unknown[]; loadsTotal: number };
    expect(two.loads).toHaveLength(2);
    expect(two.loadsTotal).toBe(all.loadsTotal);
    const bad = (await (await recordGET(get(`/api/drivers/${driverA}/record?loads=abc`, { cookie: cookieA }), p1(driverA))).json()) as { loads: unknown[] };
    expect(bad.loads.length).toBe(all.loads.length);
    expect((await recordGET(get(`/api/drivers/${driverA}/record?loads=500`, { cookie: cookieB }), p1(driverA))).status).toBe(404);
  });
});

describe("loads list in pages for the app (2026-12-20)", () => {
  it("?limit and ?offset page newest first with the total; another company sees only its own", async () => {
    type Page = { loads: { id: string }[]; total: number; offset: number };
    const p1 = (await (await loadsGET(get(`/api/loads?filter=all&limit=2`, { cookie: cookieA }))).json()) as Page;
    expect(p1.loads).toHaveLength(2);
    expect(p1.total).toBeGreaterThan(2);
    const p2 = (await (await loadsGET(get(`/api/loads?filter=all&limit=2&offset=2`, { cookie: cookieA }))).json()) as Page;
    expect(p2.offset).toBe(2);
    expect(p2.loads.map((l) => l.id).some((id) => p1.loads.some((x) => x.id === id))).toBe(false);
    const whole = (await (await loadsGET(get(`/api/loads?filter=all`, { cookie: cookieA }))).json()) as { loads: unknown[]; total?: number };
    expect(whole.total).toBeUndefined();
    expect(whole.loads.length).toBe(p1.total);
    const other = (await (await loadsGET(get(`/api/loads?filter=all&limit=50`, { cookie: cookieB }))).json()) as Page;
    expect(other.total).toBe(other.loads.length);
    expect(other.loads.some((l) => p1.loads.some((x) => x.id === l.id))).toBe(false);
    expect((await loadsGET(get(`/api/loads?filter=all&limit=2`, { cookie: cookieFree }))).status).toBe(403);
  });
});
