import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { resolveTenantContext } from "@/lib/authz";
import { createCustomer } from "@/lib/customers";
import { getCarrierStats, getLoadActivity, getLoadDashboard } from "@/lib/load-dashboard";
import { setCustomerStatus } from "@/lib/organization-status";
import { getPlatformPlanStats } from "@/lib/platform-plans";
import { listPlans, organizationPlanAccess, periodOf, recordTrackerMonths, setCustomerPlan, updatePlan, usageStatement, loadAllowanceNotice } from "@/lib/plans";
import { GET as vehiclesGET, POST as vehiclesPOST } from "@/app/api/vehicles/route";
import { GET as planGET } from "@/app/api/plan/route";
import { POST as createLoadPOST } from "@/app/api/loads/route";
import { DELETE as loadDELETE, PATCH as loadPATCH } from "@/app/api/loads/[id]/route";
import { POST as statusPOST } from "@/app/api/loads/[id]/status/route";
import { driverPhone } from "./driver-app-client";
import { GET as billingCsvGET } from "@/app/api/admin/billing/route";
import { POST as customerPlanPOST } from "@/app/api/admin/customers/[id]/plan/route";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
let ipN = 1;
const meta = { ipAddress: null, userAgent: null };

const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: null, address: "1 Rue Notre-Dame, Montreal, QC", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };
const newLoad = (reference: string) => ({ reference, driverName: "Sam", driverPhone: "(416) 555-0123", pickup: PICKUP, delivery: DELIVERY });

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.9.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });

let platformId = "";
let brokerId = "";
let brokerAdminId = "";
const planIds: Record<string, string> = {};

