import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { GET as listGET, POST as createPOST } from "@/app/api/loads/route";
import { DELETE as loadDELETE, GET as loadGET, PATCH as loadPATCH } from "@/app/api/loads/[id]/route";
import { POST as statusPOST } from "@/app/api/loads/[id]/status/route";
import { POST as driverLinkPOST } from "@/app/api/loads/[id]/driver-link/route";
import { DELETE as shipperDELETE, POST as shipperPOST } from "@/app/api/loads/[id]/shipper-link/route";
import { driverPhone } from "./driver-app-client";
import { POST as trackPOST } from "@/app/api/track/view/route";
import { GET as placesGET } from "@/app/api/loads/places/route";
import { backfillRoadDistance } from "@/lib/road-distance";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
let ipN = 1;

// Toronto → Montreal.
const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: "2026-11-02T14:00:00Z" };
const DELIVERY = { name: null, address: "1 Rue Notre-Dame, Montreal, QC", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };
const north = (s: { latitude: number; longitude: number }, m: number) => ({ latitude: s.latitude + m / 111_195, longitude: s.longitude });

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.7.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
/** Public calls: no cookie, no Origin (like a phone). Each test gets its own address for the rate limit. */
const pub = (path: string, body: unknown) =>
  new Request(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `203.0.113.${ipN++}`, "user-agent": "DriverPhone/1.0" }, body: JSON.stringify(body) });
const tokenOf = (link: string) => link.split("#")[1]!;

const newLoad = (over: Record<string, unknown> = {}) => ({ reference: "L-100", carrierName: "Fast Freight", driverName: "Sam Driver", driverPhone: "(416) 555-0123", pickup: PICKUP, delivery: DELIVERY, ...over });
async function create(who: string, body: Record<string, unknown>) {
  const res = await createPOST(req("POST", "/api/loads", who, body));
  return { res, json: (await res.json()) as { id: string; driverLink: string; sms: unknown; hasApp?: boolean; error?: { code: string } } };
}
/** The driver's phone (RIO GPS app). */
const phone = driverPhone();
/** Fix times: seconds after the test's start (all after the driver accepts, and never in the future). */
let T0 = 0;
const iso = (secondsAfter: number) => new Date(T0 + secondsAfter * 1000).toISOString();

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  await db.insert(schema.organizations).values([{ name: "Northbound Brokerage", slug: "broker-a" }, { name: "Other Broker", slug: "broker-b" }]);
  const mk = (email: string, slug: string, role: "ORG_ADMIN" | "FLEET_MANAGER" | "DISPATCHER" | "VIEWER") => createUserWithMembership({ email, name: email.split("@")[0]!, password: PASSWORD, organizationSlug: slug, role });
  await mk("dispatch@a.test", "broker-a", "DISPATCHER");
  await mk("viewer@a.test", "broker-a", "VIEWER");
  await mk("admin@b.test", "broker-b", "ORG_ADMIN");
  for (const [k, e] of [["dispatch", "dispatch@a.test"], ["viewer", "viewer@a.test"], ["bob", "admin@b.test"]] as const) cookies[k] = await signIn(e);
});
afterAll(async () => {
  await closeDb();
});

