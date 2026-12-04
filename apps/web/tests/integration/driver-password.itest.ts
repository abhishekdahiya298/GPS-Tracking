import "./setup-env";
// Codes through Firebase so the test needs no SMS provider (proofs are signed with a local key).
process.env.SMS_CODES_VIA = "firebase";
process.env.FIREBASE_PROJECT_ID = "rio-test-proj";
process.env.FIREBASE_WEB_API_KEY = "AIzaTestKeyThatIsLongEnough123";
delete process.env.TWILIO_ACCOUNT_SID;
import { closeDb, getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as meGET } from "@/app/api/driver-app/me/route";
import { POST as setPOST } from "@/app/api/driver-app/password/route";
import { POST as forgotPOST } from "@/app/api/driver-app/password/forgot/route";
import { POST as resetPOST } from "@/app/api/driver-app/password/reset/route";
import { POST as signinPOST } from "@/app/api/driver-app/password/signin/route";
import { POST as startPOST } from "@/app/api/driver-app/phone/start/route";
import { POST as verifyPOST } from "@/app/api/driver-app/phone/verify/route";
import { setEmailTransportForTests, type EmailMessage } from "@/lib/email";
import { setFirebaseKeysForTests } from "@/lib/firebase-phone";

const BASE = "http://localhost:3000";
let ip = 1;
const req = (method: string, path: string, body?: unknown, bearer?: string) =>
  new Request(`${BASE}${path}`, { method, headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${(ip++ % 250) + 1}`, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
let key: CryptoKey;
const outbox: EmailMessage[] = [];

async function proof(phone: string, agoS = 5) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ phone_number: phone, auth_time: now - agoS, firebase: { sign_in_provider: "phone" } })
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuer("https://securetoken.google.com/rio-test-proj")
    .setAudience("rio-test-proj")
    .setSubject(`uid-${phone}-${agoS}`)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
}
const signin = (login: string, password: string) => signinPOST(req("POST", "/api/driver-app/password/signin", { login, password, device: { platform: "ios", appVersion: "3.1.0" } }));

beforeAll(async () => {
  await getDb().execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, phone_codes, driver_accounts restart identity cascade`);
  const pair = await generateKeyPair("RS256", { extractable: true });
  key = pair.privateKey;
  setFirebaseKeysForTests(createLocalJWKSet({ keys: [{ ...((await exportJWK(pair.publicKey)) as JWK), kid: "k", alg: "RS256", use: "sig" }] }));
  setEmailTransportForTests(async (m) => {
    outbox.push(m);
  });
});
afterAll(async () => {
  setFirebaseKeysForTests(null);
  setEmailTransportForTests(null);
  await closeDb();
});

