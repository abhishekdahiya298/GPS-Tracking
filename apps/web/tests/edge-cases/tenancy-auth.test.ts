/**
 * Tenancy and sign-in edge cases: removed members, signed-out drivers still posting, another
 * company's ids, platform admins and View as customer, plan history limits on reports.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, driverSignIn, orgOf, SEED, signIn, sql, stop, uniq } from "./helpers";

let admin: string;
let other: string;
beforeAll(async () => {
  admin = await signIn("matrix-tz-admin@example.com");
  other = await signIn("demo-plan-rio-complete-admin@example.com");
});
afterAll(async () => {
  await sql.end();
});

const report = () => ({ points: [{ latitude: 34.05, longitude: -118.25, recordedAt: new Date().toISOString(), accuracyM: 10 }], permission: "always", locationEnabled: true });

describe("another company's ids", () => {
  it("loads, drivers and vehicles of another company are 404", async () => {
    for (const [m, p, b] of [
      ["GET", `/api/loads/${SEED.loads.L1!.id}`],
      ["PATCH", `/api/loads/${SEED.loads.L1!.id}`, { notes: "x" }],
      ["POST", `/api/loads/${SEED.loads.L1!.id}/status`, { action: "cancel" }],
      ["GET", `/api/loads/${SEED.loads.L1!.id}/packet`],
      ["POST", `/api/loads/${SEED.loads.L1!.id}/packet`, { to: ["a@example.com"] }],
      ["GET", `/api/drivers/${SEED.drivers.ben.id}`],
      ["POST", `/api/drivers/${SEED.drivers.ben.id}/ask-location`, {}],
      ["GET", `/api/vehicles/${SEED.vehicles.t701.id}`],
      ["PATCH", `/api/vehicles/${SEED.vehicles.t701.id}`, { name: "pwn" }]
    ] as const) {
      const r = await api(other, m, p, b);
      expect(r.status, `${m} ${p}`).toBe(404);
    }
  });

  it.fails("Sign out of the app for another company's driver is a 404 and changes nothing (bugs-edge.md#E-12)", async () => {
    const ben = await driverSignIn(SEED.drivers.ben.phone);
    expect((await api(ben, "GET", "/api/driver-app/me")).status).toBe(200);
    await sql`update driver_app_status set signed_in = true where driver_id = ${SEED.drivers.ben.id}`;
    const r = await api(other, "POST", `/api/drivers/${SEED.drivers.ben.id}/app-signout`, {});
    const [row] = await sql<{ signed_in: boolean }[]>`select signed_in from driver_app_status where driver_id = ${SEED.drivers.ben.id}`;
    // Matrix's Drivers list must still show Ben signed in: he is.
    expect({ status: r.status, signedIn: row!.signed_in }).toEqual({ status: 404, signedIn: true });
  });

  it("a load can't follow another company's truck", async () => {
    const r = await api(other, "POST", "/api/loads", { reference: `X-${uniq()}`, pickup: stop(), delivery: stop({ latitude: 42, longitude: -78 }), trackingMode: "vehicle", vehicleId: SEED.vehicles.t701.id, sendInvite: false });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  });
});

describe("signed-out and removed people", () => {
  it("a driver the company signed out can't post positions any more", async () => {
    const d = await driverSignIn(SEED.drivers.dana.phone);
    expect((await api(d, "POST", "/api/driver-app/report", report())).status).toBe(200);
    expect((await api(admin, "POST", `/api/drivers/${SEED.drivers.dana.id}/app-signout`, {})).status).toBe(200);
    expect((await api(d, "POST", "/api/driver-app/report", report())).status).toBe(401);
    expect((await api(d, "GET", "/api/driver-app/loads")).status).toBe(401);
  });

  it("a driver who signed out on the phone can't post with the old token", async () => {
    const d = await driverSignIn(SEED.drivers.dana.phone);
    expect((await api(d, "POST", "/api/driver-app/signout", {})).status).toBeLessThan(300);
    expect((await api(d, "POST", "/api/driver-app/report", report())).status).toBe(401);
  });

  it("a driver made inactive is signed out of the app", async () => {
    const d = await driverSignIn(SEED.drivers.dana.phone);
    await sql`update drivers set status = 'inactive' where id = ${SEED.drivers.dana.id}`;
    try {
      expect((await api(d, "POST", "/api/driver-app/report", report())).status).toBe(401);
    } finally {
      await sql`update drivers set status = 'active' where id = ${SEED.drivers.dana.id}`;
    }
  });

  it("a garbage or empty bearer token is a 401, not a 500", async () => {
    for (const t of ["x", "a".repeat(5000), "null", "Bearer"]) {
      expect((await api(t, "GET", "/api/driver-app/loads")).status).toBe(401);
      expect((await api(t, "GET", "/api/loads")).status).toBe(401);
    }
  });

  it("a team member who was removed loses access at once (sessions ended)", async () => {
    const viewerEmail = "matrix-tz-viewer@example.com";
    const [m] = await sql<{ role: string }[]>`select role from memberships where user_id = ${SEED.users.viewer} and organization_id = ${SEED.orgId}`;
    if (!m) return; // already removed by an earlier run: nothing to check (re-seed to run it again)
    const v = await signIn(viewerEmail, true);
    expect((await api(v, "GET", "/api/loads")).status).toBe(200);
    expect((await api(admin, "DELETE", `/api/team/${SEED.users.viewer}`)).status).toBeLessThan(300);
    expect((await api(v, "GET", "/api/loads")).status).toBe(401);
  });
});

describe("platform admin", () => {
  it("needs View as customer for customer data, and View as is audited", async () => {
    const sa = await signIn("demo-plan-superadmin@example.com", true);
    expect((await api(sa, "GET", "/api/loads")).status).toBe(403);
    expect((await api(admin, "GET", "/api/admin/customers")).status).toBe(403);
    const [{ n: before }] = await sql<[{ n: number }]>`select count(*)::int as n from audit_logs where action = 'admin.view_as_started' and organization_id = ${SEED.orgId}`;
    expect((await api(sa, "POST", "/api/admin/view-as", { organizationId: SEED.orgId })).status).toBe(200);
    expect((await api(sa, "GET", "/api/loads")).status).toBe(200);
    const [{ n: after }] = await sql<[{ n: number }]>`select count(*)::int as n from audit_logs where action = 'admin.view_as_started' and organization_id = ${SEED.orgId}`;
    expect(after).toBe(before + 1);
    expect((await api(sa, "POST", "/api/admin/view-as", { organizationId: null })).status).toBe(200);
    expect((await api(sa, "GET", "/api/loads")).status).toBe(403);
  });

  it("an org admin can't start View as", async () => {
    expect((await api(admin, "POST", "/api/admin/view-as", { organizationId: SEED.orgId })).status).toBe(403);
  });
});

describe("plan history limit on reports", () => {
  it.fails("the trips report can't read further back than the plan's history (RIO Fleet: 365 days) (bugs-edge.md#E-13)", async () => {
    const email = "demo-plan-rio-fleet-admin@example.com";
    const token = await signIn(email);
    const org = await orgOf(email);
    const [dev] = await sql<{ id: string }[]>`select id from gps_devices where organization_id = ${org} and kind = 'tracker' limit 1`;
    await sql`insert into location_history (device_id, organization_id, latitude, longitude, speed_kph, recorded_at, ignition)
      select ${dev!.id}, ${org}, 43.6 + i * 0.01, -79.4, 60, now() - interval '400 days' + i * interval '1 minute', true from generate_series(0, 30) i
      on conflict do nothing`;
    const from = new Date(Date.now() - 401 * 864e5).toISOString();
    const to = new Date(Date.now() - 399 * 864e5).toISOString();
    const history = await api(token, "GET", `/api/locations/history?deviceId=${dev!.id}&from=${from}&to=${to}`);
    expect(history.body.count).toBe(0); // the map's history honours the limit
    const trips = await api(token, "GET", `/api/reports/trips?deviceId=${dev!.id}&from=${from}&to=${to}`);
    expect(trips.status === 403 || (trips.body.trips ?? []).length === 0).toBe(true);
  });
});
