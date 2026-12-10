import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCustomer } from "@/lib/customers";
import { createDriver, updateDriver } from "@/lib/drivers";
import { listPlans } from "@/lib/plans";
import { setPushTransportForTests, type PushMessage } from "@/lib/push";
import { POST as startPOST } from "@/app/api/driver-app/phone/start/route";
import { POST as verifyPOST } from "@/app/api/driver-app/phone/verify/route";
import { GET as meGET } from "@/app/api/driver-app/me/route";
import { PUT as pushPUT } from "@/app/api/driver-app/push/route";
import { GET as requestsGET } from "@/app/api/driver-app/requests/route";
import { POST as respondPOST } from "@/app/api/driver-app/requests/[id]/route";
import { GET as vehicleDocsGET } from "@/app/api/driver-app/vehicle-documents/route";

/**
 * The owner assigns a truck to a driver; the driver app's Today shows it in "Assigned vehicle" (D3B).
 * Bug (2026-12-10): a driver who had their own free account before a company added them stayed
 * signed in on that account after accepting, so /api/driver-app/me read the hidden home row (no
 * truck) and Today kept saying "No vehicle assigned".
 */
const BASE = "http://localhost:3000";
const meta = { ipAddress: null, userAgent: null };
const PUSH = "ExponentPushToken[vehicle-test-phone-xxxxx]";
let ip = 1;
let rootId = "";
let orgA = "";
let orgB = "";
let truckA = "";
let truckB = "";
const sent: PushMessage[] = [];

const post = (path: string, body: unknown, bearer = "") =>
  new Request(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `100.64.7.${(ip++ % 250) + 1}`, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) });
