/**
 * Sign-in v2 for drivers: a password on top of the mobile number. The number is confirmed once
 * with a text code (at sign-up, or the first code sign-in); after that the driver signs in with
 * their mobile number or email and the password, so no text is sent (and paid for) each time.
 * One account per number, shared by every company row with that number. Only hashes are stored.
 */
import { MIN_PASSWORD_LENGTH } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { writeAudit } from "./audit";
import { isEmailEnabled, sendEmail } from "./email";
import { getServerEnv } from "./env";
import { TooManyRequestsError, UnauthenticatedError, ValidationError } from "./errors";
import { logger } from "./logger";
import { normalizePhone } from "./phone";
import { assertRateLimit } from "./rate-limit";

export const DriverPasswordSchema = z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`).max(128, "That password is too long.");
export const DriverEmailSchema = z.string().trim().toLowerCase().email("Enter a valid email, like you@example.com.").max(200);

/** Zod's first message as a 400 the app shows as is. */
function check<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new ValidationError(r.error.issues[0]?.message ?? "Check what you entered.");
  return r.data;
}

const MAX_TRIES = 5;
const LOCK_MS = 15 * 60_000;
const RESET_MS = 60 * 60_000;
const WRONG = "That mobile number, email or password isn't right.";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const origin = () => new URL(getServerEnv().AUTH_URL).origin;

export type DriverAccountRow = typeof schema.driverAccounts.$inferSelect;

/** The account for a sign-in name: a mobile number, or an email. */
export async function findDriverAccount(login: string): Promise<DriverAccountRow | null> {
  const db = getDb();
  const s = login.trim();
  if (s.includes("@")) {
    const [a] = await db.select().from(schema.driverAccounts).where(sql`lower(${schema.driverAccounts.email}) = ${s.toLowerCase()}`).limit(1);
    return a ?? null;
  }
  const phone = normalizePhone(s);
  if (!phone) return null;
  const [a] = await db.select().from(schema.driverAccounts).where(eq(schema.driverAccounts.phone, phone)).limit(1);
  return a ?? null;
}

export async function driverHasPassword(phone: string | null): Promise<{ hasPassword: boolean; email: string | null }> {
  if (!phone) return { hasPassword: false, email: null };
  const [a] = await getDb().select({ email: schema.driverAccounts.email }).from(schema.driverAccounts).where(eq(schema.driverAccounts.phone, phone));
  return { hasPassword: Boolean(a), email: a?.email ?? null };
}

async function assertEmailFree(email: string, phone: string) {
  const [taken] = await getDb()
    .select({ phone: schema.driverAccounts.phone })
    .from(schema.driverAccounts)
    .where(sql`lower(${schema.driverAccounts.email}) = ${email.toLowerCase()}`)
    .limit(1);
  if (taken && taken.phone !== phone) throw new ValidationError("That email is already used by another driver account. Sign in with it, or use a different email.");
}

/** Checks a sign-up's email and password before the text code is used up. */
export async function assertDriverAccountInput(phone: string, email: string | null | undefined, password: string): Promise<void> {
  check(DriverPasswordSchema, password);
  if (email) await assertEmailFree(check(DriverEmailSchema, email), phone);
}

/**
 * Sets (or changes) the password for a number the caller has just confirmed: a code at sign-up,
 * a code sign-in, or a signed-in app. Email is optional but makes a forgotten password free to reset.
 */
export async function setDriverPassword(phone: string, password: string, email?: string | null, opts: { verified?: boolean } = {}): Promise<void> {
  const pw = check(DriverPasswordSchema, password);
  const mail = email ? check(DriverEmailSchema, email) : null;
  if (mail) await assertEmailFree(mail, phone);
  const passwordHash = await hashPassword(pw);
  const now = new Date();
  await getDb()
    .insert(schema.driverAccounts)
    .values({ phone, email: mail, passwordHash, phoneVerifiedAt: opts.verified === false ? null : now })
    .onConflictDoUpdate({
      target: schema.driverAccounts.phone,
      set: { passwordHash, ...(mail ? { email: mail } : {}), ...(opts.verified === false ? {} : { phoneVerifiedAt: now }), failedAttempts: 0, lockedUntil: null, resetTokenHash: null, resetExpiresAt: null, updatedAt: now }
    });
}

/** Checks a password sign-in. Returns the account's number; wrong tries count up and lock it for 15 minutes. */
export async function checkDriverPassword(login: string, password: string, ip: string | null): Promise<string> {
  await assertRateLimit("driver-pw-ip", ip ?? "unknown", 30, 900, "Too many tries. Wait 15 minutes and try again.");
  await assertRateLimit("driver-pw-login", login.trim().toLowerCase(), 10, 900, "Too many tries. Wait 15 minutes and try again.");
  const a = await findDriverAccount(login);
  if (!a) throw new ValidationError(WRONG);
  const db = getDb();
  if (a.lockedUntil && a.lockedUntil.getTime() > Date.now()) {
    const min = Math.max(1, Math.ceil((a.lockedUntil.getTime() - Date.now()) / 60_000));
    throw new TooManyRequestsError(`Too many wrong passwords. Try again in ${min} minute${min > 1 ? "s" : ""}, or reset your password.`);
  }
  const ok = await verifyPassword({ hash: a.passwordHash, password });
  if (!ok) {
    const tries = a.failedAttempts + 1;
    await db
      .update(schema.driverAccounts)
      .set({ failedAttempts: tries >= MAX_TRIES ? 0 : tries, lockedUntil: tries >= MAX_TRIES ? new Date(Date.now() + LOCK_MS) : a.lockedUntil, updatedAt: new Date() })
      .where(eq(schema.driverAccounts.id, a.id));
    if (tries >= MAX_TRIES) throw new TooManyRequestsError("Too many wrong passwords. Try again in 15 minutes, or reset your password.");
    throw new ValidationError(WRONG);
  }
  if (a.failedAttempts || a.lockedUntil) await db.update(schema.driverAccounts).set({ failedAttempts: 0, lockedUntil: null, updatedAt: new Date() }).where(eq(schema.driverAccounts.id, a.id));
  return a.phone;
}

/** "+19055550142" → "(•••) •••-0142". */
export const maskPhone = (phone: string) => `(•••) •••-${phone.replace(/\D/g, "").slice(-4)}`;

const maskEmail = (e: string) => {
  const [u, d] = e.split("@");
  return `${u!.slice(0, 1)}${"•".repeat(Math.max(2, Math.min(6, u!.length - 1)))}@${d}`;
};

/**
 * Forgot password: a reset link by email when the account has one (free), otherwise the app falls
 * back to a text-code sign-in and then asks for a new password.
 */
export async function startDriverPasswordReset(login: string, ip: string | null): Promise<{ via: "email"; sentTo: string } | { via: "code"; phone: string | null }> {
  await assertRateLimit("driver-pw-reset", ip ?? "unknown", 10, 3600, "Too many tries. Try again later.");
  const byEmail = login.includes("@");
  const a = await findDriverAccount(login);
  // A number comes back only as typed (normalised); for an email, only its last digits, so nobody
  // learns a driver's mobile number from their email without signing in.
  const codePhone = (phone: string | null) => (byEmail ? (phone ? maskPhone(phone) : null) : normalizePhone(login));
  if (!a) return { via: "code", phone: codePhone(null) };
  if (!a.email || !isEmailEnabled()) return { via: "code", phone: codePhone(a.phone) };
  await assertRateLimit("driver-pw-reset-acct", a.id, 3, 3600, "We already sent a reset link. Check your email, or try again in an hour.");
  const token = randomBytes(32).toString("base64url");
  await getDb().update(schema.driverAccounts).set({ resetTokenHash: sha(token), resetExpiresAt: new Date(Date.now() + RESET_MS), updatedAt: new Date() }).where(eq(schema.driverAccounts.id, a.id));
  const link = `${origin()}/driver-app/reset#token=${token}`;
  try {
    await sendEmail({
      to: a.email,
      subject: "Reset your RIO GPS password",
      template: "driver_password_reset",
      text: `Someone asked to reset the password for your RIO GPS driver account.\n\nChoose a new password: ${link}\n\nThe link works for 1 hour. If it wasn't you, you can ignore this email.`,
      html: `<p>Someone asked to reset the password for your RIO GPS driver account.</p><p><a href="${link}">Choose a new password</a></p><p>The link works for 1 hour. If it wasn't you, you can ignore this email.</p>`
    });
  } catch (err) {
    logger.error("driver_password.reset_email_failed", {}, err);
    return { via: "code", phone: codePhone(a.phone) };
  }
  return { via: "email", sentTo: maskEmail(a.email) };
}

/** The reset link's page: a new password for the account the token belongs to. */
export async function finishDriverPasswordReset(token: string, password: string): Promise<void> {
  const pw = check(DriverPasswordSchema, password);
  const db = getDb();
  const [a] = await db
    .select({ id: schema.driverAccounts.id, phone: schema.driverAccounts.phone })
    .from(schema.driverAccounts)
    .where(and(eq(schema.driverAccounts.resetTokenHash, sha(token)), gt(schema.driverAccounts.resetExpiresAt, new Date())));
  if (!a) throw new UnauthenticatedError("This reset link has expired or was already used. Ask for a new one in the app.");
  await db
    .update(schema.driverAccounts)
    .set({ passwordHash: await hashPassword(pw), resetTokenHash: null, resetExpiresAt: null, failedAttempts: 0, lockedUntil: null, updatedAt: new Date() })
    .where(eq(schema.driverAccounts.id, a.id));
  await writeAudit({ action: "driver.password_reset", actorUserId: null, organizationId: null, targetType: "driver_account", targetId: a.id, metadata: {}, ipAddress: null, userAgent: null });
}
