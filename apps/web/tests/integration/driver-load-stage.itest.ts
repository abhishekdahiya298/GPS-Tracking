import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { POST as createPOST } from "@/app/api/loads/route";
import { GET as loadGET } from "@/app/api/loads/[id]/route";
import { POST as statusPOST } from "@/app/api/loads/[id]/status/route";
import { driverPhone } from "./driver-app-client";

/**
 * The driver sets the load's status by hand in the app:
 * POST /api/driver-app/loads/:id { action: "stage", stage }.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
let cookie = "";
const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: null, address: "1 Rue Notre-Dame, Montreal, QC", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };
const req = (method: string, path: string, body?: unknown) => new Request(`${BASE}${path}`, { method, headers: { cookie, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
async function create(reference: string, phone: string) {
  const res = await createPOST(req("POST", "/api/loads", { reference, carrierName: "Fast Freight", driverName: "Sam Driver", driverPhone: phone, pickup: PICKUP, delivery: DELIVERY }));
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; driverLink: string };
}
const sam = driverPhone();
const other = driverPhone();
const row = async (id: string) => (await getDb().select().from(schema.loads).where(eq(schema.loads.id, id)))[0]!;
const lastEvent = async (id: string) => (await getDb().select().from(schema.loadEvents).where(eq(schema.loadEvents.loadId, id)).orderBy(desc(schema.loadEvents.at), desc(schema.loadEvents.id)).limit(1))[0]!;

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  await db.insert(schema.organizations).values([{ name: "Northbound Brokerage", slug: "broker-a" }]);
  await createUserWithMembership({ email: "dispatch@a.test", name: "dispatch", password: PASSWORD, organizationSlug: "broker-a", role: "DISPATCHER" });
  const res = await getAuth().handler(new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "198.18.9.1" }, body: JSON.stringify({ email: "dispatch@a.test", password: PASSWORD }) }));
  expect(res.status).toBe(200);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});
afterAll(async () => {
  await closeDb();
});

describe("driver app: change the load's status by hand", () => {
  let id: string;

  it("needs a sign-in, and not before the driver accepted", async () => {
    const made = await create("S-1", "(416) 555-0141");
    id = made.id;
    // Not signed in.
    expect((await sam.answer(id, "stage", { stage: "in_transit" })).status).toBe(401);
    await sam.signIn(made.driverLink);
    const res = await sam.answer(id, "stage", { stage: "in_transit" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/Accept this load first/);
    expect((await row(id)).status).toBe("invited");
  });

  it("another driver gets 404, before and after accept", async () => {
    const theirs = await create("S-2", "(416) 555-0142");
    await other.signIn(theirs.driverLink);
    expect((await other.answer(id, "stage", { stage: "in_transit" })).status).toBe(404);
    expect((await sam.answer(id, "accept")).status).toBe(200);
    expect((await other.answer(id, "stage", { stage: "in_transit" })).status).toBe(404);
    expect((await sam.answer("not-a-uuid", "stage", { stage: "in_transit" })).status).toBe(404);
    expect((await row(id)).status).toBe("tracking");
  });

  it("the driver sets any stage, forward or back, with the same events as the company, marked as the driver's", async () => {
    // A stage is needed, and only the four the driver may set.
    expect((await sam.answer(id, "stage")).status).toBe(400);
    expect((await sam.answer(id, "stage", { stage: "delivered" })).status).toBe(400);
    // The one it is in is refused.
    expect((await sam.answer(id, "stage", { stage: "tracking" })).status).toBe(400);

    const res = await sam.answer(id, "stage", { stage: "in_transit" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { loads: { id: string; status: string }[]; requests: unknown[] };
    expect(body.loads.find((l) => l.id === id)?.status).toBe("in_transit");
    expect(await row(id)).toMatchObject({ status: "in_transit", stopIndex: 1, endedAt: null });
    expect(await lastEvent(id)).toMatchObject({ type: "departed_pickup", actorUserId: null, detail: { manual: true, by: "driver" } });
    const [audit] = await getDb().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "load.driver_stage_set"), eq(schema.auditLogs.targetId, id))).orderBy(desc(schema.auditLogs.occurredAt)).limit(1);
    expect(audit?.metadata).toMatchObject({ via: "app", from: "tracking", to: "in_transit" });

    // Back to the pickup, then to the delivery.
    expect((await sam.answer(id, "stage", { stage: "at_pickup" })).status).toBe(200);
    expect(await row(id)).toMatchObject({ status: "at_pickup", stopIndex: 0 });
    expect(await lastEvent(id)).toMatchObject({ type: "arrived_pickup", detail: { manual: true, by: "driver" } });
    expect((await sam.answer(id, "stage", { stage: "at_delivery" })).status).toBe(200);
    expect(await row(id)).toMatchObject({ status: "at_delivery", stopIndex: 1 });
    // Back to "Heading to pickup" marks no arrival: a status line on the timeline instead.
    expect((await sam.answer(id, "stage", { stage: "tracking" })).status).toBe(200);
    expect(await lastEvent(id)).toMatchObject({ type: "updated", detail: { manual: true, by: "driver", status: "tracking" } });

    // The dispatcher's timeline says who set it; their own change says "by hand".
    expect((await statusPOST(req("POST", `/api/loads/${id}/status`, { action: "stage", stage: "at_pickup" }), p(id))).status).toBe(200);
    const detail = (await (await loadGET(req("GET", `/api/loads/${id}`), p(id))).json()) as { events: { type: string; setBy?: string; setStatus?: string; actorName: string | null }[] };
    expect(detail.events.filter((e) => e.setBy === "driver").map((e) => e.type)).toEqual(["departed_pickup", "arrived_pickup", "arrived_delivery", "updated"]);
    expect(detail.events.find((e) => e.type === "updated" && e.setBy === "driver")?.setStatus).toBe("tracking");
    expect(detail.events.at(-1)).toMatchObject({ type: "arrived_pickup", setBy: "hand", actorName: "dispatch" });
    expect(detail.events.find((e) => e.type === "accepted")?.setBy).toBeUndefined();
  });

  it("a change that lost a race is a conflict, not a silent overwrite", async () => {
    const { applyManualStage } = await import("@/lib/load-stage");
    const stale = { ...(await row(id)), status: "in_transit" as const };
    await expect(applyManualStage(stale, "at_delivery", { actorUserId: null, detail: { manual: true, by: "driver" } })).rejects.toMatchObject({ status: 409 });
    expect((await row(id)).status).toBe("at_pickup");
  });

  it("not after the load ended", async () => {
    expect((await sam.answer(id, "stage", { stage: "in_transit" })).status).toBe(200);
    expect((await sam.answer(id, "delivered")).status).toBe(200);
    const res = await sam.answer(id, "stage", { stage: "at_delivery" });
    expect(res.status).toBe(400);
    expect((await row(id)).status).toBe("delivered");
    // A cancelled load is off the driver's list altogether.
    const gone = await create("S-3", "(416) 555-0141");
    expect((await sam.answer(gone.id, "accept")).status).toBe(200);
    expect((await statusPOST(req("POST", `/api/loads/${gone.id}/status`, { action: "cancel" }), p(gone.id))).status).toBe(200);
    expect((await sam.answer(gone.id, "stage", { stage: "in_transit" })).status).toBe(404);
    expect((await row(gone.id)).status).toBe("cancelled");
  });
});