describe("loads: broker side", () => {
  it("dispatchers create loads; viewers cannot; phone is normalized; link is shown once", async () => {
    expect((await create("viewer", newLoad())).res.status).toBe(403);
    const { res, json } = await create("dispatch", newLoad());
    expect(res.status).toBe(201);
    // Driver-first: no browser tracking link. A driver new to RIO GPS gets a one-tap app sign-in link.
    expect(json.driverLink).toMatch(/^http:\/\/localhost:3000\/driver-app\?t=[A-Za-z0-9_-]+$/);
    expect(json.hasApp).toBe(false);
    expect(json.sms).toBeNull(); // SMS not configured in tests
    // Ready to send from the broker's own WhatsApp / Messages app: the driver's number and the text with the link.
    const share = (json as unknown as { share: { phone: string; message: string } }).share;
    expect(share.phone).toBe("+14165550123");
    expect(share.message).toContain("Northbound Brokerage");
    expect(share.message).toContain("RIO GPS");
    expect(share.message).toContain(json.driverLink);
    expect(share.message).not.toContain("STOP");
    const [row] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id));
    expect(row!.driverPhone).toBe("+14165550123");
    expect(row!.status).toBe("invited");
    // The driver signs in to the app with it; the load is waiting there.
    await phone.signIn(json.driverLink);
    const r = await phone.requests();
    expect(r.loads.map((l) => `${l.reference}:${l.from.name}`)).toEqual(["L-100:Northbound Brokerage"]);
    // The broker never sees a "driver" in its list for this.
    const [{ n }] = (await getDb().execute(sql`select count(*)::int as n from drivers d join organizations o on o.id = d.organization_id where o.slug = 'broker-a'`)) as unknown as [{ n: number }];
    expect(n).toBe(0);
    // A second load to the same driver: they have the app now (notification, no new sign-in link).
    const again = await create("dispatch", newLoad({ reference: "L-100B", customerName: "  Metro Foods · PO 88213 " }));
    expect(again.json.hasApp).toBe(true);
    expect(again.json.driverLink).toBe("http://localhost:3000/driver-app");
    // Who the load is for is kept; a cancel keeps its reason (and the timeline says why).
    await statusPOST(req("POST", `/api/loads/${json.id}/status`, "dispatch", { action: "cancel", reason: "Customer cancelled" }), p(json.id));
    const [cancelled] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id));
    expect(cancelled).toMatchObject({ status: "cancelled", cancelReason: "Customer cancelled" });
    const [ev] = await getDb().select().from(schema.loadEvents).where(eq(schema.loadEvents.loadId, json.id)).orderBy(desc(schema.loadEvents.at)).limit(1);
    expect(ev!.detail).toMatchObject({ reason: "Customer cancelled" });
    const [withCustomer] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, again.json.id));
    expect(withCustomer!.customerName).toBe("Metro Foods · PO 88213");
    await statusPOST(req("POST", `/api/loads/${again.json.id}/status`, "dispatch", { action: "cancel" }), p(again.json.id));
  });

  it("rejects a duplicate reference and a bad phone number", async () => {
    expect((await create("dispatch", newLoad())).res.status).toBe(409);
    const bad = await create("dispatch", newLoad({ reference: "L-x", driverPhone: "12345" }));
    expect(bad.res.status).toBe(400);
  });

  it("offers this company's earlier stops while typing, never another company's", async () => {
    const mine = (await (await placesGET(req("GET", "/api/loads/places?q=acme", "dispatch"))).json()) as { places: { name: string | null; address: string }[] };
    expect(mine.places.some((x) => x.name === "Acme DC" && x.address === PICKUP.address)).toBe(true);
    const all = (await (await placesGET(req("GET", "/api/loads/places?q=", "dispatch"))).json()) as { places: { address: string }[] };
    expect(all.places.map((x) => x.address)).toEqual(expect.arrayContaining([PICKUP.address, DELIVERY.address]));
    const odd = (await (await placesGET(req("GET", "/api/loads/places?q=%25_%5C", "dispatch"))).json()) as { places: unknown[] };
    expect(odd.places).toEqual([]);
    const other = (await (await placesGET(req("GET", "/api/loads/places?q=acme", "bob"))).json()) as { places: unknown[] };
    expect(other.places).toEqual([]);
    expect((await placesGET(req("GET", "/api/loads/places?q=acme", "viewer"))).status).toBe(403);
  });

  it("is invisible to another organization", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-101" }));
    expect((await loadGET(req("GET", `/api/loads/${json.id}`, "bob"), p(json.id))).status).toBe(404);
    expect((await statusPOST(req("POST", `/api/loads/${json.id}/status`, "bob", { action: "cancel" }), p(json.id))).status).toBe(404);
    const list = (await (await listGET(req("GET", "/api/loads", "bob"))).json()) as { loads: unknown[] };
    expect(list.loads).toHaveLength(0);
  });

  it("a dispatcher sets the stage by hand when a stop was missed; tracking carries on from it", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-102", driverPhone: "(416) 555-0177" }));
    const stage = (who: string, to: string) => statusPOST(req("POST", `/api/loads/${json.id}/status`, who, { action: "stage", stage: to }), p(json.id));
    // Not before the driver accepted, not without a stage, not by a viewer or another company.
    expect((await stage("dispatch", "in_transit")).status).toBe(400);
    await getDb().update(schema.loads).set({ status: "tracking", acceptedAt: new Date() }).where(eq(schema.loads.id, json.id));
    expect((await statusPOST(req("POST", `/api/loads/${json.id}/status`, "dispatch", { action: "stage" }), p(json.id))).status).toBe(400);
    expect((await stage("viewer", "in_transit")).status).toBe(403);
    expect((await stage("bob", "in_transit")).status).toBe(404);

    const res = await stage("dispatch", "in_transit");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("in_transit");
    const [row] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id));
    expect(row).toMatchObject({ status: "in_transit", stopIndex: 1, endedAt: null });
    const [ev] = await getDb().select().from(schema.loadEvents).where(eq(schema.loadEvents.loadId, json.id)).orderBy(desc(schema.loadEvents.at)).limit(1);
    expect(ev).toMatchObject({ type: "departed_pickup", detail: { manual: true } });
    // The same stage again is refused; back to the pickup is allowed.
    expect((await stage("dispatch", "in_transit")).status).toBe(400);
    expect((await stage("dispatch", "at_pickup")).status).toBe(200);
    const [back] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id));
    expect(back).toMatchObject({ status: "at_pickup", stopIndex: 0 });
    // Ended loads can't be staged.
    await statusPOST(req("POST", `/api/loads/${json.id}/status`, "dispatch", { action: "cancel" }), p(json.id));
    expect((await stage("dispatch", "in_transit")).status).toBe(400);
  });
});

