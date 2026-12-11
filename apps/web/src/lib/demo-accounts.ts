/**
 * One demo set for app testing and store review (scripts/demo-accounts.ts runs it): the demo
 * data, plans with nothing locked, and one password for every demo login. Only
 * support+…@riogps.com users and 555-01xx drivers are touched; real customers never are.
 */
import { getDb, schema } from "@rio-gps/db";
import { and, eq, isNull } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { MIN_PASSWORD_LENGTH } from "@rio-gps/core";
import { BROKER_ADMIN, DEMO_BROKER_SLUG, DEMO_CARRIER_SLUG, DRIVERS, INDEPENDENT_DRIVER, seedDemoData, TEAM_BROKER, TEAM_CARRIER } from "./demo-data";
import { setDriverPassword } from "./driver-password";
import { listPlans, SetPlanSchema, setCustomerPlan } from "./plans";

const META = { ipAddress: null, userAgent: "scripts/demo-accounts" };
const DEMO_EMAIL = /^support\+[a-z0-9-]+@riogps\.com$/i;
const DEMO_PHONE = /^\+1\d{3}55501\d{2}$/;

/** The plan with this name, as the Console would send it: the plan's own terms (prices in dollars). */
async function planTerms(name: string) {
  const p = (await listPlans()).find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!p) return null;
  return SetPlanSchema.parse({
    planId: p.id,
    modules: p.modules,
    includedLoads: p.includedLoads,
    extraLoad: p.extraLoadCents / 100,
    monthlyFee: p.monthlyFeeCents / 100,
    perTracker: p.perTrackerCents / 100,
    lockedFeatures: p.lockedFeatures,
    limits: p.limits,
    note: "Demo accounts for app testing"
  });
}

async function currentPlanId(organizationId: string): Promise<string | null> {
  const [s] = await getDb().select({ planId: schema.subscriptions.planId }).from(schema.subscriptions).where(and(eq(schema.subscriptions.organizationId, organizationId), isNull(schema.subscriptions.endedAt)));
  return s?.planId ?? null;
}

/** Sets (or adds) the email-and-password sign-in of an existing user. */
async function setUserPassword(email: string, passwordHash: string): Promise<"set" | "missing"> {
  if (!DEMO_EMAIL.test(email)) throw new Error(`Refusing to touch a non-demo login: ${email}`);
  const db = getDb();
  const [u] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
  if (!u) return "missing";
  const [acc] = await db.select({ id: schema.accounts.id }).from(schema.accounts).where(and(eq(schema.accounts.userId, u.id), eq(schema.accounts.providerId, "credential")));
  if (acc) await db.update(schema.accounts).set({ password: passwordHash, updatedAt: new Date() }).where(eq(schema.accounts.id, acc.id));
  else await db.insert(schema.accounts).values({ userId: u.id, accountId: u.id, providerId: "credential", password: passwordHash });
  // An invited demo user never clicked the email link: let them in straight away.
  await db.update(schema.users).set({ emailVerified: true }).where(eq(schema.users.id, u.id));
  return "set";
}

export interface DemoAccountsResult {
  companies: string;
  plans: string[];
  logins: string[];
  drivers: string[];
  loads: string[];
}

export async function setupDemoAccounts(password: string): Promise<DemoAccountsResult> {
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
  const db = getDb();

  const [admin] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.isSuperAdmin, true)).limit(1);
  if (!admin) throw new Error("No platform admin user found to record the changes under.");

  // 1. Demo companies, drivers and loads.
  const seeded = await seedDemoData(admin.id, META);

  // 2. Plans: nothing locked while testing.
  const plans: string[] = [];
  for (const [slug, name] of [
    [DEMO_CARRIER_SLUG, "RIO Fleet"],
    [DEMO_BROKER_SLUG, "RIO Broker"]
  ] as const) {
    const [org] = await db.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.slug, slug));
    const terms = await planTerms(name);
    if (!org || !terms) {
      plans.push(`${slug}: plan "${name}" not found, left as it is`);
      continue;
    }
    if ((await currentPlanId(org.id)) === terms.planId) {
      plans.push(`${slug}: already on ${name}`);
      continue;
    }
    await setCustomerPlan(admin.id, org.id, terms, META);
    plans.push(`${slug}: moved to ${name}`);
  }

  // 3. One password for every demo login.
  const hash = await hashPassword(password);
  const [carrierAdmin] = await db
    .select({ email: schema.users.email })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(and(eq(schema.organizations.slug, DEMO_CARRIER_SLUG), eq(schema.memberships.role, "ORG_ADMIN")))
    .limit(1);
  const companyLogins = [
    ...(carrierAdmin && DEMO_EMAIL.test(carrierAdmin.email) ? [{ email: carrierAdmin.email, who: "Fleet owner (RIO GPS Demo)" }] : []),
    ...TEAM_CARRIER.map((m) => ({ email: m.email, who: `${m.name}, ${m.role.toLowerCase().replace("_", " ")} (RIO GPS Demo)` })),
    { email: BROKER_ADMIN.email, who: "Broker owner (RIO Demo Brokerage)" },
    ...TEAM_BROKER.map((m) => ({ email: m.email, who: `${m.name}, ${m.role.toLowerCase()} (RIO Demo Brokerage)` }))
  ];
  const logins: string[] = [];
  for (const l of companyLogins) logins.push(`${(await setUserPassword(l.email, hash)) === "set" ? "ok     " : "MISSING"}  ${l.email.padEnd(36)} ${l.who}`);

  const drivers: string[] = [];
  for (const d of [...DRIVERS, INDEPENDENT_DRIVER]) {
    if (!DEMO_PHONE.test(d.phone)) throw new Error(`Refusing to touch a non-demo number: ${d.phone}`);
    await setDriverPassword(d.phone, password, d.email);
    const where = "truck" in d && d.truck ? ` · ${d.truck}` : "pending" in d && d.pending ? " · added by RIO GPS Demo, accepts the company in the app" : " · no company (broker loads only)";
    drivers.push(`ok       ${d.phone}  ${d.email.padEnd(30)} ${d.name}${where}`);
  }

  return {
    companies: `${seeded.carrier.name} + ${seeded.broker.name}${seeded.broker.created ? " (created)" : ""}`,
    plans,
    logins,
    drivers,
    loads: seeded.loads.map((l) => `${l.created ? "new " : "had "} ${l.company.padEnd(20)} ${l.reference.padEnd(16)} ${l.note}`)
  };
}
