import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { POST as createLoadPOST } from "@/app/api/loads/route";
import { GET as routeGET, POST as routePOST } from "@/app/api/loads/[id]/truck-route/route";
import { DELETE as profileDELETE, GET as profileGET, PUT as profilePUT } from "@/app/api/vehicles/[id]/truck-profile/route";
import { GET as configGET } from "@/app/api/maps/config/route";
import { clearMapsSettingsCache } from "@/lib/maps-settings";
import { planTruckRoute, purgeOldTruckRoutes } from "@/lib/truck-routes";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
let ipN = 1;
const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: null, address: "1 Rue Notre-Dame, Montreal, QC", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.11.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });

/** A fake HERE answer: Toronto → Montreal, 541 km, one restriction notice. */
let hereCalls = 0;
let lastUrl = "";
const fakeHere: typeof fetch = async (url) => {
  hereCalls++;
  lastUrl = String(url);
  return new Response(JSON.stringify({ routes: [{ sections: [{ polyline: "BFoz5xJ67i1B1B7PzIhaxL7Y", summary: { length: 541_000, duration: 19_800 }, notices: [{ code: "violatedVehicleRestriction", severity: "critical" }] }] }] }), { status: 200 });
};

let orgA = "";
let loadId = "";
let vehicleId = "";
let ctxA = { userId: "", organizationId: "", role: "DISPATCHER" as const, isSuperAdmin: false };