describe("loads: driver tracking end to end (driver app)", () => {
  let id: string;

  it("the driver sees who asks and for which load, and nothing is tracked before Accept", async () => {
    T0 = Date.now();
    const { json } = await create("dispatch", newLoad({ reference: "L-200" }));
    id = json.id;
    const r = await phone.requests();
    expect(r.loads.find((l) => l.id === id)).toMatchObject({ reference: "L-200", from: { name: "Northbound Brokerage" } });
    const before = await phone.positions(id, [{ ...north(PICKUP, 5_000), at: iso(-60) }]);
    expect(before).toMatchObject({ accepted: 0, status: "invited" });
  });

  it("another driver can't answer someone else's load", async () => {
    const other = driverPhone();
    const { json } = await create("dispatch", newLoad({ reference: "L-201", driverPhone: "(416) 555-0177" }));
    await other.signIn(json.driverLink);
    expect((await other.answer(id, "accept")).status).toBe(404);
    await statusPOST(req("POST", `/api/loads/${json.id}/status`, "dispatch", { action: "cancel" }), p(json.id));
  });

  it("accepting records consent; positions then move the status automatically", async () => {
    expect((await phone.answer(id, "accept")).status).toBe(200);
    T0 = Date.now();
    const [row] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, id));
    expect(row!.acceptedAt).not.toBeNull();
    expect(row!.consentUserAgent).toBe("RIO GPS driver app");
    expect((await phone.requests()).loads.find((l) => l.id === id)).toBeUndefined();

    // A position from before acceptance is dropped.
    expect((await phone.positions(id, [{ ...north(PICKUP, 5_000), at: iso(-3_600) }])).accepted).toBe(0);

    // Approaching, then at the pickup (sent as one queued batch, out of order).
    expect(await phone.positions(id, [{ ...north(PICKUP, 100), at: iso(2) }, { ...north(PICKUP, 8_000), at: iso(1) }])).toMatchObject({ accepted: 2, status: "at_pickup" });
    // A repeat is ignored.
    expect((await phone.positions(id, [{ ...north(PICKUP, 100), at: iso(2) }])).accepted).toBe(0);

    expect((await phone.positions(id, [{ ...north(PICKUP, 3_000), at: iso(3) }])).status).toBe("in_transit");

    const detail = (await (await loadGET(req("GET", `/api/loads/${id}`, "dispatch"), p(id))).json()) as { status: string; eta: { target: string } | null; events: { type: string }[]; trail: unknown[] };
    expect(detail.status).toBe("in_transit");
    expect(detail.eta?.target).toBe("delivery");
    expect(detail.trail).toHaveLength(3);
    expect(detail.events.map((e) => e.type)).toEqual(["created", "accepted", "arrived_pickup", "departed_pickup"]);
  });

  it("stop sharing pauses tracking; resuming continues it", async () => {
    expect((await phone.answer(id, "stop")).status).toBe(200);
    expect((await phone.positions(id, [{ ...north(DELIVERY, 50_000), at: iso(4) }])).accepted).toBe(0);
    const list = (await (await listGET(req("GET", "/api/loads", "dispatch"))).json()) as { loads: { reference: string; sharingStopped: boolean; eta: unknown }[] };
    const mine = list.loads.find((l) => l.reference === "L-200")!;
    expect(mine.sharingStopped).toBe(true);
    expect(mine.eta).toBeNull();
    expect((await phone.answer(id, "resume")).status).toBe(200);
  });

  it("the shipper link shows status and position, never the driver's details", async () => {
    const sl = (await (await shipperPOST(req("POST", `/api/loads/${id}/shipper-link`, "dispatch"), p(id))).json()) as { shipperLink: string };
    expect(sl.shipperLink).toMatch(/\/track#[A-Za-z0-9_-]{43}$/);
    const st = tokenOf(sl.shipperLink);
    const v = await (await trackPOST(pub("/api/track/view", { token: st }))).json();
    expect(v).toMatchObject({ reference: "L-200", status: "in_transit", organizationName: "Northbound Brokerage" });
    const text = JSON.stringify(v);
    for (const secret of ["Sam Driver", "+14165550123", "Fast Freight"]) expect(text).not.toContain(secret);
    await shipperDELETE(req("DELETE", `/api/loads/${id}/shipper-link`, "dispatch"), p(id));
    expect((await trackPOST(pub("/api/track/view", { token: st }))).status).toBe(404);
  });

  it("Send to driver notifies again and keeps the driver's consent", async () => {
    const r = (await (await driverLinkPOST(req("POST", `/api/loads/${id}/driver-link`, "dispatch", { send: false }), p(id))).json()) as { driverLink: string; hasApp: boolean };
    expect(r).toMatchObject({ driverLink: "http://localhost:3000/driver-app", hasApp: true });
    const [row] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, id));
    expect(row!.acceptedAt).not.toBeNull();
  });

  it("arriving at and leaving the delivery ends the load; later positions are refused", async () => {
    expect((await phone.positions(id, [{ ...north(DELIVERY, 200), at: iso(5) }])).status).toBe("at_delivery");
    expect((await phone.positions(id, [{ ...north(DELIVERY, 2_000), at: iso(6) }])).status).toBe("delivered");
    expect((await phone.positions(id, [{ ...north(DELIVERY, 9_000), at: iso(7) }])).accepted).toBe(0);
    const [row] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, id));
    expect(row!.endedAt).not.toBeNull();
    // Ended loads cannot be edited.
    // A finished load: its details can still be corrected, the record of the trip cannot.
    expect((await loadPATCH(req("PATCH", `/api/loads/${id}`, "dispatch", { notes: "x" }), p(id))).status).toBe(200);
    expect((await loadPATCH(req("PATCH", `/api/loads/${id}`, "dispatch", { driverName: "Other" }), p(id))).status).toBe(400);
  });

  it("the ended filter lists it; a load that ran is archived, not deleted", async () => {
    const list = async () => ((await (await listGET(req("GET", "/api/loads?filter=ended", "dispatch"))).json()) as { loads: { id: string; canDelete?: boolean }[] }).loads;
    expect((await list()).find((l) => l.id === id)).toMatchObject({ canDelete: false });
    // It ran (accepted, positions): the company's history stays.
    const del = await loadDELETE(req("DELETE", `/api/loads/${id}`, "dispatch"), p(id));
    expect(del.status).toBe(409);
    expect(((await del.json()) as { error: { message: string } }).error.message).toMatch(/archive/i);
    const [{ n }] = (await getDb().execute(sql`select count(*)::int as n from load_pings where load_id = ${id}`)) as unknown as [{ n: number }];
    expect(n).toBeGreaterThan(0);
    // Archived: off the everyday lists, still readable, and it comes back.
    expect((await statusPOST(req("POST", `/api/loads/${id}/status`, "viewer", { action: "archive" }), p(id))).status).toBe(403);
    const archived = await statusPOST(req("POST", `/api/loads/${id}/status`, "dispatch", { action: "archive" }), p(id));
    expect(archived.status).toBe(200);
    expect(((await archived.json()) as { archivedAt: string | null }).archivedAt).not.toBeNull();
    expect((await list()).map((l) => l.id)).not.toContain(id);
    expect((await loadGET(req("GET", `/api/loads/${id}`, "dispatch"), p(id))).status).toBe(200);
    expect((await statusPOST(req("POST", `/api/loads/${id}/status`, "dispatch", { action: "restore" }), p(id))).status).toBe(200);
    expect((await list()).map((l) => l.id)).toContain(id);
  });

  it("a load that never started can be deleted for good; an active load can't be archived", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-DEL-1" }));
    expect((await statusPOST(req("POST", `/api/loads/${json.id}/status`, "dispatch", { action: "archive" }), p(json.id))).status).toBe(409);
    expect((await loadDELETE(req("DELETE", `/api/loads/${json.id}`, "dispatch"), p(json.id))).status).toBe(200);
    expect((await loadGET(req("GET", `/api/loads/${json.id}`, "dispatch"), p(json.id))).status).toBe(404);
  });
});

