import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { setEmailTransportForTests, type EmailMessage } from "@/lib/email";
import { GET as driversGET } from "@/app/api/drivers/route";
import { GET as driverGET, PATCH as driverPATCH } from "@/app/api/drivers/[id]/route";
import { GET as loadsGET, POST as loadsPOST } from "@/app/api/loads/route";
import { GET as loadGET, PATCH as loadPATCH } from "@/app/api/loads/[id]/route";
import { POST as statusPOST } from "@/app/api/loads/[id]/status/route";
import { POST as docPOST } from "@/app/api/loads/[id]/documents/route";
import { POST as packetPOST } from "@/app/api/loads/[id]/packet/route";
import { POST as vehiclesPOST } from "@/app/api/vehicles/route";
import { PATCH as vehiclePATCH } from "@/app/api/vehicles/[id]/route";
import { GET as alertsGET } from "@/app/api/alerts/route";
import { POST as ackPOST } from "@/app/api/alerts/acknowledge/route";

/**
 * Every owner action of the phone app (fleet owner and broker), the way the app calls it: a bearer
 * token, no cookie, no Origin, the exact paths and bodies of apps/mobile (2026-12-10 walkthrough).
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const tokens: Record<string, string> = {};
const outbox: EmailMessage[] = [];
let ipN = 1;
let orgA = "";
let truck101 = "";
let truck102 = "";
let maria = "";
let harjit = "";

const PICKUP = { name: "Guelph DC", address: "1 Main St, Guelph, ON N1H 1A1", latitude: 43.5448, longitude: -80.2482, appointmentAt: null };
const MIDDLE = { kind: "pickup" as const, name: "Kitchener", address: "200 King St W, Kitchener, ON", latitude: 43.4516, longitude: -80.4925, appointmentAt: null, number: "P-2" };
const DROP = { kind: "delivery" as const, name: "London", address: "300 Dundas St, London, ON", latitude: 42.9849, longitude: -81.2453, appointmentAt: null, number: null };
const DELIVERY = { name: "Indy", address: "1 Monument Cir, Indianapolis, IN", latitude: 39.7684, longitude: -86.1581, appointmentAt: null };

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `198.18.31.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.get("set-auth-token")!;
}
/** The phone: a bearer token only (src/api/client.ts). */
const app = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const json = async <T,>(r: Response) => (await r.json()) as T;
type DriverRow = { id: string; name: string; vehicle: { id: string; name: string } | null; load: { id: string; reference: string; status: string } | null; request: { id: string; reference: string; sentAt: string | null } | null };
const driverRow = async (who: string, id: string) => (await json<{ driver: DriverRow }>(await driverGET(app("GET", `/api/drivers/${id}`, who), p(id)))).driver;

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const [a] = await db.insert(schema.organizations).values({ name: "RIO Complete", slug: "own-a" }).returning();
  await db.insert(schema.organizations).values({ name: "Other Fleet", slug: "own-b" });
  orgA = a!.id;
  const mk = (email: string, slug: string, role: "ORG_ADMIN" | "FLEET_MANAGER" | "DISPATCHER" | "VIEWER") => createUserWithMembership({ email, name: email.split("@")[0]!, password: PASSWORD, organizationSlug: slug, role });
  await mk("owner@own.test", "own-a", "ORG_ADMIN");
  await mk("dispatch@own.test", "own-a", "DISPATCHER");
  await mk("viewer@own.test", "own-a", "VIEWER");
  await mk("other@own.test", "own-b", "ORG_ADMIN");
  for (const who of ["owner", "dispatch", "viewer", "other"]) tokens[who] = await signIn(`${who}@own.test`);
  const vs = await db.insert(schema.vehicles).values([{ organizationId: orgA, name: "Truck 101" }, { organizationId: orgA, name: "Truck 102" }]).returning();
  truck101 = vs[0]!.id;
  truck102 = vs[1]!.id;
  const ds = await db
    .insert(schema.drivers)
    .values([
      { organizationId: orgA, name: "Maria Lopez-Fernandez", phone: "+14165550161", vehicleId: truck102, appLink: "active" },
      { organizationId: orgA, name: "Harjit Singh", phone: "+14165550162", appLink: "active" }
    ])
    .returning();
  maria = ds[0]!.id;
  harjit = ds[1]!.id;
  setEmailTransportForTests(async (m) => {
    outbox.push(m);
  });
});
afterAll(async () => {
  setEmailTransportForTests(null);
  await closeDb();
});

