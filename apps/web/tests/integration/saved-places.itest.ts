import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { POST as createLoadPOST } from "@/app/api/loads/route";
import { GET as loadPlacesGET } from "@/app/api/loads/places/route";
import { GET as listGET, POST as createPOST } from "@/app/api/places/route";
import { DELETE as placeDELETE, PATCH as placePATCH } from "@/app/api/places/[id]/route";
import { learnPlaceVisits } from "@/lib/load-places";
import { metersBetween } from "@/lib/load-places-model";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
let ipN = 1;

const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: null, address: "1 Rue Notre-Dame, Montreal, QC", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };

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

let orgA = "";

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const [a] = await db.insert(schema.organizations).values([{ name: "Places A", slug: "places-a" }, { name: "Places B", slug: "places-b" }]).returning();
  orgA = a!.id;
  const mk = (email: string, slug: string, role: "ORG_ADMIN" | "DISPATCHER" | "VIEWER") => createUserWithMembership({ email, name: email.split("@")[0]!, password: PASSWORD, organizationSlug: slug, role });
  await mk("dispatch@pa.test", "places-a", "DISPATCHER");
  await mk("viewer@pa.test", "places-a", "VIEWER");
  await mk("admin@pb.test", "places-b", "ORG_ADMIN");
  for (const [k, e] of [["dispatch", "dispatch@pa.test"], ["viewer", "viewer@pa.test"], ["bob", "admin@pb.test"]] as const) cookies[k] = await signIn(e);
});
afterAll(async () => {
  await closeDb();
});

describe("saved places", () => {
  let loadId = "";

  it("remembers both stops of a new load and offers them first", async () => {
    const res = await createLoadPOST(req("POST", "/api/loads", "dispatch", { reference: "P-1", carrierName: "Fast Freight", driverName: "Sam", driverPhone: "(416) 555-0199", sendInvite: false, pickup: PICKUP, delivery: DELIVERY }));
    expect(res.status).toBe(201);
    loadId = ((await res.json()) as { id: string }).id;
    const list = (await (await listGET(req("GET", "/api/places", "dispatch"))).json()) as { places: { id: string; name: string | null; source: string }[] };
    expect(list.places.map((x) => x.name).sort()).toEqual(["Acme DC", null].sort());
    expect(list.places.every((x) => x.source === "load")).toBe(true);
    const typed = (await (await loadPlacesGET(req("GET", "/api/loads/places?q=acme", "dispatch"))).json()) as { places: { id: string | null; name: string }[] };
    expect(typed.places[0]).toMatchObject({ name: "Acme DC" });
    expect(typed.places[0]!.id).toBeTruthy();
    // Another company sees none of them.
    const other = (await (await listGET(req("GET", "/api/places", "bob"))).json()) as { places: unknown[] };
    expect(other.places).toHaveLength(0);
  });

  it("moves the pin to where the truck actually stopped, once per visit", async () => {
    const db = getDb();
    const t0 = Date.now() - 3 * 3600_000;
    const at = (min: number) => new Date(t0 + min * 60_000);
    // The dock is ~250 m east of the typed address.
    const dock = { latitude: PICKUP.latitude, longitude: PICKUP.longitude + 250 / (111_320 * Math.cos((PICKUP.latitude * Math.PI) / 180)) };
    await db.update(schema.loads).set({ status: "in_transit" }).where(eq(schema.loads.id, loadId));
    await db.insert(schema.loadEvents).values([
      { organizationId: orgA, loadId, type: "arrived_pickup", at: at(0), latitude: PICKUP.latitude, longitude: PICKUP.longitude },
      { organizationId: orgA, loadId, type: "departed_pickup", at: at(60), latitude: PICKUP.latitude, longitude: PICKUP.longitude }
    ]);
    await db.insert(schema.loadPings).values([
      { organizationId: orgA, loadId, recordedAt: at(1), latitude: PICKUP.latitude, longitude: PICKUP.longitude, speedKph: 20 },
      ...[10, 20, 30, 40].map((m) => ({ organizationId: orgA, loadId, recordedAt: at(m), latitude: dock.latitude, longitude: dock.longitude, speedKph: 0 })),
      { organizationId: orgA, loadId, recordedAt: at(59), latitude: PICKUP.latitude, longitude: PICKUP.longitude, speedKph: 25 }
    ] as (typeof schema.loadPings.$inferInsert)[]);
    expect(await learnPlaceVisits()).toBe(1);
    expect(await learnPlaceVisits()).toBe(0);
    const [place] = await db.select().from(schema.savedPlaces).where(eq(schema.savedPlaces.name, "Acme DC"));
    expect(place!.source).toBe("visit");
    expect(metersBetween(place!, dock)).toBeLessThan(5);
  });

  it("lets a dispatcher add, pin and delete places; a viewer can only look", async () => {
    const body = { name: "Yard 2", address: "6300 Kennedy Rd, Mississauga, ON", latitude: 43.66, longitude: -79.68, radiusM: 300 };
    expect((await createPOST(req("POST", "/api/places", "viewer", body))).status).toBe(403);
    const res = await createPOST(req("POST", "/api/places", "dispatch", body));
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect((await createPOST(req("POST", "/api/places", "dispatch", body))).status).toBe(409);
    expect((await placePATCH(req("PATCH", `/api/places/${id}`, "dispatch", { ...body, latitude: 43.661 }), p(id))).status).toBe(204);
    // Another company's place, or a bad id, is a 404.
    expect((await placePATCH(req("PATCH", `/api/places/${id}`, "bob", body), p(id))).status).toBe(404);
    expect((await placeDELETE(req("DELETE", `/api/places/${id}`, "bob"), p(id))).status).toBe(404);
    expect((await placeDELETE(req("DELETE", "/api/places/nope", "dispatch"), p("nope"))).status).toBe(404);
    expect((await placeDELETE(req("DELETE", `/api/places/${id}`, "viewer"), p(id))).status).toBe(403);
    const [row] = await getDb().select().from(schema.savedPlaces).where(eq(schema.savedPlaces.id, id));
    expect(row).toMatchObject({ source: "manual", latitude: 43.661 });
    expect((await placeDELETE(req("DELETE", `/api/places/${id}`, "dispatch"), p(id))).status).toBe(204);
  });

  it("a stop typed as coordinates never becomes a place named '42.98490' (bug 20)", async () => {
    const spot = { latitude: 42.9849, longitude: -81.2453, radiusM: 500, appointmentAt: null };
    const res = await createLoadPOST(req("POST", "/api/loads", "dispatch", { reference: "P-COORD", carrierName: "Fast Freight", driverName: "Sam", driverPhone: "(416) 555-0199", sendInvite: false, pickup: { ...spot, name: "42.9849, -81.2453", address: "42.98490, -81.24530" }, delivery: DELIVERY }));
    expect(res.status).toBe(201);
    const rows = await getDb().select().from(schema.savedPlaces).where(eq(schema.savedPlaces.latitude, 42.9849));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBeNull();
    // The street address found for the spot, or "Pin at …" when none is found; never bare numbers.
    expect(rows[0]!.address).not.toMatch(/^-?\d+(\.\d+)?\s*,\s*-?\d/);
    if (rows[0]!.address.startsWith("Pin at")) expect(rows[0]!.address).toBe("Pin at 42.98490, -81.24530");
  });
});