describe("loads: decline and manual outcomes", () => {
  it("a driver can decline before accepting, which ends the request", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-300" }));
    expect((await phone.answer(json.id, "decline")).status).toBe(200);
    const d = (await (await loadGET(req("GET", `/api/loads/${json.id}`, "dispatch"), p(json.id))).json()) as { status: string };
    expect(d.status).toBe("declined");
  });

  it("the driver finishes a delivery in the app, with who signed (D6B)", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-310" }));
    await phone.answer(json.id, "accept");
    // Not picked up yet: too early.
    expect((await phone.answer(json.id, "delivered")).status).toBe(400);
    await getDb().update(schema.loads).set({ status: "in_transit" }).where(eq(schema.loads.id, json.id));
    expect((await phone.answer(json.id, "delivered", { receivedBy: "J. Patel" })).status).toBe(200);
    const d = (await (await loadGET(req("GET", `/api/loads/${json.id}`, "dispatch"), p(json.id))).json()) as { status: string; endedAt: string | null; events: { type: string }[] };
    expect(d.status).toBe("delivered");
    expect(d.endedAt).not.toBeNull();
    expect(d.events.map((e) => e.type)).toContain("delivered");
    const [ev] = await getDb().select().from(schema.loadEvents).where(and(eq(schema.loadEvents.loadId, json.id), eq(schema.loadEvents.type, "delivered")));
    expect(ev!.detail).toMatchObject({ via: "app", receivedBy: "J. Patel" });
    // Done once; a second tap changes nothing.
    expect((await phone.answer(json.id, "delivered")).status).toBe(200);
  });

  it("a driver can't finish someone else's load", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-311", driverPhone: "+14165550999" }));
    await getDb().update(schema.loads).set({ status: "in_transit" }).where(eq(schema.loads.id, json.id));
    expect((await phone.answer(json.id, "delivered")).status).toBe(404);
    await statusPOST(req("POST", `/api/loads/${json.id}/status`, "dispatch", { action: "cancel" }), p(json.id));
  });

  it("the broker can mark delivered or cancel, once", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-301" }));
    await phone.answer(json.id, "accept");
    const r = await statusPOST(req("POST", `/api/loads/${json.id}/status`, "dispatch", { action: "delivered" }), p(json.id));
    expect(((await r.json()) as { status: string }).status).toBe("delivered");
    expect((await statusPOST(req("POST", `/api/loads/${json.id}/status`, "dispatch", { action: "cancel" }), p(json.id))).status).toBe(400);
    expect((await phone.answer(json.id, "stop")).status).toBe(400);
    expect((await statusPOST(req("POST", `/api/loads/${json.id}/status`, "viewer", { action: "cancel" }), p(json.id))).status).toBe(403);
  });

  it("edits update the stops and are logged on the timeline", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-302" }));
    const r = await loadPATCH(req("PATCH", `/api/loads/${json.id}`, "dispatch", { delivery: { ...DELIVERY, radiusM: 1_000 }, driverPhone: "+1 (647) 555-0199" }), p(json.id));
    const d = (await r.json()) as { delivery: { radiusM: number }; driverPhone: string; events: { type: string }[] };
    expect(d.delivery.radiusM).toBe(1_000);
    expect(d.driverPhone).toBe("+16475550199");
    expect(d.events.at(-1)?.type).toBe("updated");
  });

  it("the pickup number and distance come back; editing them is logged", async () => {
    const { json } = await create("dispatch", newLoad({ reference: "L-303", pickupNumber: "PO 88213" }));
    const g = (await (await loadGET(req("GET", `/api/loads/${json.id}`, "dispatch"), p(json.id))).json()) as { pickupNumber: string; distance: { meters: number; estimated: boolean } };
    expect(g.pickupNumber).toBe("PO 88213");
    expect(g.distance.estimated).toBe(true);
    expect(g.distance.meters).toBeGreaterThan(500_000);
    const r = await loadPATCH(req("PATCH", `/api/loads/${json.id}`, "dispatch", { pickupNumber: "PO 99000", reference: "L-303B" }), p(json.id));
    const d = (await r.json()) as { pickupNumber: string; reference: string; events: { type: string }[] };
    expect(d).toMatchObject({ pickupNumber: "PO 99000", reference: "L-303B" });
    expect(d.events.at(-1)?.type).toBe("updated");
    const cleared = (await (await loadPATCH(req("PATCH", `/api/loads/${json.id}`, "dispatch", { pickupNumber: null }), p(json.id))).json()) as { pickupNumber: string | null };
    expect(cleared.pickupNumber).toBeNull();
  });
});


