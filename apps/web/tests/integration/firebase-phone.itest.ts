import "./setup-env";
// Codes through Firebase (no Twilio): set before any app module reads the settings.
process.env.SMS_CODES_VIA = "firebase";
process.env.FIREBASE_PROJECT_ID = "rio-test-proj";
process.env.FIREBASE_WEB_API_KEY = "AIzaTestKeyThatIsLongEnough123";
delete process.env.TWILIO_ACCOUNT_SID;
import { closeDb, getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as startPOST } from "@/app/api/driver-app/phone/start/route";
import { POST as verifyPOST } from "@/app/api/driver-app/phone/verify/route";
import { setFirebaseKeysForTests } from "@/lib/firebase-phone";

const BASE = "http://localhost:3000";
let ip = 1;
const post = (path: string, body: unknown) => new Request(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${ip++}` }, body: JSON.stringify(body) });
let privateKey: CryptoKey;
let otherKey: CryptoKey;

/** A proof shaped like Google's Firebase ID token. */
async function proof(phone: string, o: { project?: string; key?: CryptoKey; authAgoS?: number; provider?: string } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const project = o.project ?? "rio-test-proj";
  return new SignJWT({ phone_number: phone, auth_time: now - (o.authAgoS ?? 5), firebase: { sign_in_provider: o.provider ?? "phone", identities: { phone: [phone] } } })
    .setProtectedHeader({ alg: "RS256", kid: "test-kid" })
    .setIssuer(`https://securetoken.google.com/${project}`)
    .setAudience(project)
    .setSubject("firebase-uid-1")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(o.key ?? privateKey);
}

beforeAll(async () => {
  await getDb().execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, phone_codes restart identity cascade`);
  const pair = await generateKeyPair("RS256", { extractable: true });
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair("RS256")).privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "test-kid", alg: "RS256", use: "sig" };
  setFirebaseKeysForTests(createLocalJWKSet({ keys: [jwk] }));
});
afterAll(async () => {
  setFirebaseKeysForTests(null);
  await closeDb();
});

describe("driver sign-in with Firebase phone codes", () => {
  const phone = "+14165550888";
  it("start says the app checks the phone with Firebase, and nothing is texted by us", async () => {
    const s = await startPOST(post("/api/driver-app/phone/start", { phone }));
    expect(s.status).toBe(202);
    expect(await s.json()).toMatchObject({ channel: "firebase", newDriver: true });
  });

  it("refuses proofs for another number, another project, an unknown key, an old check, or a non-phone sign-in", async () => {
    const bad = async (code: string) => (await verifyPOST(post("/api/driver-app/phone/verify", { phone, code, name: "Ravi Gill" }))).status;
    expect(await bad(await proof("+14165550999"))).toBe(400);
    expect(await bad(await proof(phone, { project: "someone-else" }))).toBe(400);
    expect(await bad(await proof(phone, { key: otherKey }))).toBe(400);
    expect(await bad(await proof(phone, { authAgoS: 11 * 60 }))).toBe(400);
    expect(await bad(await proof(phone, { provider: "password" }))).toBe(400);
  });

  it("a good proof creates the driver once; the same proof can't be used again", async () => {
    const p = await proof(phone);
    const v = await verifyPOST(post("/api/driver-app/phone/verify", { phone, code: p, name: "Ravi Gill", device: { platform: "ios" } }));
    expect(v.status).toBe(201);
    expect(await v.json()).toMatchObject({ created: true });
    const again = await verifyPOST(post("/api/driver-app/phone/verify", { phone, code: p, device: { platform: "ios" } }));
    expect(again.status).toBe(400);
    // A fresh check signs the same driver in.
    const fresh = await verifyPOST(post("/api/driver-app/phone/verify", { phone, code: await proof(phone, { authAgoS: 7 }), device: { platform: "ios" } }));
    expect(await fresh.json()).toMatchObject({ created: false });
  });

  it("plain 6-digit codes still go through the normal check", async () => {
    expect((await verifyPOST(post("/api/driver-app/phone/verify", { phone, code: "123456" }))).status).toBe(400);
  });
});
