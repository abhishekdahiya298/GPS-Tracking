import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { listPlans } from "@/lib/plans";
import { runDriverNoSignalCheck } from "@/lib/driver-phone-alerts";
import { setPushTransportForTests, type PushMessage } from "@/lib/push";
import { POST as invitePOST } from "@/app/api/drivers/[id]/app-invite/route";
import { POST as redeemPOST } from "@/app/api/driver-app/invite/route";
import { POST as reportPOST } from "@/app/api/driver-app/report/route";
import { PUT as pushPUT } from "@/app/api/driver-app/push/route";
import { GET as settingsGET, PUT as settingsPUT } from "@/app/api/alert-rules/driver-phones/route";

/**
 * Driver phone alerts (2026-12-17): a working driver (moving in the last 15 min) with no live truck
 * tracker and no phone load. The company gets an alert; the driver one reminder. Stopped drivers
 * are left alone; the company's switches are followed.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const meta = { ipAddress: null, userAgent: null };
let orgId = "";
let driverId = "";
let token = "";
const cookies: Record<string, string> = {};
const sent: PushMessage[] = [];
let ip = 10;

const web = (who: string, method: string, path: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const app = (method: string, path: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-forwarded-for": `198.51.100.${ip++}` }, body: body === undefined ? undefined : JSON.stringify(body) });

async function signIn(email: string) {
  const res = await getAuth().handler(new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.7.${ip++}` }, body: JSON.stringify({ email, password: PASSWORD }) }));
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

const driverAlerts = async () =>
  (await getDb().select({ type: schema.alertEvents.type, details: schema.alertEvents.details }).from(schema.alertEvents).where(eq(schema.alertEvents.organizationId, orgId))).filter((a) => String(a.type).startsWith("driver_"));

/** A report with one fix at `speedKph`, `agoMs` before now. */
const fix = (speedKph: number, agoMs = 0) => ({ latitude: 43.65, longitude: -79.38, speedKph, accuracyM: 10, recordedAt: new Date(Date.now() - agoMs).toISOString() });

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((p) => [p.name, p.id]));
  const [root] = await db.insert(schema.users).values({ email: "root@rio.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  orgId = (await createCustomer(root!.id, { name: "Quiet Phones", slug: "quiet-phones", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["RIO Fleet"], admin: { email: "first@quiet.test", name: "First" } }, meta)).organizationId;
  await createUserWithMembership({ email: "owner@quiet.test", name: "Owner", password: PASSWORD, organizationSlug: "quiet-phones", role: "ORG_ADMIN" });
  await createUserWithMembership({ email: "viewer@quiet.test", name: "Viewer", password: PASSWORD, organizationSlug: "quiet-phones", role: "VIEWER" });
  cookies.owner = await signIn("owner@quiet.test");
  cookies.viewer = await signIn("viewer@quiet.test");
  const [d] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Sam Road", phone: "+14165550177" }).returning();
  driverId = d!.id;
  const inv = (await (await invitePOST(web("owner", "POST", `/api/drivers/${driverId}/app-invite`, {}), { params: Promise.resolve({ id: driverId }) })).json()) as { invite: { url: string } };
  const t = new URL(inv.invite.url).searchParams.get("t");
  const res = await redeemPOST(app("POST", "/api/driver-app/invite", { token: t, device: { platform: "android", appVersion: "3.1.4" } }));
  token = ((await res.json()) as { token: string }).token;
  expect((await pushPUT(app("PUT", "/api/driver-app/push", { token: "ExponentPushToken[quietphones123456]" }))).status).toBe(204);
  setPushTransportForTests(async (m) => (sent.push(...m), m.map(() => ({ ok: true }))));
});
afterAll(async () => {
  setPushTransportForTests(null);
  await closeDb();
});