it("keeps an optional number on every pickup and delivery, never on the shipper's link", async () => {
  const p2 = { ...PICKUP, ...north(PICKUP, 15000), kind: "pickup", address: "Second shipper", number: " PO-2 " };
  const d1 = { ...PICKUP, ...north(PICKUP, 30000), kind: "delivery", address: "First receiver", number: "APPT-1" };
  const d2 = { ...PICKUP, ...north(PICKUP, 40000), kind: "delivery", address: "Second receiver" };
  const { json, res } = await create("dispatch", newLoad({ reference: "PNUM", pickupNumber: "PO-1", deliveryNumber: "APPT-9", intermediateStops: [p2, d1, d2] }));
  expect(res.status).toBe(201);
  const detail = await (await loadGET(req("GET", "/api/loads/" + json.id, "dispatch"), p(json.id))).json();
  expect(detail).toMatchObject({ pickupNumber: "PO-1", deliveryNumber: "APPT-9" });
  expect(detail.intermediateStops.map((s: { number?: string }) => s.number)).toEqual(["PO-2", "APPT-1", undefined]);
  // Clearing the final delivery number.
  expect((await loadPATCH(req("PATCH", "/api/loads/" + json.id, "dispatch", { deliveryNumber: null }), p(json.id))).status).toBe(200);
  expect((await (await loadGET(req("GET", "/api/loads/" + json.id, "dispatch"), p(json.id))).json()).deliveryNumber).toBeNull();
  const link = await (await shipperPOST(req("POST", "/api/loads/" + json.id + "/shipper-link", "dispatch"), p(json.id))).json();
  const view = await (await trackPOST(pub("/api/track/view", { token: tokenOf(link.shipperLink) }))).json();
  expect(view.intermediateStops.some((s: object) => "number" in s)).toBe(false);
  expect(view).not.toHaveProperty("deliveryNumber");
});