describe("driver sign-in v2: password after one code", () => {
  const phone = "+14165550701";
  it("signs up with name, email and password: one code, then the account has a password", async () => {
    const s = await startPOST(req("POST", "/api/driver-app/phone/start", { phone, intent: "signup" }));
    expect(s.status).toBe(202);
    const v = await verifyPOST(req("POST", "/api/driver-app/phone/verify", { phone, code: await proof(phone), name: "Gurpreet Singh", email: "Gurpreet@Example.com", password: "truck-202-go" }));
    expect(v.status).toBe(201);
    const { token } = (await v.json()) as { token: string };
    const me = (await (await meGET(req("GET", "/api/driver-app/me", undefined, token))).json()) as { account: { hasPassword: boolean; email: string | null }; driver: { email: string | null } };
    expect(me.account).toEqual({ hasPassword: true, email: "gurpreet@example.com" });
    expect(me.driver.email).toBe("gurpreet@example.com");
  });

  it("signs in with the mobile number or the email and the password, with no code", async () => {
    expect((await signin("(416) 555-0701", "truck-202-go")).status).toBe(201);
    const r = await signin("GURPREET@example.com", "truck-202-go");
    expect(r.status).toBe(201);
    expect(((await r.json()) as { driver: { name: string } }).driver.name).toBe("Gurpreet Singh");
  });

  it("refuses a wrong password with one message, and locks after 5 wrong tries", async () => {
    const bad = await signin(phone, "nope-nope-nope");
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toMatch(/mobile number, email or password/);
    expect((await signin("nobody@example.com", "whatever1")).status).toBe(400);
    for (let i = 0; i < 3; i++) await signin(phone, "nope-nope-nope");
    const locked = await signin(phone, "nope-nope-nope");
    expect(locked.status).toBe(429);
    expect((await signin(phone, "truck-202-go")).status).toBe(429);
    await getDb().execute(sql`update driver_accounts set locked_until = null, failed_attempts = 0`);
    expect((await signin(phone, "truck-202-go")).status).toBe(201);
  });

  it("sign-up for a number that already has a password says to sign in, and sends no code", async () => {
    const s = await startPOST(req("POST", "/api/driver-app/phone/start", { phone, intent: "signup" }));
    expect(s.status).toBe(400);
    expect(JSON.stringify(await s.json())).toMatch(/already has a RIO GPS account/);
  });

  it("refuses a short password or an email another driver uses before using up the code", async () => {
    const other = "+14165550702";
    const code = await proof(other);
    const short = await verifyPOST(req("POST", "/api/driver-app/phone/verify", { phone: other, code, name: "Maria Lopez", password: "short" }));
    expect(short.status).toBe(400);
    const taken = await verifyPOST(req("POST", "/api/driver-app/phone/verify", { phone: other, code, name: "Maria Lopez", email: "gurpreet@example.com", password: "long-enough-1" }));
    expect(taken.status).toBe(400);
    expect(JSON.stringify(await taken.json())).toMatch(/already used/);
    // The same proof still works: it wasn't used up by the refused tries.
    const ok = await verifyPOST(req("POST", "/api/driver-app/phone/verify", { phone: other, code, name: "Maria Lopez" }));
    expect(ok.status).toBe(201);
    const { token } = (await ok.json()) as { token: string };
    const me = (await (await meGET(req("GET", "/api/driver-app/me", undefined, token))).json()) as { account: { hasPassword: boolean } };
    expect(me.account.hasPassword).toBe(false);
    // Code sign-in without a password: the app asks once to set one.
    const set = await setPOST(req("POST", "/api/driver-app/password", { password: "maria-pass-9", email: "maria@example.com" }, token));
    expect(set.status).toBe(200);
    expect((await signin("maria@example.com", "maria-pass-9")).status).toBe(201);
  });

  it("forgot password: a reset link by email; the new password works once, the old one doesn't", async () => {
    outbox.length = 0;
    const f = (await (await forgotPOST(req("POST", "/api/driver-app/password/forgot", { login: phone }))).json()) as { via: string; sentTo: string };
    expect(f.via).toBe("email");
    expect(f.sentTo).toMatch(/^g.+@example\.com$/);
    const link = /https?:\/\/\S+\/driver-app\/reset#token=([\w-]+)/.exec(outbox[0]!.text);
    expect(link).toBeTruthy();
    const token = link![1]!;
    expect((await resetPOST(req("POST", "/api/driver-app/password/reset", { token, password: "brand-new-pass" }))).status).toBe(200);
    expect((await resetPOST(req("POST", "/api/driver-app/password/reset", { token, password: "again-new-pass" }))).status).toBe(401);
    expect((await signin(phone, "truck-202-go")).status).toBe(400);
    expect((await signin(phone, "brand-new-pass")).status).toBe(201);
  });

  it("forgot password with no email (or no account) falls back to a text-code sign-in", async () => {
    const f = (await (await forgotPOST(req("POST", "/api/driver-app/password/forgot", { login: "(416) 555-0799" }))).json()) as { via: string; phone: string };
    expect(f).toEqual({ via: "code", phone: "+14165550799" });
  });

  it("forgot password by text: sends the code for a number with an account, refuses one with none", async () => {
    await getDb().execute(sql`truncate rate_limits, phone_codes`); // earlier tests already texted this number
    const known = await startPOST(req("POST", "/api/driver-app/phone/start", { phone, intent: "reset" }));
    expect(known.status).toBe(202);
    expect(((await known.json()) as { newDriver: boolean }).newDriver).toBe(false);
    const unknown = await startPOST(req("POST", "/api/driver-app/phone/start", { phone: "(416) 555-0799", intent: "reset" }));
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: { message: string } }).error.message).toMatch(/couldn't find a RIO GPS account/);
  });
});
