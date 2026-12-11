import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { verifyPassword } from "better-auth/crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCustomer } from "@/lib/customers";
import { setupDemoAccounts } from "@/lib/demo-accounts";
import { checkDriverPassword } from "@/lib/driver-password";
import { listPlans } from "@/lib/plans";

const meta = { ipAddress: null, userAgent: null };
const PW = "Itest#Pass-1";
let carrierId = "";
let realOrgId = "";
let realHash: string | null = null;
const realOwnerHash = async () => (await getDb().select({ hash: schema.accounts.password }).from(schema.accounts).innerJoin(schema.users, eq(schema.users.id, schema.accounts.userId)).where(eq(schema.users.email, "owner@real.test")))[0]?.hash ?? null;

async function userPasswordOk(email: string, password: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select({ hash: schema.accounts.password, verified: schema.users.emailVerified })
    .from(schema.users)
    .innerJoin(schema.accounts, and(eq(schema.accounts.userId, schema.users.id), eq(schema.accounts.providerId, "credential")))
    .where(eq(schema.users.email, email));
  return !!row?.hash && row.verified && (await verifyPassword({ hash: row.hash, password }));
}

async function planName(organizationId: string) {
  const [r] = await getDb()
    .select({ name: schema.plans.name })
    .from(schema.subscriptions)
    .innerJoin(schema.plans, eq(schema.plans.id, schema.subscriptions.planId))
    .where(and(eq(schema.subscriptions.organizationId, organizationId), isNull(schema.subscriptions.endedAt)));
  return r?.name;
}

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, driver_accounts restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((p) => [p.name, p.id]));
  const [root] = await db.insert(schema.users).values({ email: "root@demo.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  carrierId = (await createCustomer(root!.id, { name: "RIO GPS Demo", slug: "rio-demo", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["RIO Fleet Free"] ?? plans["Free (internal & testing)"], admin: { email: "support+demo@riogps.com", name: "Demo Admin" } }, meta)).organizationId;
  for (const n of [101, 102, 103, 104, 105]) await db.insert(schema.vehicles).values({ organizationId: carrierId, name: `Truck ${n}`, type: "truck" });
  // A real customer: must never be touched.
  realOrgId = (await createCustomer(root!.id, { name: "Real Trucking", slug: "real-trucking", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["RIO Fleet"], admin: { email: "owner@real.test", name: "Real Owner" } }, meta)).organizationId;
  realHash = await realOwnerHash();
});
afterAll(async () => {
  await closeDb();
});

describe("demo accounts", () => {
  it("makes a fleet, its drivers and a broker sending them loads, all on one password", async () => {
    const r = await setupDemoAccounts(PW);
    expect(r.logins.every((l) => l.startsWith("ok"))).toBe(true);

    for (const email of ["support+demo@riogps.com", "support+dispatch@riogps.com", "support+fleet@riogps.com", "support+viewer@riogps.com", "support+broker@riogps.com", "support+broker-dispatch@riogps.com"]) {
      expect(await userPasswordOk(email, PW), email).toBe(true);
    }
    // Drivers sign in with the number or the email.
    expect(await checkDriverPassword("+14165550131", PW, null)).toBe("+14165550131");
    expect(await checkDriverPassword("support+maria@riogps.com", PW, null)).toBe("+14165550132");
    expect(await checkDriverPassword("+14165550141", PW, null)).toBe("+14165550141");

    // Nothing locked while testing.
    expect(await planName(carrierId)).toBe("RIO Fleet");
    const db = getDb();
    const [broker] = await db.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.slug, "rio-demo-broker"));
    expect(await planName(broker!.id)).toBe("RIO Broker");

    // The broker's loads go to the fleet's own drivers.
    const brokerLoads = await db.select({ phone: schema.loads.driverPhone }).from(schema.loads).where(eq(schema.loads.organizationId, broker!.id));
    expect(brokerLoads.map((l) => l.phone)).toEqual(expect.arrayContaining(["+14165550131", "+14165550132"]));

    // A real customer is never touched.
    expect(await realOwnerHash()).toBe(realHash);
    expect(await userPasswordOk("owner@real.test", PW)).toBe(false);
    expect(await planName(realOrgId)).toBe("RIO Fleet");
  });

  it("runs again: changes the password, adds nothing twice", async () => {
    const before = (await getDb().select().from(schema.loads)).length;
    const r = await setupDemoAccounts("Another#2027");
    expect(r.plans.every((p) => p.includes("already on"))).toBe(true);
    expect(await userPasswordOk("support+demo@riogps.com", "Another#2027")).toBe(true);
    expect(await userPasswordOk("support+demo@riogps.com", PW)).toBe(false);
    expect(await checkDriverPassword("+14165550133", "Another#2027", null)).toBe("+14165550133");
    expect((await getDb().select().from(schema.loads)).length).toBe(before);
  });

  it("refuses a too-short password", async () => {
    await expect(setupDemoAccounts("abc")).rejects.toThrow(/at least/);
  });
});