beforeAll(async () => {
  process.env.RIO_HERE_KEY = "test-here-key";
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, platform_settings restart identity cascade`);
  clearMapsSettingsCache();
  const [a] = await db.insert(schema.organizations).values([{ name: "Truck A", slug: "truck-a" }, { name: "Truck B", slug: "truck-b" }]).returning();
  orgA = a!.id;
  const mk = (email: string, slug: string, role: "ORG_ADMIN" | "DISPATCHER" | "VIEWER") => createUserWithMembership({ email, name: email.split("@")[0]!, password: PASSWORD, organizationSlug: slug, role });
  await mk("admin@ta.test", "truck-a", "ORG_ADMIN");
  await mk("viewer@ta.test", "truck-a", "VIEWER");
  await mk("admin@tb.test", "truck-b", "ORG_ADMIN");
  for (const [k, e] of [["admin", "admin@ta.test"], ["viewer", "viewer@ta.test"], ["bob", "admin@tb.test"]] as const) cookies[k] = await signIn(e);
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "admin@ta.test"));
  ctxA = { userId: u!.id, organizationId: orgA, role: "ORG_ADMIN" as never, isSuperAdmin: false };
  const [v] = await db.insert(schema.vehicles).values({ organizationId: orgA, name: "Truck 12" }).returning();
  vehicleId = v!.id;
  const res = await createLoadPOST(req("POST", "/api/loads", "admin", { reference: "T-1", carrierName: "Fast Freight", driverName: "Sam", driverPhone: "(416) 555-0177", sendInvite: false, pickup: PICKUP, delivery: DELIVERY }));
  expect(res.status).toBe(201);
  loadId = ((await res.json()) as { id: string }).id;
});
afterAll(async () => {
  delete process.env.RIO_HERE_KEY;
  await closeDb();
});

describe("truck routes", () => {
  it("is on for every company by default and says so to the apps", async () => {
    const c = (await (await configGET(req("GET", "/api/maps/config", "admin"))).json()) as { truckRouting: boolean; mapPackage: string };
    expect(c).toMatchObject({ truckRouting: true, mapPackage: "standard" });
  });

  it("plans with the standard rig, keeps it, and plans again only when asked", async () => {
    const r = await planTruckRoute(ctxA as never, loadId, {}, undefined, fakeHere);
    expect(r).toMatchObject({ distanceM: 541_000, durationS: 19_800, profileFrom: "standard" });
    expect(r.warnings).toHaveLength(1);
    expect(lastUrl).toContain("transportMode=truck");
    expect(lastUrl).toContain("vehicle%5Bheight%5D=411");
    await planTruckRoute(ctxA as never, loadId, {}, undefined, fakeHere);
    expect(hereCalls).toBe(1);
    await planTruckRoute(ctxA as never, loadId, { fresh: true }, undefined, fakeHere);
    expect(hereCalls).toBe(2);
    // The load's own miles are not replaced by the truck route (they follow the driving route through every stop).
    const [l] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, loadId));
    expect(l!.routeDistanceM).not.toBe(541_000);
    const got = (await (await routeGET(req("GET", `/api/loads/${loadId}/truck-route`, "viewer"), p(loadId))).json()) as { route: { distanceM: number } };
    expect(got.route.distanceM).toBe(541_000);
  });

  it("keeps other companies and viewers out", async () => {
    expect((await routeGET(req("GET", `/api/loads/${loadId}/truck-route`, "bob"), p(loadId))).status).toBe(404);
    expect((await routePOST(req("POST", `/api/loads/${loadId}/truck-route`, "viewer", {}), p(loadId))).status).toBe(403);
    expect((await routeGET(req("GET", "/api/loads/nope/truck-route", "admin"), p("nope"))).status).toBe(404);
  });

  it("follows the company's add-on switch and monthly cap", async () => {
    const db = getDb();
    await db.insert(schema.organizationMapSettings).values({ organizationId: orgA, truckRouting: "off" });
    const off = await routePOST(req("POST", `/api/loads/${loadId}/truck-route`, "admin", { fresh: true }), p(loadId));
    expect(off.status).toBe(403);
    expect(((await off.json()) as { error: { code: string } }).error.code).toBe("FEATURE_LOCKED");
    await db.update(schema.organizationMapSettings).set({ truckRouting: "on", monthlyCaps: { "here.truck_route": 0 } }).where(eq(schema.organizationMapSettings.organizationId, orgA));
    await expect(planTruckRoute(ctxA as never, loadId, { fresh: true }, undefined, fakeHere)).rejects.toMatchObject({ code: "LIMIT_REACHED" });
    await db.update(schema.organizationMapSettings).set({ monthlyCaps: {} }).where(eq(schema.organizationMapSettings.organizationId, orgA));
  });

  it("uses the vehicle's own profile", async () => {
    const body = { heightCm: 380, widthCm: 255, lengthCm: 1600, grossWeightKg: 20_000, axleCount: 3, trailerCount: 0, hazmat: ["flammable"] };
    expect((await profilePUT(req("PUT", `/api/vehicles/${vehicleId}/truck-profile`, "viewer", body), p(vehicleId))).status).toBe(403);
    expect((await profilePUT(req("PUT", `/api/vehicles/${vehicleId}/truck-profile`, "bob", body), p(vehicleId))).status).toBe(404);
    expect((await profilePUT(req("PUT", `/api/vehicles/${vehicleId}/truck-profile`, "admin", { ...body, heightCm: 4110 }), p(vehicleId))).status).toBe(400);
    const saved = await profilePUT(req("PUT", `/api/vehicles/${vehicleId}/truck-profile`, "admin", body), p(vehicleId));
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { custom: boolean }).custom).toBe(true);
    await getDb().update(schema.loads).set({ vehicleId }).where(eq(schema.loads.id, loadId));
    const r = await planTruckRoute(ctxA as never, loadId, {}, undefined, fakeHere);
    expect(r).toMatchObject({ profileFrom: "vehicle", profile: { heightCm: 380, hazmat: ["flammable"] } });
    expect(lastUrl).toContain("shippedHazardousGoods%5D=flammable");
    expect((await profileDELETE(req("DELETE", `/api/vehicles/${vehicleId}/truck-profile`, "admin"), p(vehicleId))).status).toBe(204);
    const back = (await (await profileGET(req("GET", `/api/vehicles/${vehicleId}/truck-profile`, "viewer"), p(vehicleId))).json()) as { custom: boolean };
    expect(back.custom).toBe(false);
  });

  it("deletes routes after 30 days (HERE's storage limit)", async () => {
    expect(await purgeOldTruckRoutes(new Date(Date.now() + 31 * 86_400_000))).toBe(1);
  });
});