it("keeps a time zone chosen for a stop, everywhere, and refuses unknown ones", async () => {
  const bad = await create("dispatch", newLoad({ reference: "TZBAD", pickup: { ...PICKUP, timeZone: "Mars/Olympus" } }));
  expect(bad.res.status).toBe(400);
  const { json, res } = await create("dispatch", newLoad({ reference: "TZ1", pickup: { ...PICKUP, timeZone: "America/Chicago" } }));
  expect(res.status).toBe(201);
  const get = async () => (await (await loadGET(req("GET", "/api/loads/" + json.id, "dispatch"), p(json.id))).json()) as { pickup: { timeZone: string | null }; delivery: { timeZone: string | null } };
  expect((await get()).pickup.timeZone).toBe("America/Chicago");
  expect((await get()).delivery.timeZone).toBeNull();
  // Changing the stop without a zone keeps it; null goes back to "from the address".
  expect((await loadPATCH(req("PATCH", "/api/loads/" + json.id, "dispatch", { pickup: { ...PICKUP, name: "Renamed" } }), p(json.id))).status).toBe(200);
  expect((await get()).pickup.timeZone).toBe("America/Chicago");
  const link = await (await shipperPOST(req("POST", "/api/loads/" + json.id + "/shipper-link", "dispatch"), p(json.id))).json();
  const view = await (await trackPOST(pub("/api/track/view", { token: tokenOf(link.shipperLink) }))).json();
  expect(view.pickup.timeZone).toBe("America/Chicago");
  expect((await loadPATCH(req("PATCH", "/api/loads/" + json.id, "dispatch", { pickup: { ...PICKUP, timeZone: null } }), p(json.id))).status).toBe(200);
  expect((await get()).pickup.timeZone).toBeNull();
});