const put = (path: string, body: unknown, bearer: string) =>
  new Request(`${BASE}${path}`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` }, body: JSON.stringify(body) });
const get = (path: string, bearer: string) => new Request(`${BASE}${path}`, { headers: { authorization: `Bearer ${bearer}` } });
const ctx = (organizationId: string) => ({ userId: rootId, organizationId, role: "ORG_ADMIN" as const, isSuperAdmin: true });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

type Me = { company: { name: string }; link: string; vehicle: { id: string; name: string; company?: { name: string } } | null };
const me = async (token: string) => {
  const res = await meGET(get("/api/driver-app/me", token));
  expect(res.status).toBe(200);
  return (await res.json()) as Me;
};

async function signUp(phone: string, name?: string): Promise<string> {
  const s = await startPOST(post("/api/driver-app/phone/start", { phone }));
  const { testCode } = (await s.json()) as { testCode: string };
  const v = await verifyPOST(post("/api/driver-app/phone/verify", { phone, code: testCode, name, device: { platform: "ios" } }));
  expect(v.status).toBe(201);
  const token = ((await v.json()) as { token: string }).token;
  expect((await pushPUT(put("/api/driver-app/push", { token: PUSH }, token))).status).toBeLessThan(300);
  return token;
}

/**
 * The owner's "Change vehicle" / "Assign driver" (web drivers and vehicles pages, owner app F7) all
 * PATCH /api/drivers/:id {vehicleId}, which is updateDriver for the signed-in company.
 */
async function ownerAssigns(organizationId: string, driverId: string, vehicleId: string | null) {
  await updateDriver(ctx(organizationId), driverId, { vehicleId }, meta);
}

async function addTruck(organizationId: string, name: string) {
  const [v] = await getDb().insert(schema.vehicles).values({ organizationId, name, type: "truck", licensePlate: `P-${name.replace(/\D/g, "")}` }).returning({ id: schema.vehicles.id });
  return v!.id;
}

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, phone_codes restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((p) => [p.name, p.id]));
  const [root] = await db.insert(schema.users).values({ email: "root@veh.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  rootId = root!.id;
  orgA = (await createCustomer(rootId, { name: "Dhillon Transport", slug: "dhillon-transport", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["Free Basic"], admin: { email: "a@veh.test", name: "A" } }, meta)).organizationId;
  orgB = (await createCustomer(rootId, { name: "Bravo Haul", slug: "bravo-haul", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["Free Basic"], admin: { email: "b@veh.test", name: "B" } }, meta)).organizationId;
  truckA = await addTruck(orgA, "Truck 101");
  truckB = await addTruck(orgB, "Truck 202");
  setPushTransportForTests(async (messages) => {
    sent.push(...messages);
    return messages.map(() => ({ ok: true, unregistered: false }));
  });
});
afterAll(async () => {
  setPushTransportForTests(null);
  await closeDb();
});

describe("driver app: the truck the company assigned", () => {
  it("own account first, then a company adds the number; after Accept, the truck the owner assigns shows on Today", async () => {
    const token = await signUp("+14165550161", "Harpreet Dhillon");
    expect(await me(token)).toMatchObject({ link: "self", vehicle: null });

    const d = await createDriver(ctx(orgA), { name: "Harpreet", phone: "+14165550161" } as never, meta);
    const reqs = (await (await requestsGET(get("/api/driver-app/requests", token))).json()) as { requests: { id: string }[] };
    expect(reqs.requests.map((r) => r.id)).toEqual([d.id]);
    expect((await respondPOST(post(`/api/driver-app/requests/${d.id}`, { accept: true }, token), params(d.id))).status).toBe(200);

    sent.length = 0;
    await ownerAssigns(orgA, d.id, truckA);

    // Same sign-in (no sign-out/in): Today shows the company and its truck.
    const after = await me(token);
    expect(after).toMatchObject({ company: { name: "Dhillon Transport" }, link: "active", vehicle: { id: truckA, name: "Truck 101" } });
    // The driver is told.
    expect(sent).toEqual([expect.objectContaining({ to: PUSH, body: "Dhillon Transport assigned you Truck 101", data: expect.objectContaining({ type: "vehicle_assigned" }) })]);
    // Truck documents (same card) agree.
    const docs = (await (await vehicleDocsGET(get("/api/driver-app/vehicle-documents", token))).json()) as { assignments: { id: string }[] };
    expect(docs.assignments.map((a) => a.id)).toEqual([truckA]);

    // Unassigned: back to "No vehicle assigned"; no push for an unassignment.
    sent.length = 0;
    await ownerAssigns(orgA, d.id, null);
    expect((await me(token)).vehicle).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("works for two companies: the other company's truck shows when this sign-in's company gave none", async () => {
    const token = await signUp("+14165550162", "Gurpreet Singh");
    const a = await createDriver(ctx(orgA), { name: "Gurpreet", phone: "+14165550162" } as never, meta);
    const b = await createDriver(ctx(orgB), { name: "Gurpreet S", phone: "+14165550162" } as never, meta);
    for (const id of [a.id, b.id]) expect((await respondPOST(post(`/api/driver-app/requests/${id}`, { accept: true }, token), params(id))).status).toBe(200);
    const home = (await me(token)).company.name;
    const other = home === "Dhillon Transport" ? { org: orgB, row: b.id, truck: truckB, name: "Truck 202", company: "Bravo Haul" } : { org: orgA, row: a.id, truck: truckA, name: "Truck 101", company: "Dhillon Transport" };
    await ownerAssigns(other.org, other.row, other.truck);
    expect((await me(token)).vehicle).toMatchObject({ id: other.truck, name: other.name, company: { name: other.company } });
  });

  it("a company the driver hasn't accepted can't put its truck on the driver's Today, and sends no push", async () => {
    const token = await signUp("+14165550163", "Navdeep Gill");
    const b = await createDriver(ctx(orgB), { name: "Navdeep", phone: "+14165550163" } as never, meta);
    const truck = await addTruck(orgB, "Truck 303");
    sent.length = 0;
    await ownerAssigns(orgB, b.id, truck);
    expect(await me(token)).toMatchObject({ link: "self", vehicle: null });
    expect(sent).toHaveLength(0);
    const [row] = await getDb().select({ appLink: schema.drivers.appLink }).from(schema.drivers).where(eq(schema.drivers.id, b.id));
    expect(row!.appLink).toBe("pending");
  });
});
