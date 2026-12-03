import { createHash } from "node:crypto";
import { getDb, schema } from "@rio-gps/db";
import { eq } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { getServerEnv } from "./env";
import { ValidationError } from "./errors";
import { logger } from "./logger";
import { smsConfigured } from "./sms";

/**
 * Phone sign-in codes through Firebase (Google): Google texts the code and checks it on our
 * /phone-check page; the page gets a Firebase ID token naming the verified phone number, and the
 * server checks that token here instead of our own 6-digit code. No SMS number of ours involved.
 */

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
/** A proof older than this is refused (the user just verified on the page). */
const MAX_AGE_S = 10 * 60;

export function firebaseConfigured(env = getServerEnv()): boolean {
  return Boolean(env.FIREBASE_PROJECT_ID && env.FIREBASE_WEB_API_KEY);
}

/** Who texts sign-in codes: our Twilio number, Google's Firebase, or nobody (codes by email only). */
export function phoneCodesVia(env = getServerEnv()): "twilio" | "firebase" | null {
  if (env.SMS_CODES_VIA === "firebase") return firebaseConfigured(env) ? "firebase" : null;
  if (env.SMS_CODES_VIA === "twilio") return smsConfigured(env) ? "twilio" : null;
  return smsConfigured(env) ? "twilio" : firebaseConfigured(env) ? "firebase" : null;
}

/** The public values the browser needs to start Firebase phone sign-in (none are secrets). */
export function firebaseWebConfig(env = getServerEnv()): { apiKey: string; authDomain: string; projectId: string } | null {
  if (!firebaseConfigured(env)) return null;
  return { apiKey: env.FIREBASE_WEB_API_KEY!, authDomain: env.FIREBASE_AUTH_DOMAIN || `${env.FIREBASE_PROJECT_ID}.firebaseapp.com`, projectId: env.FIREBASE_PROJECT_ID! };
}

/** A Firebase ID token rather than a 6-digit code. */
export function looksLikeFirebaseProof(code: string): boolean {
  return code.length > 100 && code.split(".").length === 3;
}

let googleKeys: JWTVerifyGetKey | null = null;
/** Tests only: check proofs against a local key instead of Google's. */
export function setFirebaseKeysForTests(getKey: JWTVerifyGetKey | null): void {
  googleKeys = getKey;
}

/**
 * Accepts the proof only if Google signed it for our project, it names exactly this phone number,
 * it came from phone sign-in in the last 10 minutes, and it was never used before.
 */
export async function checkFirebasePhoneProof(idToken: string, phoneE164: string, opts: { getKey?: JWTVerifyGetKey; now?: Date } = {}): Promise<void> {
  const env = getServerEnv();
  const projectId = env.FIREBASE_PROJECT_ID;
  const bad = new ValidationError("That phone check didn't work. Get a new code and try again.");
  if (!projectId) throw bad;
  let payload: Record<string, unknown>;
  try {
    const res = await jwtVerify(idToken, opts.getKey ?? (googleKeys ??= createRemoteJWKSet(new URL(JWKS_URL))), {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ["RS256"],
      currentDate: opts.now
    });
    payload = res.payload as Record<string, unknown>;
  } catch (err) {
    logger.warn("firebase_phone.invalid", { reason: err instanceof Error ? err.name : "unknown" });
    throw bad;
  }
  const now = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const firebase = payload.firebase as { sign_in_provider?: string } | undefined;
  const authTime = typeof payload.auth_time === "number" ? payload.auth_time : 0;
  if (payload.phone_number !== phoneE164) throw new ValidationError("That phone check was for a different number. Get a new code for this number.");
  if (firebase?.sign_in_provider !== "phone" || now - authTime > MAX_AGE_S) throw bad;
  // One use only: remember the proof (hashed) as a used phone code.
  const hash = createHash("sha256").update(idToken).digest("hex");
  const db = getDb();
  const [used] = await db.select({ id: schema.phoneCodes.id }).from(schema.phoneCodes).where(eq(schema.phoneCodes.codeHash, hash)).limit(1);
  if (used) throw bad;
  const at = new Date();
  await db.insert(schema.phoneCodes).values({ phone: phoneE164, purpose: "firebase", codeHash: hash, expiresAt: at, verifiedAt: at });
}