it("tracks mixed stops in order and only ends after the last delivery", async () => {
  const first = { ...PICKUP, ...north(PICKUP, 10000), kind: "delivery", address: "Intermediate warehouse" };
  const second = { ...PICKUP, ...north(PICKUP, 20000), kind: "pickup", address: "Second warehouse" };
  const other = driverPhone();
  const { json, res } = await create("dispatch", newLoad({ reference: "MULTI", driverPhone: "(416) 555-0193", intermediateStops: [first] }));
  expect(res.status).toBe(201);
  const { id } = json;
  const change = (who: string) => loadPATCH(req("PATCH", "/api/loads/" + id, who, { intermediateStops: [first, second] }), p(id));
  expect((await change("bob")).status).toBe(404);
  expect((await change("viewer")).status).toBe(403);
  expect((await change("dispatch")).status).toBe(200);
  await other.signIn(json.driverLink);
  expect((await other.requests()).loads.find(x => x.id === id)).toMatchObject({ intermediateStops: [{ kind: "delivery" }, { kind: "pickup" }] });
  expect((await other.answer(id, "accept")).status).toBe(200);
  T0 = Date.now();
  const ping = async (s: typeof PICKUP | typeof DELIVERY, sec: number) => (await other.positions(id, [{ ...north(s, 0), at: iso(sec) }])).status;
  expect(await ping(DELIVERY, 1)).toBe("tracking");
  expect(await ping(PICKUP, 2)).toBe("at_pickup");
  expect(await ping(first, 3)).toBe("at_delivery");
  expect((await other.answer(id, "delivered")).ok).toBe(false);
  const link = await (await shipperPOST(req("POST", "/api/loads/" + id + "/shipper-link", "dispatch"), p(id))).json();
  const view = await (await trackPOST(pub("/api/track/view", { token: tokenOf(link.shipperLink) }))).json();
  expect(view).toMatchObject({ stopIndex: 1, intermediateStops: [{ address: first.address }, { address: second.address }] });
  // Where the truck is now: the nearest town from our own list (no outside lookup).
  expect(view.near).toMatchObject({ name: expect.any(String), region: expect.any(String) });
  expect(view).not.toHaveProperty("driverPhone");
  // Under way: a stop already reached can't move or go; stops still ahead can be added and removed.
  const edit = (stops: object[]) => loadPATCH(req("PATCH", "/api/loads/" + id, "dispatch", { intermediateStops: stops }), p(id));
  expect((await edit([second, first])).status).toBe(409);
  expect((await edit([])).status).toBe(409);
  // A reached stop is locked whole: its name, address, appointment, number and radius too (2026-12-11),
  // so its on-time / late verdict can't be rewritten after the fact. 409 with plain words.
  for (const changed of [{ name: "Renamed after arrival" }, { address: "Somewhere else" }, { appointmentAt: new Date(Date.now() - 5 * 3600_000).toISOString() }, { number: "PO-NEW" }, { radiusM: 900 }]) {
    const res = await edit([{ ...first, ...changed }, second]);
    expect(res.status, JSON.stringify(changed)).toBe(409);
    expect((await res.json()).error.message).toMatch(/already reached can't change/i);
  }
  const third = { ...DELIVERY, ...north(DELIVERY, -20000), kind: "delivery", address: "Extra drop" };
  expect((await edit([first, second, third])).status).toBe(200);
  expect((await (await loadGET(req("GET", "/api/loads/" + id, "dispatch"), p(id))).json()).intermediateStops.map((s: { address: string }) => s.address)).toEqual([first.address, second.address, third.address]);
  expect((await change("dispatch")).status).toBe(200);
  expect(await ping({ ...first, ...north(first, 3000) }, 4)).toBe("in_transit");
  const detail = await loadGET(req("GET", "/api/loads/" + id, "dispatch"), p(id));
  expect(await detail.json()).toMatchObject({ stopIndex: 2, eta: { target: "pickup", distanceM: expect.any(Number) }, near: { name: expect.any(String) } });
  expect(await ping(second, 5)).toBe("at_pickup");
  expect(await ping(DELIVERY, 6)).toBe("at_delivery");
  expect(await ping({ ...DELIVERY, ...north(DELIVERY, 2000) }, 7)).toBe("delivered");
});

describe("loads: no appointment (FCFS), team drivers, Today / This week", () => {
  const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  type Dto = { id: string; late: boolean; pickup: { fcfs?: boolean; windowEndAt?: string | null; appointmentAt: string | null }; coDriverName?: string | null; coDriverPhone?: string | null; canDelete?: boolean };
  const get = async (id: string) => (await (await loadGET(req("GET", `/api/loads/${id}`, "dispatch"), p(id))).json()) as Dto;

  it("an appointment that passed is late; an FCFS stop is not late while the place is open", async () => {
    const appt = await create("dispatch", newLoad({ reference: "L-APPT", pickup: { ...PICKUP, appointmentAt: hours(-2) } }));
    expect((await get(appt.json.id)).late).toBe(true);
    const fcfs = await create("dispatch", newLoad({ reference: "L-FCFS", pickup: { ...PICKUP, appointmentAt: hours(-2), fcfs: true, windowEndAt: hours(4) } }));
    expect(fcfs.res.status).toBe(201);
    const dto = await get(fcfs.json.id);
    expect(dto.late).toBe(false);
    expect(dto.pickup).toMatchObject({ fcfs: true });
    expect(dto.pickup.windowEndAt).not.toBeNull();
    // No closing time given: never late.
    const open = await create("dispatch", newLoad({ reference: "L-FCFS-OPEN", pickup: { ...PICKUP, appointmentAt: hours(-30), fcfs: true } }));
    expect((await get(open.json.id)).late).toBe(false);
    // Back to an appointment: the window is dropped and the passed time counts again.
    const back = await loadPATCH(req("PATCH", `/api/loads/${fcfs.json.id}`, "dispatch", { pickup: { ...PICKUP, appointmentAt: hours(-2), fcfs: false } }), p(fcfs.json.id));
    expect(back.status).toBe(200);
    expect(await get(fcfs.json.id)).toMatchObject({ late: true, pickup: { fcfs: false, windowEndAt: null } });
  });

  it("refuses open hours that end before they start", async () => {
    const bad = await create("dispatch", newLoad({ reference: "L-FCFS-BAD", pickup: { ...PICKUP, appointmentAt: hours(5), fcfs: true, windowEndAt: hours(2) } }));
    expect(bad.res.status).toBe(400);
  });

  it("a team load has a second driver: a different person, changed or removed by an edit", async () => {
    const same = await create("dispatch", newLoad({ reference: "L-TEAM-X", coDriverName: "Sam Again", coDriverPhone: "(416) 555-0123" }));
    expect(same.res.status).toBe(400);
    const team = await create("dispatch", newLoad({ reference: "L-TEAM", coDriverName: "Manpreet Kaur", coDriverPhone: "(416) 555-0177" }));
    expect(team.res.status).toBe(201);
    expect(await get(team.json.id)).toMatchObject({ coDriverName: "Manpreet Kaur", coDriverPhone: "+14165550177" });
    // Either driver's phone feeds the load once it is under way; both are the load's drivers.
    const [row] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, team.json.id));
    expect([row!.driverPhone, row!.coDriverPhone]).toEqual(["+14165550123", "+14165550177"]);
    const off = await loadPATCH(req("PATCH", `/api/loads/${team.json.id}`, "dispatch", { coDriverPhone: null }), p(team.json.id));
    expect(off.status).toBe(200);
    expect(await get(team.json.id)).toMatchObject({ coDriverName: null, coDriverPhone: null });
    // Another company can't read or change it.
    expect((await loadPATCH(req("PATCH", `/api/loads/${team.json.id}`, "bob", { coDriverPhone: "(416) 555-0199" }), p(team.json.id))).status).toBe(404);
  });

  it("Today holds today's work only; next week's pickup waits for its week", async () => {
    const { listLoadsPage, parseLoadListQuery } = await import("@/lib/load-list");
    const [org] = await getDb().select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.slug, "broker-a"));
    const soon = await create("dispatch", newLoad({ reference: "L-WIN-NOW", pickup: { ...PICKUP, appointmentAt: hours(-0.02) } }));
    const far = await create("dispatch", newLoad({ reference: "L-WIN-FAR", pickup: { ...PICKUP, appointmentAt: hours(24 * 9) } }));
    const refs = async (when: string) => (await listLoadsPage(org!.id, parseLoadListQuery({ when, pageSize: "100" }), "America/Toronto")).items.map((l) => l.id);
    const today = await refs("today");
    expect(today).toContain(soon.json.id);
    expect(today).not.toContain(far.json.id);
    expect(await refs("week")).not.toContain(far.json.id);
    expect(await refs("any")).toContain(far.json.id);
  });
});