async function createLoad(who: string, reference: string) {
  const res = await createLoadPOST(req("POST", "/api/loads", who, newLoad(reference)));
  expect(res.status).toBe(201);
  const json = (await res.json()) as { id: string; driverLink: string };
  // The driver's phone signs in to the RIO GPS app with the first app link it gets.
  if (!phone.signedIn && json.driverLink.includes("?t=")) await phone.signIn(json.driverLink);
  return { id: json.id, token: json.id };
}
const phone = driverPhone();
/** The driver accepts the load in the app. */
const accept = (loadId: string) => phone.answer(loadId, "accept");

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, billable_loads, billable_trackers restart identity cascade`);
  for (const pl of await listPlans()) planIds[pl.name] = pl.id;
  const [pf] = await db.insert(schema.users).values({ email: "root@rio.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  platformId = pf!.id;
  // A broker on the Loads Starter plan, created through the console path.
  const created = await createCustomer(platformId, { name: "Northbound Brokerage", slug: "northbound", timeZone: "America/Toronto", unitSystem: "metric", planId: planIds["Loads Starter"], admin: { email: "owner@northbound.test", name: "Owner" } }, meta);
  brokerId = created.organizationId;
  await createUserWithMembership({ email: "dispatch@northbound.test", name: "Dispatch", password: PASSWORD, organizationSlug: "northbound", role: "DISPATCHER" });
  const [owner] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, "owner@northbound.test"));
  brokerAdminId = owner!.id;
  cookies.dispatch = await signIn("dispatch@northbound.test");
  await createUserWithMembership({ email: "viewer@northbound.test", name: "Viewer", password: PASSWORD, organizationSlug: "northbound", role: "VIEWER" });
  cookies.viewer = await signIn("viewer@northbound.test");
  await createUserWithMembership({ email: "root2@rio.test", name: "Root Two", password: PASSWORD, organizationSlug: "northbound", role: "VIEWER" });
  await db.update(schema.users).set({ isSuperAdmin: true }).where(eq(schema.users.email, "root2@rio.test"));
  cookies.root = await signIn("root2@rio.test");
});
afterAll(async () => {
  await closeDb();
});

describe("plans: what a customer can use", () => {
  it("GET /api/plan says what the caller may do, so the phone app hides what a role can't use", async () => {
    const perms = async (who: string) => ((await (await planGET(req("GET", "/api/plan", who))).json()) as { permissions: string[] }).permissions;
    const dispatch = await perms("dispatch");
    expect(dispatch).toContain("loads.write");
    const viewer = await perms("viewer");
    expect(viewer).toContain("loads.read");
    expect(viewer).not.toContain("loads.write");
    // Loads Starter has no GPS module: fleet permissions are not granted to anyone.
    expect(dispatch).not.toContain("vehicles.update");
  });

  it("a new customer starts on the chosen plan; the request context carries its modules", async () => {
    const ctx = await resolveTenantContext({ userId: brokerAdminId, isSuperAdmin: false, activeOrganizationId: null } as never);
    expect(ctx.modules).toEqual(["loads"]);
    expect((await listPlans()).find((x) => x.name === "Loads Starter")!.customers).toBe(1);
  });

  it("Loads-only: fleet APIs answer 403, loads work, and a load can't be tracked by an own vehicle", async () => {
    const fleet = await vehiclesGET(req("GET", "/api/vehicles", "dispatch"));
    expect(fleet.status).toBe(403);
    // The role may read vehicles; the plan has no GPS module: say so (bugs-matrix R-1), not "no access".
    expect(((await fleet.json()) as { error: { code: string; message: string; details: unknown } }).error).toMatchObject({ code: "FEATURE_LOCKED", message: expect.stringMatching(/plan/), details: { feature: "gps" } });
    // A role without the permission still gets the plain 403 (the plan has nothing to do with it).
    const viewer = await vehiclesPOST(req("POST", "/api/vehicles", "viewer", { name: "T1" }));
    expect(((await viewer.json()) as { error: { code: string } }).error.code).toBe("FORBIDDEN");
    const res = await createLoadPOST(req("POST", "/api/loads", "dispatch", { ...newLoad("V-1"), trackingMode: "vehicle", vehicleId: "00000000-0000-4000-8000-000000000000", driverPhone: null }));
    expect([400, 403, 422]).toContain(res.status);
    expect(JSON.stringify(await res.json())).toMatch(/GPS plan/);
  });
});

describe("plans: counting loads fairly", () => {
  it("a load counts once when tracking starts; untracked and cancelled loads are free; deleting doesn't uncount", async () => {
    const a = await createLoad("dispatch", "L-1");
    const b = await createLoad("dispatch", "L-2");
    const period = periodOf(new Date(), "America/Toronto");
    const used = async () => (await usageStatement(period, brokerId))[0]!.loadsUsed;
    expect(await used()).toBe(0); // created, not tracking yet

    expect((await accept(a.token)).status).toBe(200);
    expect((await accept(a.token)).status).toBe(200); // accepting again (or resuming) doesn't count twice
    expect(await used()).toBe(1);

    // Never tracked, then cancelled: free.
    expect((await statusPOST(req("POST", `/api/loads/${b.id}/status`, "dispatch", { action: "cancel" }), p(b.id))).status).toBeLessThan(300);
    expect(await used()).toBe(1);

    // Tracked: it can't be deleted any more (409), only cancelled and archived; it stays counted in the month it was used.
    expect((await loadDELETE(req("DELETE", `/api/loads/${a.id}`, "dispatch"), p(a.id))).status).toBe(409);
    expect((await statusPOST(req("POST", `/api/loads/${a.id}/status`, "dispatch", { action: "cancel" }), p(a.id))).status).toBeLessThan(300);
    expect((await statusPOST(req("POST", `/api/loads/${a.id}/status`, "dispatch", { action: "archive" }), p(a.id))).status).toBeLessThan(300);
    expect(await used()).toBe(1);
  });

  it("after pickup the pickup can't be moved (a new shipment is a new load)", async () => {
    const c = await createLoad("dispatch", "L-3");
    await accept(c.token);
    await getDb().update(schema.loads).set({ status: "in_transit" }).where(eq(schema.loads.id, c.id));
    const res = await loadPATCH(req("PATCH", `/api/loads/${c.id}`, "dispatch", { pickup: { ...PICKUP, address: "Somewhere else", latitude: 44, longitude: -79 } }), p(c.id));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toMatch(/new load/);
  });

  it("a plan with a hard monthly load limit warns with loads created, not the billing allowance", async () => {
    const [sub] = await getDb().select({ limits: schema.subscriptions.limits }).from(schema.subscriptions).where(eq(schema.subscriptions.organizationId, brokerId));
    const rows = (await getDb().execute<{ n: number }>(sql`select count(*)::int as n from loads where organization_id = ${brokerId}`)) as unknown as { n: number }[];
    const n = rows[0]!.n;
    await getDb().update(schema.subscriptions).set({ limits: { ...(sub?.limits as object), loadsPerMonth: n } }).where(eq(schema.subscriptions.organizationId, brokerId));
    expect(await loadAllowanceNotice(brokerId)).toMatchObject({ used: n, included: n, level: "over", hard: true });
    await getDb().update(schema.subscriptions).set({ limits: sub?.limits ?? {} }).where(eq(schema.subscriptions.organizationId, brokerId));
  });

  it("over the allowance work continues, extra loads are billed, and the Loads page warns", async () => {
    // Custom terms for this customer: 2 included loads, $2.00 per extra, $49 a month.
    await setCustomerPlan(platformId, brokerId, { planId: planIds["Loads Starter"]!, modules: ["loads"], includedLoads: 2, extraLoad: 200, monthlyFee: 4900, perTracker: 0, note: "trial" }, meta);
    expect(await loadAllowanceNotice(brokerId)).toMatchObject({ used: 2, included: 2, level: "over" });
    const d = await createLoad("dispatch", "L-4");
    expect((await accept(d.token)).status).toBe(200);
    const [line] = await usageStatement(periodOf(new Date(), "America/Toronto"), brokerId);
    expect(line).toMatchObject({ loadsUsed: 3, extraLoads: 1, amounts: { monthlyFeeCents: 4900, extraLoadsCents: 200, totalCents: 5100 } });
    expect(line!.plan).toMatchObject({ planName: "Loads Starter", includedLoads: 2 });
  });

  it("editing a catalog plan never changes an existing customer's price", async () => {
    await updatePlan(platformId, planIds["Loads Starter"]!, { name: "Loads Starter", modules: ["loads"], includedLoads: 50, extraLoad: 999, monthlyFee: 99_900, perTracker: 0, active: true, lockedFeatures: [], limits: {}, visibility: "offered" as const }, meta);
    const [line] = await usageStatement(periodOf(new Date(), "America/Toronto"), brokerId);
    expect(line!.plan).toMatchObject({ includedLoads: 2, extraLoadCents: 200, monthlyFeeCents: 4900 });
  });
});

describe("plans: trackers and switching plans", () => {
  it("adding GPS opens the fleet pages; a tracker counts once per month", async () => {
    const res = await customerPlanPOST(req("POST", `/api/admin/customers/${brokerId}/plan`, "root", { planId: planIds["GPS + Loads"], modules: ["gps", "loads"], includedLoads: 2, extraLoad: 2, monthlyFee: 49, perTracker: 19.99 }), p(brokerId));
    expect(res.status).toBe(204);
    expect((await vehiclesGET(req("GET", "/api/vehicles", "dispatch"))).status).toBe(200);
    // Only platform admins can change plans.
    expect((await customerPlanPOST(req("POST", `/api/admin/customers/${brokerId}/plan`, "dispatch", { planId: planIds["GPS"], modules: ["gps"], includedLoads: 0, extraLoad: 0, monthlyFee: 0, perTracker: 0 }), p(brokerId))).status).toBe(403);

    const db = getDb();
    const [prov] = await db.select().from(schema.gpsProviders).where(eq(schema.gpsProviders.organizationId, brokerId));
    await db.insert(schema.gpsDevices).values({ organizationId: brokerId, providerId: prov!.id, externalDeviceId: "864361078566115", imei: "864361078566115" });
    expect(await recordTrackerMonths()).toBe(1);
    expect(await recordTrackerMonths()).toBe(0);
    const [line] = await usageStatement(periodOf(new Date(), "America/Toronto"), brokerId);
    expect(line).toMatchObject({ trackers: 1, amounts: { trackersCents: 1999, monthlyFeeCents: 4900, extraLoadsCents: 200, totalCents: 4900 + 1999 + 200 } });
  });

  it("the statement CSV is for platform admins only", async () => {
    const month = periodOf(new Date(), "America/Toronto");
    expect((await billingCsvGET(req("GET", `/api/admin/billing?month=${month}`, "dispatch"))).status).toBe(403);
    const res = await billingCsvGET(req("GET", `/api/admin/billing?month=${month}`, "root"));
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv.split("\n")[0]).toContain("loads_included");
    expect(csv).toContain("Northbound Brokerage");
  });

  it("the Loads dashboard counts active loads by stage, with the same attention rules as the Loads list", async () => {
    const d = await getLoadDashboard(brokerId, "America/Toronto", new Date());
    // L-3 (in transit) and L-4 (heading to pickup) are active; L-1 was cancelled and archived, L-2 cancelled.
    expect(d.active).toBe(2);
    expect(d.counts).toMatchObject({ inTransit: 1, toPickup: 1, waiting: 0, atDelivery: 0 });
    expect(d.delivered).toHaveLength(14);
    expect(d.loads.map((l) => l.reference).sort()).toEqual(["L-3", "L-4"]);
  });

  it("the broker dashboard groups recent loads by carrier and lists the latest load events", async () => {
    const carriers = await getCarrierStats(brokerId, new Date());
    // Cancelled loads are left out; every other load created in the last 30 days counts.
    expect(carriers.reduce((a, c) => a + c.loads, 0)).toBeGreaterThanOrEqual(2);
    expect(carriers.every((c) => c.pods <= c.delivered && c.onTime <= c.withAppointment)).toBe(true);
    const activity = await getLoadActivity(brokerId, 5);
    expect(activity.length).toBeGreaterThan(0);
    expect(activity.length).toBeLessThanOrEqual(5);
    expect(activity.every((a) => a.type !== "updated" && a.reference)).toBe(true);
    expect([...activity].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))).toEqual(activity);
    // Tenant scoped: another organization sees none of it.
    expect(await getLoadActivity(platformId, 5)).toEqual([]);
  });

  it("archived customers are never billed (and leave the CSV)", async () => {
    await setCustomerStatus(platformId, brokerId, { status: "archived", reason: "test customer" }, meta);
    const month = periodOf(new Date(), "America/Toronto");
    const [line] = await usageStatement(month, brokerId);
    expect(line).toMatchObject({ billed: false, amounts: { totalCents: 0 } });
    expect(await (await billingCsvGET(req("GET", `/api/admin/billing?month=${month}`, "root"))).text()).not.toContain("Northbound Brokerage");
    expect((await listPlans()).some((p) => p.name === "Free (internal & testing)" && p.monthlyFeeCents === 0)).toBe(true);
  });
});

describe("plans: side menu per plan", () => {
  it("a plan's menu (carrier / broker / full) is saved and reaches the customer", async () => {
    const base = { name: "Loads Starter", modules: ["loads"] as ("loads" | "gps")[], includedLoads: 50, extraLoad: 999, monthlyFee: 99_900, perTracker: 0, active: true, lockedFeatures: [], limits: {}, visibility: "offered" as const };
    await updatePlan(platformId, planIds["Loads Starter"]!, { ...base, menu: "broker" }, meta);
    const plan = (await listPlans()).find((x) => x.name === "Loads Starter")!;
    expect(plan.menu).toBe("broker");
    expect(plan.loadsInMenu).toBe(true);
    // A customer on the plan gets its menu.
    const [sub] = await getDb().select({ planId: schema.subscriptions.planId }).from(schema.subscriptions).where(sql`${schema.subscriptions.organizationId} = ${brokerId} and ${schema.subscriptions.endedAt} is null`);
    const onPlan = (await listPlans()).find((x) => x.id === sub!.planId)!;
    await updatePlan(platformId, onPlan.id, { name: onPlan.name, modules: onPlan.modules, includedLoads: onPlan.includedLoads, extraLoad: onPlan.extraLoadCents, monthlyFee: onPlan.monthlyFeeCents, perTracker: onPlan.perTrackerCents, active: onPlan.active, lockedFeatures: onPlan.lockedFeatures, limits: onPlan.limits, visibility: onPlan.visibility, menu: "broker" }, meta);
    expect((await organizationPlanAccess(brokerId))!.menu).toBe("broker");
    // The older switch still works: Loads off the menu = the carrier menu.
    await updatePlan(platformId, planIds["Loads Starter"]!, { ...base, loadsInMenu: false }, meta);
    expect((await listPlans()).find((x) => x.name === "Loads Starter")!.menu).toBe("carrier");
    // Saving without either keeps what was there.
    await updatePlan(platformId, planIds["Loads Starter"]!, { ...base, menu: "full" }, meta);
    await updatePlan(platformId, planIds["Loads Starter"]!, base, meta);
    expect((await listPlans()).find((x) => x.name === "Loads Starter")!.menu).toBe("full");
  });

  it("a plan's menu layout (Top / More / Off) is saved, kept by saves without it, and reaches the customer", async () => {
    const base = { name: "Loads Starter", modules: ["loads"] as ("loads" | "gps")[], includedLoads: 50, extraLoad: 999, monthlyFee: 99_900, perTracker: 0, active: true, lockedFeatures: [], limits: {}, visibility: "offered" as const };
    await updatePlan(platformId, planIds["Loads Starter"]!, { ...base, menu: "broker", menuLayout: { reports: "top", settings: "off", vehicles: "off" } }, meta);
    let plan = (await listPlans()).find((x) => x.name === "Loads Starter")!;
    // Settings can't be turned off: it falls back to More. The rest come from the broker defaults.
    expect(plan.menuLayout).toMatchObject({ reports: "top", settings: "more", vehicles: "off", loads: "top", loads_map: "top", drivers_loads: "off" });
    // A save from the cards (no layout) keeps it.
    await updatePlan(platformId, planIds["Loads Starter"]!, { ...base, menu: "broker" }, meta);
    plan = (await listPlans()).find((x) => x.name === "Loads Starter")!;
    expect(plan.menuLayout.reports).toBe("top");
    // The customer on the plan gets it.
    const [sub] = await getDb().select({ planId: schema.subscriptions.planId }).from(schema.subscriptions).where(sql`${schema.subscriptions.organizationId} = ${brokerId} and ${schema.subscriptions.endedAt} is null`);
    const onPlan = (await listPlans()).find((x) => x.id === sub!.planId)!;
    await updatePlan(platformId, onPlan.id, { name: onPlan.name, modules: onPlan.modules, includedLoads: onPlan.includedLoads, extraLoad: onPlan.extraLoadCents, monthlyFee: onPlan.monthlyFeeCents, perTracker: onPlan.perTrackerCents, active: onPlan.active, lockedFeatures: onPlan.lockedFeatures, limits: onPlan.limits, visibility: onPlan.visibility, menu: "broker", menuLayout: { trip_history: "more" } }, meta);
    expect((await organizationPlanAccess(brokerId))!.menuLayout.trip_history).toBe("more");
  });
});

describe("platform overview: plans and customers", () => {
  it("counts customers per plan, lists each customer with its plan, and 14 days of trackers", async () => {
    // Northbound was archived above; a current customer, and the hidden drivers company (never counted).
    await createCustomer(platformId, { name: "Lakeshore Carriers", slug: "lakeshore", timeZone: "America/Toronto", unitSystem: "metric", planId: planIds["Loads Starter"], admin: { email: "owner@lakeshore.test", name: "Owner" } }, meta);
    const stats = await getPlatformPlanStats(300);
    expect(stats.customers.map((c) => c.name)).toContain("Lakeshore Carriers");
    expect(stats.customers.map((c) => c.name)).not.toContain("RIO GPS drivers");
    expect(stats.byPlan.reduce((t, p) => t + p.customers, 0)).toBe(stats.customers.length);
    expect(stats.trackerDays).toHaveLength(14);
    expect(stats.signups7d).toBeGreaterThanOrEqual(1);
  });
  it("a plan change reaches companies already on it only when asked (Plans & trial)", async () => {
    const [sub] = await getDb().select({ planId: schema.subscriptions.planId }).from(schema.subscriptions).where(sql`${schema.subscriptions.organizationId} = ${brokerId} and ${schema.subscriptions.endedAt} is null`);
    const onPlan = (await listPlans()).find((x) => x.id === sub!.planId)!;
    const base = { name: onPlan.name, modules: onPlan.modules, includedLoads: onPlan.includedLoads, extraLoad: onPlan.extraLoadCents, monthlyFee: onPlan.monthlyFeeCents, perTracker: onPlan.perTrackerCents, active: onPlan.active, visibility: onPlan.visibility };
    const before = (await organizationPlanAccess(brokerId))!;
    await updatePlan(platformId, onPlan.id, { ...base, lockedFeatures: [...onPlan.lockedFeatures, "reports"], limits: { ...onPlan.limits, historyDays: 45 } }, meta);
    expect((await organizationPlanAccess(brokerId))!.limits.historyDays).toBe(before.limits.historyDays);
    await updatePlan(platformId, onPlan.id, { ...base, lockedFeatures: [...onPlan.lockedFeatures, "reports"], limits: { ...onPlan.limits, historyDays: 45 }, showPrice: true, applyToCustomers: true }, meta);
    const after = (await organizationPlanAccess(brokerId))!;
    expect(after.limits.historyDays).toBe(45);
    expect(after.lockedFeatures).toContain("reports");
    expect((await listPlans()).find((x) => x.id === onPlan.id)!.showPrice).toBe(true);
    // Put it back for the other tests.
    await updatePlan(platformId, onPlan.id, { ...base, lockedFeatures: onPlan.lockedFeatures, limits: onPlan.limits, showPrice: false, applyToCustomers: true }, meta);
  });
});
