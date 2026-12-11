import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { planAccessFor } from "@/lib/entitlements";
import { organizationPlanAccess } from "@/lib/plans";
import { archiveInactiveFreeCompanies } from "@/lib/signup";
import { POST as startPOST } from "@/app/api/signup/start/route";
import { POST as joinPOST } from "@/app/api/signup/join/route";
import { POST as deletePOST } from "@/app/api/account/delete/route";
import { POST as verifyPOST } from "@/app/api/signup/verify/route";
import { POST as resendPOST } from "@/app/api/signup/resend/route";
import { setEmailTransportForTests, type EmailMessage } from "@/lib/email";

const BASE = "http://localhost:3000";
const SIX_DIGIT_PASSWORD = "820491";
let ipN = 1;
const post = (path: string, body: unknown, cookie?: string) =>
  new Request(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `203.0.114.${ipN++}`, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });

const company = (over: Record<string, unknown> = {}) => ({
  role: "fleet",
  company: "Dhillon Transport",
  name: "Gurpreet Dhillon",
  phone: "(905) 555-0121",
  email: "gurpreet@dhillon.test",
  password: "a-long-enough-password",
  fleetSize: "2-5",
  country: "CA",
  timeZone: "America/Toronto",
  agree: true,
  ...over
});

beforeAll(async () => {
  await getDb().execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, leads, phone_codes restart identity cascade`);
  await getDb().delete(schema.platformSettings).where(eq(schema.platformSettings.key, "signup"));
});
afterAll(async () => {
  await closeDb();
});

let cookie = "";
let orgId = "";

describe("public sign-up", () => {
  it("a fleet owner opens a company on RIO Fleet Free and is signed in", async () => {
    const res = await startPOST(post("/api/signup/start", company({ password: SIX_DIGIT_PASSWORD })));
    expect(res.status).toBe(201);
    expect(((await res.json()) as { signedIn: boolean }).signedIn).toBe(true);
    cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    expect(cookie).toMatch(/session_token/);
    const [org] = await getDb().select().from(schema.organizations).where(eq(schema.organizations.signupPhone, "+19055550121"));
    orgId = org!.id;
    expect(org).toMatchObject({ name: "Dhillon Transport", signupRole: "fleet" });
    expect(org!.joinCode).toMatch(/^DHILLON-\d{4}$/);
    // What they picked decides the plan: "I run trucks" starts on RIO Fleet Free (fleet side menu).
    const access = (await organizationPlanAccess(orgId))!;
    expect(access.planName).toBe("RIO Fleet Free");
    const [lead] = await getDb().select().from(schema.leads).where(eq(schema.leads.organizationId, orgId));
    expect(lead).toMatchObject({ source: "signup", planName: "RIO Fleet Free" });
  });

  it("the same email or the same phone can't open a second company", async () => {
    const a = await startPOST(post("/api/signup/start", company({ phone: "(905) 555-0199" })));
    expect(a.status).toBe(409);
    const b = await startPOST(post("/api/signup/start", company({ email: "other@dhillon.test" })));
    expect(b.status).toBe(409);
    expect(JSON.stringify(await b.json())).toMatch(/phone number already/);
  });

  it("bad input gets plain messages", async () => {
    const res = await startPOST(post("/api/signup/start", company({ email: "x@y.test", phone: "12", password: "short", agree: false })));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toMatch(/phone number like|6 characters|agree/);
  });

  it("a broker starts on RIO Broker Free", async () => {
    const res = await startPOST(post("/api/signup/start", company({ role: "broker", company: "Maple Brokerage", email: "b@b.test", phone: "(416) 555-0100" })));
    expect(res.status).toBe(201);
    const [org] = await getDb().select().from(schema.organizations).where(eq(schema.organizations.signupPhone, "+14165550100"));
    expect((await organizationPlanAccess(org!.id))!.planName).toBe("RIO Broker Free");
  });

  it("a driver joins with the company code (the Free plan never stops adding drivers)", async () => {
    const [org] = await getDb().select({ code: schema.organizations.joinCode }).from(schema.organizations).where(eq(schema.organizations.id, orgId));
    const res = await joinPOST(post("/api/signup/join", { code: org!.code!.toLowerCase(), name: "Harjit Singh", phone: "416-555-0142" }));
    expect(res.status).toBe(201);
    expect(((await res.json()) as { companyName: string }).companyName).toBe("Dhillon Transport");
    const drivers = await getDb().select().from(schema.drivers).where(eq(schema.drivers.organizationId, orgId));
    expect(drivers.map((d) => d.phone)).toEqual(["+14165550142"]);
    // Joining again with the same phone doesn't add a duplicate.
    expect((await joinPOST(post("/api/signup/join", { code: org!.code!, name: "Harjit", phone: "4165550142" }))).status).toBe(201);
    // Plans v2: RIO Fleet Free has no driver limit ("we don't stop things").
    expect((await joinPOST(post("/api/signup/join", { code: org!.code!, name: "Bo", phone: "4165550143" }))).status).toBe(201);
    expect((await joinPOST(post("/api/signup/join", { code: org!.code!, name: "Cy", phone: "4165550144" }))).status).toBe(201);
    expect((await joinPOST(post("/api/signup/join", { code: org!.code!, name: "Ed", phone: "4165550146" }))).status).toBe(201);
    expect((await joinPOST(post("/api/signup/join", { code: "NOPE-0000", name: "Di", phone: "4165550145" }))).status).toBe(400);
  });

  it("archives free companies nobody signs in to", async () => {
    expect(await archiveInactiveFreeCompanies(new Date())).toBe(0); // brand new
    // Both free companies (the fleet and the broker) are archived after 90 days without a sign-in.
    expect(await archiveInactiveFreeCompanies(new Date(Date.now() + 120 * 86_400_000))).toBe(2);
    await getDb().update(schema.organizations).set({ status: "active" }).where(eq(schema.organizations.id, orgId));
  });

  it("with the free trial on, a new carrier gets RIO Fleet for 30 days, then RIO Fleet Free with 90 days of history", async () => {
    const [fleet] = await getDb().select().from(schema.plans).where(eq(schema.plans.name, "RIO Fleet"));
    await getDb()
      .insert(schema.platformSettings)
      .values({ key: "signup", value: { roles: { fleet: { planId: fleet!.id, trialDays: 30 } }, trialReminderDays: 5 } })
      .onConflictDoUpdate({ target: schema.platformSettings.key, set: { value: { roles: { fleet: { planId: fleet!.id, trialDays: 30 } }, trialReminderDays: 5 } } });
    try {
      const res = await startPOST(post("/api/signup/start", company({ company: "Trial Haulers", email: "t@trial.test", phone: "(905) 555-0177" })));
      expect(res.status).toBe(201);
      const [org] = await getDb().select().from(schema.organizations).where(eq(schema.organizations.signupPhone, "+19055550177"));
      const now = await organizationPlanAccess(org!.id);
      expect(now!.planName).toBe("RIO Fleet");
      expect(now!.lockedFeatures).not.toContain("cameras");
      const days = (now!.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThan(30.1);
      const dto = await planAccessFor(org!.id);
      expect(dto!.trialReminderDays).toBe(5);
      // The company's own type first (other suites may have left extra test plans active).
      expect(dto!.offers[0]!.name).toBe("RIO Fleet");
      expect(dto!.offers.map((o) => o.name)).toEqual(expect.arrayContaining(["RIO Fleet", "RIO Broker"]));
      // Prices stay hidden until the platform turns them on.
      expect(dto!.offers.filter((o) => o.name.startsWith("RIO ")).map((o) => o.price)).toEqual([null, null]);
      const after = await organizationPlanAccess(org!.id, new Date(Date.now() + 31 * 86_400_000));
      expect(after!.planName).toBe("RIO Fleet Free");
      expect(after!.limits.historyDays).toBe(90);
      expect(after!.lockedFeatures).toEqual(expect.arrayContaining(["alerts", "reports", "cameras", "maintenance"]));
      expect(after!.limits.drivers).toBeUndefined();
    } finally {
      await getDb().delete(schema.platformSettings).where(eq(schema.platformSettings.key, "signup"));
    }
  });

  it("the owner can delete their account; the empty company is archived", async () => {
    expect((await deletePOST(post("/api/account/delete", { password: "wrong-password", confirm: "DELETE" }, cookie))).status).toBe(400);
    const res = await deletePOST(post("/api/account/delete", { password: SIX_DIGIT_PASSWORD, confirm: "DELETE" }, cookie));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { archived: string[] }).archived).toEqual(["Dhillon Transport"]);
    const [u] = await getDb().select().from(schema.users).where(eq(schema.users.email, "gurpreet@dhillon.test"));
    expect(u).toBeUndefined();
  });

  it("with email on, one code goes to the email and is typed once", async () => {
    const sent: EmailMessage[] = [];
    setEmailTransportForTests(async (m) => {
      sent.push(m);
    });
    await getDb().insert(schema.users).values({ email: "root@signup-rio.test", name: "Root", isSuperAdmin: true, emailVerified: true }).onConflictDoNothing();
    try {
      const body = company({ email: "owner@coded.test", phone: "(647) 555-0170", company: "Coded Freight" });
      const res = await startPOST(post("/api/signup/start", body));
      expect(res.status).toBe(202);
      const r = (await res.json()) as { status: string; token: string; sentTo: { email: string | null; phone: string | null } };
      expect(r.status).toBe("code_sent");
      expect(r.sentTo.email).toMatch(/^o•+@coded\.test$/);
      expect(r.sentTo.phone).toBeNull(); // no texts on this server
      const mail = sent.find((m) => m.template === "signup_code" && m.to === "owner@coded.test");
      const code = /\b(\d{6})\b/.exec(mail!.subject)![1]!;
      // Nothing exists until the code is right.
      const [none] = await getDb().select().from(schema.users).where(eq(schema.users.email, "owner@coded.test"));
      expect(none).toBeUndefined();
      const wrong = code === "000000" ? "111111" : "000000";
      expect((await verifyPOST(post("/api/signup/verify", { token: r.token, code: wrong, password: "a-long-enough-password" }))).status).toBe(400);
      // Send again: a fresh code replaces the old one.
      await getDb().update(schema.phoneCodes).set({ createdAt: new Date(Date.now() - 60_000) });
      const again = await resendPOST(post("/api/signup/resend", { token: r.token }));
      expect(again.status).toBe(200);
      const mail2 = sent.filter((m) => m.template === "signup_code").at(-1)!;
      const code2 = /\b(\d{6})\b/.exec(mail2.subject)![1]!;
      const shortPassword = await verifyPOST(post("/api/signup/verify", { token: r.token, code: code2, password: "82049" }));
      expect(shortPassword.status).toBe(400);
      expect(JSON.stringify(await shortPassword.json())).toContain("at least 6 characters");
      const ok = await verifyPOST(post("/api/signup/verify", { token: r.token, code: code2, password: SIX_DIGIT_PASSWORD }));
      expect(ok.status).toBeLessThan(300);
      const [u] = await getDb().select().from(schema.users).where(eq(schema.users.email, "owner@coded.test"));
      expect(u).toBeDefined();
      // The platform admins hear about it as a sign-up, not a "pricing request" (bug 13).
      const lead = sent.find((m) => m.to === "root@signup-rio.test")!;
      expect(lead).toMatchObject({ template: "lead_signup", subject: "New sign-up: Coded Freight" });
      expect(lead.text).not.toMatch(/pricing request|: -$/im);
    } finally {
      setEmailTransportForTests(null);
    }
  });
});