describe("vehicle page: assign and unassign the driver (DriverOfVehicle)", () => {
  it("PATCH /drivers/:id {vehicleId} moves the driver to the truck, {vehicleId: null} takes them off", async () => {
    const on = await driverPATCH(app("PATCH", `/api/drivers/${harjit}`, "owner", { vehicleId: truck101 }), p(harjit));
    expect(on.status).toBe(200);
    expect((await driverRow("owner", harjit)).vehicle?.id).toBe(truck101);
    // Another driver onto the same truck: the first one moves off it.
    expect((await driverPATCH(app("PATCH", `/api/drivers/${maria}`, "owner", { vehicleId: truck101 }), p(maria))).status).toBe(200);
    expect((await driverRow("owner", harjit)).vehicle).toBeNull();
    expect((await driverRow("owner", maria)).vehicle?.id).toBe(truck101);
    const off = await driverPATCH(app("PATCH", `/api/drivers/${maria}`, "owner", { vehicleId: null }), p(maria));
    expect(off.status).toBe(200);
    expect((await driverRow("owner", maria)).vehicle).toBeNull();
    // Put the test fleet back: Maria on Truck 102, Harjit on Truck 101.
    await driverPATCH(app("PATCH", `/api/drivers/${maria}`, "owner", { vehicleId: truck102 }), p(maria));
    await driverPATCH(app("PATCH", `/api/drivers/${harjit}`, "owner", { vehicleId: truck101 }), p(harjit));
  });

  it("a viewer can't, another company's driver or truck is a 404 / refused", async () => {
    const r = await driverPATCH(app("PATCH", `/api/drivers/${maria}`, "viewer", { vehicleId: null }), p(maria));
    expect(r.status).toBe(403);
    expect((await json<{ error: { message: string } }>(r)).error.message).toBeTruthy();
    expect((await driverPATCH(app("PATCH", `/api/drivers/${maria}`, "other", { vehicleId: null }), p(maria))).status).toBe(404);
    const [foreign] = await getDb().insert(schema.vehicles).values({ organizationId: (await getDb().select().from(schema.organizations).where(eq(schema.organizations.slug, "own-b")))[0]!.id, name: "Their truck" }).returning();
    expect((await driverPATCH(app("PATCH", `/api/drivers/${maria}`, "owner", { vehicleId: foreign!.id }), p(maria))).status).toBeGreaterThanOrEqual(400);
  });
});

describe("Drivers and Loads agree on a driver's load (bug 17)", () => {
  let po = "";
  it("a load sent to the driver's phone is a request until they accept it", async () => {
    const r = await loadsPOST(app("POST", "/api/loads", "dispatch", { reference: "PO-4470", driverName: "Maria Lopez-Fernandez", driverPhone: "+14165550161", trackingMode: "phone", vehicleId: null, pickup: PICKUP, delivery: DELIVERY, sendInvite: false }));
    expect(r.status).toBe(201);
    po = (await json<{ id: string }>(r)).id;
    const row = await driverRow("owner", maria);
    expect(row.load).toBeNull();
    expect(row.request).toMatchObject({ id: po, reference: "PO-4470" });
    expect(row.request!.sentAt).toBeTruthy();
    // The Loads list says the same: waiting for the driver, no truck.
    const list = await json<{ loads: { id: string; status: string; vehicle: unknown }[] }>(await loadsGET(app("GET", "/api/loads?filter=all", "dispatch")));
    expect(list.loads.find((l) => l.id === po)).toMatchObject({ status: "invited", vehicle: null });
    // The list page and the "No load" filter agree: a driver with a request isn't free.
    const page = await json<{ items: DriverRow[]; counts: Record<string, number> }>(await driversGET(app("GET", "/api/drivers?state=no_load&pageSize=100", "owner")));
    expect(page.items.map((d) => d.id)).not.toContain(maria);
  });

  it("once accepted it is the driver's load and no longer a request", async () => {
    await getDb().update(schema.loads).set({ status: "tracking", acceptedAt: new Date() }).where(eq(schema.loads.id, po));
    const row = await driverRow("owner", maria);
    expect(row.load).toMatchObject({ id: po, reference: "PO-4470", status: "tracking" });
    expect(row.request).toBeNull();
  });
});

