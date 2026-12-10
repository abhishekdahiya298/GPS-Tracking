/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed HTTP answers in a test harness */
/**
 * Input robustness on the APIs the web and the phone app use: odd input is a 4xx with a plain
 * message, never a 500; names with HTML or emoji are stored as typed and escaped where shown.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, BUFFALO, captured, capturedSince, driverSignIn, SEED, signIn, sql, stop, uniq } from "./helpers";

let admin: string;
beforeAll(async () => {
  admin = await signIn("matrix-tz-admin@example.com");
});
afterAll(async () => {
  await sql.end();
});

const plain = (r: { status: number; body: any }) => {
  expect(r.status, JSON.stringify(r.body)).toBeGreaterThanOrEqual(400);
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(500);
  expect(typeof r.body?.error?.message).toBe("string");
};

describe("invalid ids", () => {
  it("every load sub-route answers a non-UUID id with 404, not 500", async () => {
    for (const [m, p] of [
      ["GET", "/api/loads/not-a-uuid"],
      ["GET", "/api/loads/not-a-uuid/paperwork"],
      ["GET", "/api/drivers/not-a-uuid"],
      ["GET", "/api/vehicles/not-a-uuid"]
    ] as const) {
      const r = await api(admin, m, p);
      expect(r.status, p).toBe(404);
    }
  });

  it.fails("GET /api/loads/:id/packet with a non-UUID id is a 404 (bugs-edge.md#E-01)", async () => {
    const r = await api(admin, "GET", "/api/loads/not-a-uuid/packet");
    expect(r.status).toBe(404);
  });

  it.fails("acknowledging an alert id past bigint is a 400, not 500 (bugs-edge.md#E-03)", async () => {
    plain(await api(admin, "POST", "/api/alerts/acknowledge", { ids: [1e20] }));
  });

  it("acknowledging another company's alert ids changes nothing", async () => {
    const other = await signIn("demo-plan-rio-complete-admin@example.com");
    const ids = (await sql<{ id: string }[]>`select id from alert_events where organization_id = ${SEED.orgId} and acknowledged_at is null limit 5`).map((r) => Number(r.id));
    if (!ids.length) return;
    const r = await api(other, "POST", "/api/alerts/acknowledge", { ids });
    expect(r.body.acknowledged).toBe(0);
  });
});

describe("odd text", () => {
  const NUL = "Acme\u0000Freight";

  it.fails("a NUL character in a name is refused with a 400 on every create / edit / search (bugs-edge.md#E-02)", async () => {
    const statuses: Record<string, number> = {};
    statuses.load = (await api(admin, "POST", "/api/loads", { reference: `NUL-${uniq()}`, customerName: NUL, pickup: stop(), delivery: stop(BUFFALO), trackingMode: "vehicle", vehicleId: SEED.vehicles.t703.id, sendInvite: false })).status;
    statuses.driver = (await api(admin, "POST", "/api/drivers", { name: NUL })).status;
    statuses.vehicle = (await api(admin, "POST", "/api/vehicles", { name: NUL })).status;
    statuses.place = (await api(admin, "POST", "/api/places", { name: NUL, address: "1 Main St", latitude: 43, longitude: -79 })).status;
    statuses.profile = (await api(admin, "PATCH", "/api/account/profile", { name: NUL })).status;
    statuses.search = (await api(admin, "GET", `/api/search?q=${encodeURIComponent(NUL)}`)).status;
    statuses.loadSearch = (await api(admin, "GET", `/api/loads?filter=all&q=${encodeURIComponent(NUL)}`)).status;
    for (const [k, s] of Object.entries(statuses)) expect(s, `${k} answered ${s}`).toBeLessThan(500);
  });

  it("emoji, accents, right-to-left marks and HTML are stored as typed", async () => {
    const name = `🚛 Dépôt 東京 ‮evil <img src=x onerror=alert(1)> "q" & 'a'`;
    const ref = `EMO-${uniq()}`;
    const r = await api(admin, "POST", "/api/loads", { reference: ref, customerName: name, notes: name, pickup: stop({ name: name.slice(0, 80) }), delivery: stop(BUFFALO), trackingMode: "vehicle", vehicleId: SEED.vehicles.t703.id, sendInvite: false });
    expect(r.status).toBe(201);
    const g = await api(admin, "GET", `/api/loads/${r.body.id}`);
    expect(g.body.customerName).toBe(name);
    await api(admin, "POST", `/api/loads/${r.body.id}/status`, { action: "cancel" });
  });

  it("very long text is a plain 400, not a 500", async () => {
    const long = "A".repeat(100_000);
    plain(await api(admin, "POST", "/api/loads", { reference: long, pickup: stop(), delivery: stop(BUFFALO), trackingMode: "vehicle", vehicleId: SEED.vehicles.t703.id }));
    plain(await api(admin, "POST", "/api/drivers", { name: long }));
    plain(await api(admin, "POST", "/api/vehicles", { name: long }));
    plain(await api(admin, "PATCH", `/api/loads/${SEED.loads.L4!.id}`, { notes: long }));
  });

  it("malformed JSON and wrong types are plain 400s", async () => {
    plain(await api(admin, "POST", "/api/loads", "{not json"));
    plain(await api(admin, "POST", "/api/loads", "[]"));
    plain(await api(admin, "POST", "/api/loads", { reference: 5, pickup: "x", delivery: null }));
  });

  it("coordinates out of range are refused (stops, places, driver reports)", async () => {
    plain(await api(admin, "POST", "/api/loads", { reference: `LL-${uniq()}`, pickup: stop({ latitude: 91 }), delivery: stop({ longitude: -181 }), trackingMode: "vehicle", vehicleId: SEED.vehicles.t703.id }));
    plain(await api(admin, "POST", "/api/places", { name: `P ${uniq()}`, address: "1 Main St", latitude: -999, longitude: 0 }));
    const d = await driverSignIn(SEED.drivers.dana.phone);
    plain(await api(d, "POST", "/api/driver-app/report", { points: [{ latitude: 95, longitude: 10, recordedAt: new Date().toISOString() }] }));
    plain(await api(d, "POST", "/api/driver-app/report", { points: [{ latitude: 45, longitude: 10, recordedAt: "yesterday-ish" }] }));
  });

  it("SQL-looking text is just text", async () => {
    const q = "'; drop table loads; --";
    const r = await api(admin, "GET", `/api/loads?filter=all&q=${encodeURIComponent(q)}`);
    expect(r.status).toBe(200);
    const [{ n }] = await sql<[{ n: number }]>`select count(*)::int as n from loads`;
    expect(n).toBeGreaterThan(0);
  });
});

describe("HTML in names is escaped in emails", () => {
  it("the packet email for a load whose reference holds HTML escapes it", async () => {
    const ref = `<b>X</b>${uniq()}`.slice(0, 40);
    const r = await api(admin, "POST", "/api/loads", { reference: ref, customerName: "<script>alert(1)</script>", pickup: stop(), delivery: stop(BUFFALO), trackingMode: "vehicle", vehicleId: SEED.vehicles.t703.id, sendInvite: false });
    expect(r.status).toBe(201);
    const mark = captured().length;
    const s = await api(admin, "POST", `/api/loads/${r.body.id}/packet`, { to: ["edge-cases@example.com"] });
    expect(s.status).toBe(200);
    const mail = capturedSince(mark).find((c) => c.host === "api.resend.com");
    expect(mail).toBeTruthy();
    expect(mail!.body.html).not.toContain("<b>X</b>");
    expect(mail!.body.html).not.toContain("<script>");
    await api(admin, "POST", `/api/loads/${r.body.id}/status`, { action: "cancel" });
  });
});
