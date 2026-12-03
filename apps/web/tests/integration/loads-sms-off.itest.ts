import "./setup-env";
// Twilio is set up for this file (before any app module reads the settings).
process.env.TWILIO_ACCOUNT_SID = `AC${"1".repeat(32)}`;
process.env.TWILIO_AUTH_TOKEN = "t".repeat(32);
process.env.TWILIO_FROM = "+18885550100";
// Invite texts left OFF (the default): the number is verified for sign-in codes only.
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { POST as createPOST } from "@/app/api/loads/route";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
let cookie = "";
const sent: { to: string; body: string }[] = [];
const realFetch = globalThis.fetch;

const stop = (lat: number) => ({ name: null, address: "Somewhere, ON, Canada", latitude: lat, longitude: -79.4, radiusM: 500, appointmentAt: null });
const create = async (body: Record<string, unknown>) => {
  const res = await createPOST(new Request(`${BASE}/api/loads`, { method: "POST", headers: { cookie, "content-type": "application/json", origin: BASE }, body: JSON.stringify({ driverPhone: "4165550199", pickup: stop(43.6), delivery: stop(45.5), ...body }) }));
  return { status: res.status, json: (await res.json()) as { id: string; sms: { sent: boolean } | null; share: { message: string }; error?: { message: string } } };
};

beforeAll(async () => {
  // Twilio is faked: record what would be sent, answer like Twilio does.
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith("https://api.twilio.com/")) {
      const form = new URLSearchParams(String(init?.body));
      sent.push({ to: form.get("To")!, body: form.get("Body")! });
      return new Response(JSON.stringify({ sid: "SM1" }), { status: 201 });
    }
    return realFetch(url, init);
  });
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  await db.insert(schema.organizations).values({ name: "Quiet Broker", slug: "qb" });
  await createUserWithMembership({ email: "d@qb.test", name: "d", password: PASSWORD, organizationSlug: "qb", role: "DISPATCHER" });
  const res = await getAuth().handler(new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "198.18.6.2" }, body: JSON.stringify({ email: "d@qb.test", password: PASSWORD }) }));
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await closeDb();
});

describe("invite texts switched off (RIO_SMS_INVITES unset)", () => {
  it("never text a load invite, need no consent, and hand the link to the dispatcher", async () => {
    const r = await create({ reference: "Q-1" });
    expect(r.status).toBe(201);
    expect(r.json.sms).toBeNull();
    expect(r.json.share.message).toContain("Q-1");
    const consentAsked = await create({ reference: "Q-2", driverConsent: true });
    expect(consentAsked.status).toBe(201);
    expect(consentAsked.json.sms).toBeNull();
    expect(sent).toHaveLength(0);
  });
});
