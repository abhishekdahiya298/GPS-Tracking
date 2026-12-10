/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed HTTP answers in a test harness */
/**
 * Concurrency: two dispatchers on one load, a driver tapping Accept and Decline, double submits
 * past plan limits, re-dispatch to another driver mid-route.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, BUFFALO, driverSignIn, freePhone, H, orgOf, SEED, signIn, sql, stop, uniq } from "./helpers";

let admin: string;
let dispatch: string;
let broker: string;
beforeAll(async () => {
  admin = await signIn("matrix-tz-admin@example.com");
  dispatch = await signIn("matrix-tz-dispatch@example.com");
  broker = await signIn("demo-plan-rio-broker-admin@example.com");
});
afterAll(async () => {
  await sql.end();
});

async function brokerLoadFor(phone: string, extra: Record<string, unknown> = {}) {
  const r = await api(broker, "POST", "/api/loads", {
    reference: `EDGE-C-${uniq()}`,
    pickup: stop({ appointmentAt: new Date(Date.now() + 30 * H).toISOString() }),
    delivery: stop(BUFFALO),
    trackingMode: "phone",
    driverPhone: phone,
    driverConsent: true,
    sendInvite: false,
    ...extra
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}

describe("two dispatchers edit the same load", () => {
  it("the second save from a stale form doesn't silently undo the first one's new delivery time (bugs-edge.md#E-10)", async () => {
    const made = await api(admin, "POST", "/api/loads", { reference: `EDGE-LU-${uniq()}`, pickup: stop({ appointmentAt: new Date(Date.now() + 20 * H).toISOString() }), delivery: stop({ ...BUFFALO, appointmentAt: new Date(Date.now() + 30 * H).toISOString() }), trackingMode: "vehicle", vehicleId: SEED.vehicles.t703.id, sendInvite: false });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    const { body: before } = await api(admin, "GET", `/api/loads/${id}`);
    const strip = (s: any) => ({ name: s.name, address: s.address, latitude: s.latitude, longitude: s.longitude, radiusM: s.radiusM, appointmentAt: s.appointmentAt });
    const moved = new Date(new Date(before.delivery.appointmentAt).getTime() + 3 * H).toISOString();
    // Dispatcher A moves the delivery appointment 3 h later.
    const a = await api(admin, "PATCH", `/api/loads/${id}`, { delivery: { ...strip(before.delivery), appointmentAt: moved } });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    // Dispatcher B, whose Edit load popup was opened before, saves a note (the popup sends every field,
    // and the version it was opened on).
    const b = await api(dispatch, "PATCH", `/api/loads/${id}`, { notes: `Gate code 1234 ${uniq()}`, delivery: strip(before.delivery), version: before.version });
    const { body: after } = await api(admin, "GET", `/api/loads/${id}`);
    await api(admin, "POST", `/api/loads/${id}/status`, { action: "cancel" });
    expect(b.status, JSON.stringify(b.body)).toBe(409);
    expect(b.body.error.message).toBe("Someone else changed this load — reload to see their changes");
    expect(after.delivery.appointmentAt).toBe(moved);
  });

  it("a save with the current version (or none, older apps) goes through and bumps the version", async () => {
    const made = await api(admin, "POST", "/api/loads", { reference: `EDGE-LV-${uniq()}`, pickup: stop(), delivery: stop(BUFFALO), trackingMode: "vehicle", vehicleId: SEED.vehicles.t703.id, sendInvite: false });
    const id = made.body.id as string;
    const v0 = (await api(admin, "GET", `/api/loads/${id}`)).body.version as number;
    expect((await api(dispatch, "PATCH", `/api/loads/${id}`, { notes: "one", version: v0 })).status).toBe(200);
    expect((await api(dispatch, "PATCH", `/api/loads/${id}`, { notes: "two" })).status).toBe(200);
    expect((await api(admin, "GET", `/api/loads/${id}`)).body.version).toBe(v0 + 2);
    await api(admin, "POST", `/api/loads/${id}/status`, { action: "cancel" });
  });
});

describe("driver taps Accept and Decline at once", () => {
  it("the load ends up either accepted or declined, never both (and a declined load isn't billed) (bugs-edge.md#E-08)", async () => {
    const phone = SEED.drivers.ben.phone;
    const ben = await driverSignIn(phone);
    const bad: string[] = [];
    for (let i = 0; i < 6; i++) {
      await freePhone(phone);
      const id = await brokerLoadFor(phone);
      await Promise.all([api(ben, "POST", `/api/driver-app/loads/${id}`, { action: "accept" }), api(ben, "POST", `/api/driver-app/loads/${id}`, { action: "decline" })]);
      const [row] = await sql<{ status: string; accepted: boolean; billed: boolean }[]>`
        select status, accepted_at is not null as accepted, exists (select 1 from billable_loads b where b.load_id = l.id) as billed from loads l where id = ${id}`;
      if (row!.status === "declined" && (row!.accepted || row!.billed)) bad.push(`${id}: declined but accepted=${row!.accepted} billed=${row!.billed}`);
    }
    expect(bad).toEqual([]);
  });

  it("accepting twice is harmless (one accepted event, one billable load)", async () => {
    const phone = SEED.drivers.ben.phone;
    await freePhone(phone);
    const ben = await driverSignIn(phone);
    const id = await brokerLoadFor(phone);
    const rs = await Promise.all([1, 2, 3].map(() => api(ben, "POST", `/api/driver-app/loads/${id}`, { action: "accept" })));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    const [{ n }] = await sql<[{ n: number }]>`select count(*)::int as n from load_events where load_id = ${id} and type = 'accepted'`;
    const [{ b }] = await sql<[{ b: number }]>`select count(*)::int as b from billable_loads where load_id = ${id}`;
    expect(n).toBe(1);
    expect(b).toBe(1);
    await api(broker, "POST", `/api/loads/${id}/status`, { action: "cancel" });
  });

  it("the owner cancels while the driver accepts: the load stays cancelled", async () => {
    const phone = SEED.drivers.ben.phone;
    await freePhone(phone);
    const ben = await driverSignIn(phone);
    const id = await brokerLoadFor(phone);
    await Promise.all([api(broker, "POST", `/api/loads/${id}/status`, { action: "cancel" }), api(ben, "POST", `/api/driver-app/loads/${id}`, { action: "accept" })]);
    const [row] = await sql<{ status: string }[]>`select status from loads where id = ${id}`;
    expect(["cancelled"]).toContain(row!.status);
  });
});

describe("re-dispatch to another driver mid-route", () => {
  it("a picked-up load given to a driver who declines stays open for the next driver (bugs-edge.md#E-09)", async () => {
    const ben = SEED.drivers.ben.phone;
    const aisha = SEED.drivers.aisha.phone;
    await freePhone(ben);
    await freePhone(aisha);
    const benT = await driverSignIn(ben);
    const id = await brokerLoadFor(ben, { pickup: stop() });
    expect((await api(benT, "POST", `/api/driver-app/loads/${id}`, { action: "accept" })).status).toBe(200);
    const t0 = Date.now();
    const rep = (lat: number, lng: number, dt: number) =>
      api(benT, "POST", "/api/driver-app/report", { points: [{ latitude: lat, longitude: lng, recordedAt: new Date(t0 + dt).toISOString(), accuracyM: 10, speedKph: 0 }], permission: "always", locationEnabled: true });
    await rep(43.65, -79.38, -60_000);
    await rep(43.4, -79.2, -30_000);
    const [mid] = await sql<{ status: string }[]>`select status from loads where id = ${id}`;
    expect(mid!.status).toBe("in_transit");
    // Ben's truck broke down: the broker gives the load to Aisha, who says no.
    expect((await api(broker, "PATCH", `/api/loads/${id}`, { driverPhone: aisha, driverName: "Aisha Khan" })).status).toBe(200);
    const aishaT = await driverSignIn(aisha);
    expect((await api(aishaT, "POST", `/api/driver-app/loads/${id}`, { action: "decline" })).status).toBe(200);
    // Back with the broker, "Needs a driver", still on the road.
    const [handed] = await sql<{ status: string; driver_phone: string | null }[]>`select status, driver_phone from loads where id = ${id}`;
    expect(handed).toEqual({ status: "in_transit", driver_phone: null });
    // The freight is still on the road: the broker must be able to give it to Carlos.
    const again = await api(broker, "PATCH", `/api/loads/${id}`, { driverPhone: SEED.drivers.carlos.phone, driverName: "Carlos Mendez" });
    expect(again.status).toBe(200);
  });
});

describe("double submits past plan limits", () => {
  const email = "demo-plan-free-basic-admin@example.com"; // Free Basic: 2 vehicles, 5 loads a month
  let org: string;
  let token: string;
  beforeAll(async () => {
    org = await orgOf(email);
    token = await signIn(email);
    await sql`delete from loads where organization_id = ${org} and created_at > now() - interval '40 days'`;
    await sql`delete from vehicles where organization_id = ${org}`;
  });

  it("eight quick Add vehicle submits can't pass the plan's 2 vehicles (bugs-edge.md#E-11)", async () => {
    await Promise.all([...Array(8)].map((_, i) => api(token, "POST", "/api/vehicles", { name: `Race ${i} ${uniq()}` })));
    const [{ n }] = await sql<[{ n: number }]>`select count(*)::int as n from vehicles where organization_id = ${org}`;
    expect(n).toBeLessThanOrEqual(2);
  });

  it("twenty quick New load submits can't pass the plan's 5 loads a month (bugs-edge.md#E-11)", async () => {
    await Promise.all(
      [...Array(20)].map((_, i) => api(token, "POST", "/api/loads", { reference: `RACE-${i}-${uniq()}`, pickup: stop(), delivery: stop(BUFFALO), trackingMode: "phone", driverPhone: "+14165550999", sendInvite: false }))
    );
    const [{ n }] = await sql<[{ n: number }]>`select count(*)::int as n from loads where organization_id = ${org} and created_at > now() - interval '1 day'`;
    expect(n).toBeLessThanOrEqual(5);
  });

  it("the same load reference submitted twice at once makes one load", async () => {
    const ref = `DUP-${uniq()}`;
    const admin2 = await signIn("matrix-tz-admin@example.com");
    const rs = await Promise.all([1, 2].map(() => api(admin2, "POST", "/api/loads", { reference: ref, pickup: stop(), delivery: stop(BUFFALO), trackingMode: "vehicle", vehicleId: SEED.vehicles.t703.id, sendInvite: false })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    const created = rs.find((r) => r.status === 201)!;
    await api(admin2, "POST", `/api/loads/${created.body.id}/status`, { action: "cancel" });
  });
});
