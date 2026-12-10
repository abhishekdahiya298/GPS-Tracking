import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { setEmailTransportForTests, type EmailMessage } from "@/lib/email";
import { raiseLoadAlerts } from "@/lib/load-tracking";
import { runMaintenanceCheck } from "@/lib/maintenance";
import { planAllows } from "@/lib/plans";
import { runRenewalCheck } from "@/lib/renewals";
import { runReportSchedules } from "@/lib/report-schedules";

/**
 * Bug 3 (web bug hunt 2026-12-10): plans with Alerts locked (Free Basic, RIO Fleet Free) still got
 * "Load PO-4461 has no recent location" emails. Background senders now follow the plan: alerts,
 * maintenance and renewals, and emailed reports.
 */
const PASSWORD = "correct-horse-battery-staple";
let outbox: EmailMessage[] = [];
const org: Record<"locked" | "open", { id: string; admin: string; load: typeof schema.loads.$inferSelect; vehicle: string }> = {} as never;

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  for (const k of ["locked", "open"] as const) {
    const [o] = await db.insert(schema.organizations).values({ name: `${k} co`, slug: `pl-${k}`, timeZone: "America/Toronto" }).returning();
    await db.insert(schema.subscriptions).values({ organizationId: o!.id, planName: k === "locked" ? "Free Basic" : "RIO Complete", modules: ["gps", "loads"], lockedFeatures: k === "locked" ? ["alerts", "maintenance", "emailed_reports"] : [] });
    const admin = (await createUserWithMembership({ email: `admin@${k}.test`, name: "Admin", password: PASSWORD, organizationSlug: `pl-${k}`, role: "ORG_ADMIN" })).userId;
    const [v] = await db.insert(schema.vehicles).values({ organizationId: o!.id, name: "Truck 7" }).returning();
    const [load] = await db
      .insert(schema.loads)
      .values({ organizationId: o!.id, reference: `PO-${k}`, status: "in_transit", trackingMode: "phone", driverName: "Sam", driverPhone: "+14165550123", pickupAddress: "Toronto, ON", pickupLat: 43.6, pickupLon: -79.4, deliveryAddress: "Montreal, QC", deliveryLat: 45.5, deliveryLon: -73.6, driverTokenHash: `hash-${k}` } as typeof schema.loads.$inferInsert)
      .returning();
    org[k] = { id: o!.id, admin, load: load!, vehicle: v!.id };
  }
  setEmailTransportForTests(async (m) => void outbox.push(m));
});
beforeEach(() => {
  outbox = [];
});
afterAll(async () => {
  setEmailTransportForTests(null);
  await closeDb();
});

describe("background emails follow the plan", () => {
  it("planAllows reads the open subscription", async () => {
    expect(await planAllows(org.locked.id, "alerts")).toBe(false);
    expect(await planAllows(org.open.id, "alerts")).toBe(true);
    expect(await planAllows(org.locked.id, "reports")).toBe(true);
  });

  it("load alerts: no email when Alerts is locked; the event is still recorded", async () => {
    for (const k of ["locked", "open"] as const) await raiseLoadAlerts(org[k].load, [{ type: "load_no_signal", at: new Date(), latitude: 43.70001234567, longitude: -79.40009876543 }]);
    expect(outbox.map((m) => m.to)).toEqual(["admin@open.test"]);
    expect(outbox[0]!.text).toContain("mlat=43.700012&mlon=-79.400099");
    const events = await getDb().select().from(schema.alertEvents).where(eq(schema.alertEvents.organizationId, org.locked.id));
    expect(events).toHaveLength(1);
  });

  it("maintenance and renewals: no email when Maintenance is locked", async () => {
    const db = getDb();
    const old = new Date(Date.now() - 400 * 86_400_000);
    for (const k of ["locked", "open"] as const) {
      await db.insert(schema.maintenanceItems).values({ organizationId: org[k].id, vehicleId: org[k].vehicle, name: "Oil change", intervalDays: 90, lastServiceAt: old, notifyUserIds: [org[k].admin] });
      await db.insert(schema.renewalReminders).values({ organizationId: org[k].id, vehicleId: org[k].vehicle, type: "registration", title: "Plate", dueDate: "2026-01-05", notifyUserIds: [org[k].admin] });
    }
    await runMaintenanceCheck();
    await runRenewalCheck();
    expect(outbox.map((m) => m.to)).toEqual(["admin@open.test", "admin@open.test"]);
    expect(outbox.map((m) => m.template).sort()).toEqual(["maintenance_overdue", "renewal_overdue"]);
  });

  it("emailed reports: none when Emailed reports is locked", async () => {
    const db = getDb();
    for (const k of ["locked", "open"] as const)
      await db.insert(schema.reportSchedules).values({ organizationId: org[k].id, name: "Daily", frequency: "daily", timeZone: "America/Toronto", sendHour: 0, recipientUserIds: [org[k].admin], attachCsv: false });
    await runReportSchedules(new Date());
    expect(outbox.map((m) => m.to)).toEqual(["admin@open.test"]);
    const [locked] = await db.select({ last: schema.reportSchedules.lastPeriodKey }).from(schema.reportSchedules).where(eq(schema.reportSchedules.organizationId, org.locked.id));
    expect(locked!.last).toBeNull(); // still unclaimed, for an upgrade
  });
});