it("multi-stop loads get the road route through every stop, not straight line × 1.3 (owner 2026-12-18)", async () => {
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  process.env.RIO_GEOAPIFY_KEY = "test-key";
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://api.geoapify.com/v1/routing")) return realFetch(input, init);
    asked.push(new URL(url).searchParams.get("waypoints") ?? "");
    return new Response(JSON.stringify({ results: [{ distance: 4_410_000 }] }), { status: 200 });
  });
  try {
    const stop = { ...PICKUP, ...north(PICKUP, 20000), kind: "delivery", address: "First receiver" };
    const { json, res } = await create("dispatch", newLoad({ reference: "ROAD-MS", intermediateStops: [stop] }));
    expect(res.status).toBe(201);
    const get = async () => (await (await loadGET(req("GET", "/api/loads/" + json.id, "dispatch"), p(json.id))).json()) as { distance: { meters: number; estimated: boolean } };
    for (let i = 0; i < 40 && (await get()).distance.estimated; i++) await new Promise((r) => setTimeout(r, 100));
    expect((await get()).distance).toEqual({ meters: 4_410_000, estimated: false });
    expect(asked.at(-1)!.split("|")).toHaveLength(3);
    const [saved] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, json.id));
    expect(saved!.routeDistanceSource).toBe("geoapify-drive-v1");

    // A load whose miles came from the old truck route is redone once with the driving route.
    await getDb().update(schema.loads).set({ routeDistanceM: 4_600_000, routeDistanceSource: null }).where(eq(schema.loads.id, json.id));
    expect(await backfillRoadDistance()).toBeGreaterThanOrEqual(1);
    expect((await get()).distance).toEqual({ meters: 4_410_000, estimated: false });
    // Done once: this load is not asked again.
    const before = asked.length;
    await getDb().update(schema.loads).set({ routeDistanceSource: "geoapify-drive-v1" }).where(sql`route_distance_source is null`);
    await backfillRoadDistance();
    expect(asked.length).toBe(before);

    // An older multi-stop load without a route is filled once by the backfill.
    await getDb().update(schema.loads).set({ routeDistanceM: null, routeDistanceSource: null }).where(eq(schema.loads.id, json.id));
    expect((await get()).distance.estimated).toBe(true);
    expect(await backfillRoadDistance()).toBeGreaterThanOrEqual(1);
    expect((await get()).distance).toEqual({ meters: 4_410_000, estimated: false });
  } finally {
    vi.unstubAllGlobals();
    delete process.env.RIO_GEOAPIFY_KEY;
  }
});