describe("driver phone alerts", () => {
  it("settings: defaults, saved by the admin, read-only for a viewer", async () => {
    const r = (await (await settingsGET(web("owner", "GET", "/api/alert-rules/driver-phones"))).json()) as { settings: { batteryPct: number; noSignalMinutes: number } };
    expect(r.settings).toMatchObject({ batteryPct: 20, noSignalMinutes: 30 });
    const body = { locationOff: true, noSignal: true, lowBattery: true, batteryPct: 25, noSignalMinutes: 30, remindDriver: true, email: false };
    expect((await settingsPUT(web("viewer", "PUT", "/api/alert-rules/driver-phones", body))).status).toBe(403);
    expect((await settingsPUT(web("owner", "PUT", "/api/alert-rules/driver-phones", { ...body, batteryPct: 99 }))).status).toBe(400);
    const saved = (await (await settingsPUT(web("owner", "PUT", "/api/alert-rules/driver-phones", body))).json()) as { settings: { batteryPct: number } };
    expect(saved.settings.batteryPct).toBe(25);
  });

  it("a stopped driver who turns location off is left alone", async () => {
    await reportPOST(app("POST", "/api/driver-app/report", { points: [fix(0)], permission: "always", locationEnabled: true, battery: { pct: 80, charging: false } }));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "always", locationEnabled: false, battery: { pct: 80, charging: false } }));
    expect(await driverAlerts()).toEqual([]);
  });

  it("a moving driver who turns location off: one alert for the company, one reminder for the driver", async () => {
    sent.length = 0;
    await reportPOST(app("POST", "/api/driver-app/report", { points: [fix(88)], permission: "always", locationEnabled: true, battery: { pct: 79, charging: false } }));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "always", locationEnabled: false, battery: { pct: 79, charging: false } }));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "always", locationEnabled: false, battery: { pct: 78, charging: false } }));
    const a = await driverAlerts();
    expect(a.map((x) => x.type)).toEqual(["driver_location_off"]);
    expect(a[0]!.details).toMatchObject({ driverId, driverName: "Sam Road" });
    const reminders = sent.filter((m) => m.to === "ExponentPushToken[quietphones123456]");
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.title).toBe("Turn your location back on");
    expect(reminders[0]!.data).toMatchObject({ type: "location_request", auto: 1 });
  });

  it("low battery follows the company's mark and switch", async () => {
    await reportPOST(app("POST", "/api/driver-app/report", { points: [fix(90)], permission: "always", locationEnabled: true, battery: { pct: 30, charging: false } }));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [fix(90)], permission: "always", locationEnabled: true, battery: { pct: 24, charging: false } }));
    expect((await driverAlerts()).filter((x) => x.type === "driver_low_battery")).toHaveLength(1);
    const off = { locationOff: true, noSignal: true, lowBattery: false, batteryPct: 25, noSignalMinutes: 30, remindDriver: true, email: false };
    await settingsPUT(web("owner", "PUT", "/api/alert-rules/driver-phones", off));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [fix(90)], permission: "always", locationEnabled: true, battery: { pct: 60, charging: true } }));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [fix(90)], permission: "always", locationEnabled: true, battery: { pct: 20, charging: false } }));
    expect((await driverAlerts()).filter((x) => x.type === "driver_low_battery")).toHaveLength(1);
  });

  it("a phone that goes quiet while driving: No signal once per silence", async () => {
    sent.length = 0;
    const db = getDb();
    // Last report 40 min ago, right after a moving fix: silent past the company's 30 min.
    await reportPOST(app("POST", "/api/driver-app/report", { points: [fix(95, 41 * 60_000)], permission: "while_using", locationEnabled: true, battery: { pct: 55, charging: false } }));
    await db.update(schema.driverAppStatus).set({ lastReportAt: new Date(Date.now() - 40 * 60_000) }).where(eq(schema.driverAppStatus.driverId, driverId));
    // The earlier tests' fixes are "newer" than this silence; a quiet phone has none.
    await db.execute(sql`delete from location_history where organization_id = ${orgId} and recorded_at > now() - interval '39 minutes'`);
    expect(await runDriverNoSignalCheck()).toBe(1);
    expect(await runDriverNoSignalCheck()).toBe(0);
    const ns = (await driverAlerts()).filter((x) => x.type === "driver_no_signal");
    expect(ns).toHaveLength(1);
    expect(ns[0]!.details).toMatchObject({ driverName: "Sam Road", silentMinutes: 40 });
    expect(sent.some((m) => m.title === "RIO GPS stopped sharing")).toBe(true);
  });

  it("a quiet phone of a driver who had stopped raises nothing", async () => {
    const db = getDb();
    await db.delete(schema.alertEvents).where(eq(schema.alertEvents.organizationId, orgId));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [fix(0, 0)], permission: "always", locationEnabled: true, battery: { pct: 55, charging: false } }));
    await db.execute(sql`delete from location_history where organization_id = ${orgId} and speed_kph >= 5`);
    await db.update(schema.driverAppStatus).set({ lastReportAt: new Date(Date.now() - 50 * 60_000) }).where(eq(schema.driverAppStatus.driverId, driverId));
    expect(await runDriverNoSignalCheck()).toBe(0);
    expect(await driverAlerts()).toEqual([]);
  });
});