describe("loads from the app", () => {
  let single = "";
  let multi = "";
  it("creates a single-stop truck load for a driver (new.tsx body)", async () => {
    const r = await loadsPOST(
      app("POST", "/api/loads", "dispatch", { reference: "L-2001", customerName: "Metro Foods", pickupNumber: "PU-1", deliveryNumber: null, carrierName: null, driverName: "Harjit Singh", driverPhone: "+14165550162", notes: null, intermediateStops: [], pickup: PICKUP, delivery: DELIVERY, trackingMode: "vehicle", vehicleId: truck101, sendInvite: false })
    );
    expect(r.status).toBe(201);
    single = (await json<{ id: string }>(r)).id;
    const l = await json<{ status: string; vehicle: { id: string } | null; trackingMode: string }>(await loadGET(app("GET", `/api/loads/${single}`, "viewer"), p(single)));
    expect(l).toMatchObject({ status: "tracking", trackingMode: "vehicle", vehicle: { id: truck101 } });
    // On a truck: the driver's own load straight away.
    expect((await driverRow("owner", harjit)).load?.id).toBe(single);
  });

  it("creates a load with several pickups and deliveries", async () => {
    const r = await loadsPOST(app("POST", "/api/loads", "dispatch", { reference: "L-2002", driverName: "Harjit Singh", driverPhone: "+14165550162", intermediateStops: [MIDDLE, DROP], pickup: PICKUP, delivery: DELIVERY, trackingMode: "phone", vehicleId: null, sendInvite: false }));
    expect(r.status).toBe(201);
    multi = (await json<{ id: string }>(r)).id;
    const l = await json<{ intermediateStops: { kind: string; number?: string | null }[] }>(await loadGET(app("GET", `/api/loads/${multi}`, "dispatch"), p(multi)));
    expect(l.intermediateStops.map((s) => s.kind)).toEqual(["pickup", "delivery"]);
    expect(l.intermediateStops[0]!.number).toBe("P-2");
  });

  it("a viewer can't create, a duplicate number gets a plain message", async () => {
    expect((await loadsPOST(app("POST", "/api/loads", "viewer", { reference: "L-9", driverPhone: "+14165550162", pickup: PICKUP, delivery: DELIVERY }))).status).toBe(403);
    const dup = await loadsPOST(app("POST", "/api/loads", "dispatch", { reference: "L-2002", driverPhone: "+14165550162", pickup: PICKUP, delivery: DELIVERY, sendInvite: false }));
    expect(dup.status).toBe(409);
    expect((await json<{ error: { message: string } }>(dup)).error.message).toMatch(/L-2002/);
  });

  it("edits a load under way: stops ahead change, the pickup and reached stops can't (edit.tsx)", async () => {
    await getDb().update(schema.loads).set({ status: "in_transit", stopIndex: 2, acceptedAt: new Date() }).where(eq(schema.loads.id, multi));
    // Time only on the final delivery, keeping its own radius (mainStopPatch).
    const ok = await loadPATCH(app("PATCH", `/api/loads/${multi}`, "dispatch", { delivery: { ...DELIVERY, radiusM: 900, timeZone: null, appointmentAt: "2026-12-12T15:00:00.000Z" }, notes: "Dock 4" }), p(multi));
    expect(ok.status).toBe(200);
    const after = await json<{ delivery: { radiusM: number; appointmentAt: string }; notes: string }>(ok);
    expect(after.delivery).toMatchObject({ radiusM: 900, appointmentAt: "2026-12-12T15:00:00.000Z" });
    expect(after.notes).toBe("Dock 4");
    const pickup = await loadPATCH(app("PATCH", `/api/loads/${multi}`, "dispatch", { pickup: { ...PICKUP, address: "2 Main St, Guelph, ON" } }), p(multi));
    expect(pickup.status).toBe(400);
    expect((await json<{ error: { message: string } }>(pickup)).error.message).toMatch(/pickup can't be changed/i);
    // Drop the reached Kitchener pickup: refused in words.
    const reached = await loadPATCH(app("PATCH", `/api/loads/${multi}`, "dispatch", { intermediateStops: [DROP] }), p(multi));
    expect(reached.status).toBe(409);
    expect((await json<{ error: { message: string } }>(reached)).error.message).toMatch(/already reached/i);
  });

  it("changes the driver and truck on a load (ChangeDriverSheet bodies)", async () => {
    // Before pickup, to a driver with a truck: follows the truck.
    const r = await loadsPOST(app("POST", "/api/loads", "dispatch", { reference: "L-2003", driverName: "Harjit Singh", driverPhone: "+14165550162", pickup: PICKUP, delivery: DELIVERY, trackingMode: "phone", vehicleId: null, sendInvite: false }));
    const id = (await json<{ id: string }>(r)).id;
    const toTruck = await loadPATCH(app("PATCH", `/api/loads/${id}`, "dispatch", { driverName: "Maria Lopez-Fernandez", driverPhone: "+14165550161", trackingMode: "vehicle", vehicleId: truck102 }), p(id));
    expect(toTruck.status).toBe(200);
    expect(await json(toTruck)).toMatchObject({ trackingMode: "vehicle", vehicle: { id: truck102 }, driverName: "Maria Lopez-Fernandez", status: "tracking" });
    // Back to a phone: waits for the driver again.
    const toPhone = await loadPATCH(app("PATCH", `/api/loads/${id}`, "dispatch", { driverName: "Harjit Singh", driverPhone: "+14165550162", trackingMode: "phone" }), p(id));
    expect(toPhone.status).toBe(200);
    expect(await json(toPhone)).toMatchObject({ trackingMode: "phone", vehicle: null, status: "invited" });
    // Under way the way it is followed can't change; the server says so in words.
    await getDb().update(schema.loads).set({ status: "in_transit" }).where(eq(schema.loads.id, id));
    const late = await loadPATCH(app("PATCH", `/api/loads/${id}`, "dispatch", { trackingMode: "vehicle", vehicleId: truck101 }), p(id));
    expect(late.status).toBe(400);
    expect((await json<{ error: { message: string } }>(late)).error.message).toMatch(/before pickup/i);
    // A truck load moved to another truck while under way.
    const moved = await loadPATCH(app("PATCH", `/api/loads/${single}`, "dispatch", { driverName: "Maria Lopez-Fernandez", driverPhone: "+14165550161", vehicleId: truck102 }), p(single));
    expect(moved.status).toBe(200);
    expect(await json(moved)).toMatchObject({ vehicle: { id: truck102 } });
    // A viewer can't; another company gets a 404.
    expect((await loadPATCH(app("PATCH", `/api/loads/${id}`, "viewer", { driverName: "X" }), p(id))).status).toBe(403);
    expect((await loadPATCH(app("PATCH", `/api/loads/${id}`, "other", { driverName: "X" }), p(id))).status).toBe(404);
  });

  it("emails the packet: the whole packet, pickup, delivery and chosen files (PacketSheet bodies)", async () => {
    const h = { authorization: `Bearer ${tokens.dispatch}` };
    const upload = async (itemKey: string) => {
      const fd = new FormData();
      fd.set("itemKey", itemKey);
      fd.set("file", new Blob([new Uint8Array(PNG)]), "scan.png");
      const r = await docPOST(new Request(`${BASE}/api/loads/${single}/documents`, { method: "POST", headers: h, body: fd }), p(single));
      expect(r.status).toBeLessThan(300);
      return json<{ items: { key: string; docs: { id: string }[] }[] }>(r);
    };
    await upload("delivery_pod");
    const pw = await upload("pickup_bol");
    const bol = pw.items.find((i) => i.key === "pickup_bol")!.docs[0]!.id;
    const send = (body: unknown) => packetPOST(app("POST", `/api/loads/${single}/packet`, "dispatch", body), p(single));
    for (const body of [{ to: ["customer@example.test"], part: "all" }, { to: ["customer@example.test"], part: "pickup" }, { to: ["customer@example.test"], part: "delivery" }, { to: ["customer@example.test"], part: "custom", documentIds: [bol] }]) {
      outbox.length = 0;
      const r = await send(body);
      expect(r.status).toBe(200);
      expect((await json<{ sentTo: string[] }>(r)).sentTo).toEqual(["customer@example.test"]);
      expect(outbox).toHaveLength(1);
    }
    // Plain refusals: nothing chosen, a bad address, a viewer.
    expect((await send({ to: ["customer@example.test"], part: "custom", documentIds: [] })).status).toBe(400);
    expect((await send({ to: ["not-an-email"], part: "all" })).status).toBe(400);
    expect((await packetPOST(app("POST", "/x", "viewer", { to: ["customer@example.test"] }), p(single))).status).toBe(403);
  });

  it("cancels a load (status: cancel); an ended load keeps its details editable, its stops and driver locked", async () => {
    const r = await statusPOST(app("POST", `/api/loads/${multi}/status`, "dispatch", { action: "cancel" }), p(multi));
    expect(r.status).toBe(200);
    const l = await json<{ status: string }>(await loadGET(app("GET", `/api/loads/${multi}`, "dispatch"), p(multi)));
    expect(l.status).toBe("cancelled");
    const edit = await loadPATCH(app("PATCH", `/api/loads/${multi}`, "dispatch", { notes: "x", customerName: "Metro Foods" }), p(multi));
    expect(edit.status).toBe(200);
    expect(await json<{ notes: string; customerName: string; status: string }>(edit)).toMatchObject({ notes: "x", customerName: "Metro Foods", status: "cancelled" });
    const locked = await loadPATCH(app("PATCH", `/api/loads/${multi}`, "dispatch", { driverName: "Someone Else" }), p(multi));
    expect(locked.status).toBe(400);
    expect((await json<{ error: { message: string } }>(locked)).error.message).toMatch(/ended/i);
    expect((await statusPOST(app("POST", `/api/loads/${single}/status`, "viewer", { action: "cancel" }), p(single))).status).toBe(403);
  });
});

describe("vehicles and alerts from the app", () => {
  it("adds and edits a vehicle with the bearer token; a dispatcher can't", async () => {
    const add = await vehiclesPOST(app("POST", "/api/vehicles", "owner", { name: "Truck 103", type: "truck", licensePlate: "ONT 1003" }));
    expect(add.status).toBe(201);
    const v = (await json<{ vehicle: { id: string } }>(add)).vehicle;
    const edit = await vehiclePATCH(app("PATCH", `/api/vehicles/${v.id}`, "owner", { name: "Truck 103 (reefer)" }), p(v.id));
    expect(edit.status).toBe(200);
    expect((await vehiclesPOST(app("POST", "/api/vehicles", "dispatch", { name: "Nope" }))).status).toBe(403);
    expect((await vehiclePATCH(app("PATCH", `/api/vehicles/${v.id}`, "other", { name: "Mine" }), p(v.id))).status).toBe(404);
  });

  it("lists alerts and marks them read; a viewer reads but can't mark", async () => {
    const [e] = await getDb().insert(schema.alertEvents).values({ organizationId: orgA, ruleName: "Highway limit", type: "speeding", vehicleId: truck101, occurredAt: new Date(), details: { speedKph: 120 } }).returning();
    const list = await alertsGET(app("GET", "/api/alerts?limit=40&unacknowledged=1", "viewer"));
    expect(list.status).toBe(200);
    const body = await json<{ events: { id: number }[]; unacknowledged: number }>(list);
    expect(body.events.map((x) => x.id)).toContain(e!.id);
    expect(body.unacknowledged).toBe(1);
    expect((await ackPOST(app("POST", "/api/alerts/acknowledge", "viewer", { ids: [e!.id] }))).status).toBe(403);
    expect((await ackPOST(app("POST", "/api/alerts/acknowledge", "dispatch", { ids: [e!.id] }))).status).toBe(200);
    expect((await json<{ unacknowledged: number }>(await alertsGET(app("GET", "/api/alerts?limit=40", "viewer")))).unacknowledged).toBe(0);
    expect((await ackPOST(app("POST", "/api/alerts/acknowledge", "owner", { all: true }))).status).toBe(200);
  });
});
