import { phoneHealthAlerts, type NormalizedPosition, type PhoneHealth, type TenantContext } from "@rio-gps/core";
import { appointmentStatus, etaWithAppointment, isAppointmentLate, type AppointmentStatus } from "@rio-gps/core/appointments";
import { estimateLoadEta, etaPositionFresh, isLoadPositionStale, isLoadTracking, loadDistance, stopDeadline, type LoadDistance, type LoadStatus } from "@rio-gps/core/loads";
import { deadlineStops } from "./load-deadlines";
import { PHONE_STALE_MS, phoneAppState } from "@rio-gps/core/driver-status";
import { getDb, schema } from "@rio-gps/db";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { brokerIds, carrierIds } from "./fuel-receipts";
import { writeAudit } from "./audit";
import { getServerEnv } from "./env";
import { ForbiddenError, NotFoundError, TooManyRequestsError, UnauthenticatedError as UnauthorizedError, ValidationError } from "./errors";
import { ingestPosition } from "./ingest";
import { afterStoredPosition } from "./ingest-pipeline";
import { logger } from "./logger";
import { normalizePhone } from "./phone";
import { assertRateLimit } from "./rate-limit";
import { checkDriverSignInCode, issueDriverTestCode, sendDriverSignInCode, sendDriverSignupCode } from "./signup";
import { getPlatformSettings } from "./platform-settings";
import { sendPushMessages } from "./push";
import { phoneCodesVia } from "./firebase-phone";
import { createSelfDriver, feedingLoadIds, ownOrgIds, startOwnLoads } from "./driver-loads";
import { laterPhoneLoads } from "./phone-load-turns";
import { assertDriverAccountInput, checkDriverPassword, driverHasPassword, findDriverAccount, setDriverPassword } from "./driver-password";
import { recordAppLoadPositions } from "./load-public";
import { raiseLoadAlerts, updateTruckLoadsFromDriverPhone } from "./load-tracking";
import { driverHealthAlerts } from "./driver-phone-alerts";
import { chooseSessionRow, pickAssignedVehicle, sessionHomeRow, type SessionCandidate } from "./driver-vehicle-model";

/**
 * The driver app. A driver signs in with a personal invite link (works today) or with their phone
 * number and a text code (when texts work). While signed in, the phone shares its location all the
 * time: every point goes through the same pipeline as a hardware tracker (history, trips, alerts,
 * loads, live map), as a gps_devices row of kind "phone". Tracker first: the phone is the truck's
 * position only when the truck has no tracker of its own.
 */

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

const sha = (v: string) => createHash("sha256").update(`${getServerEnv().AUTH_SECRET}:driver-app:${v}`).digest("hex");
const newToken = () => randomBytes(24).toString("base64url");
const origin = () => new URL(getServerEnv().AUTH_URL).origin;

export const phoneExternalId = (driverId: string) => `phone:${driverId}`;

/** What an independent driver (own account, no company) sees as their company name. */
export const SELF_COMPANY_NAME = "RIO GPS";

// ---------- invites (carrier side) ----------

export interface DriverInviteDto {
  driverId: string;
  url: string;
  appUrl: string;
  expiresAt: string;
}

/** A personal sign-in link for one driver. Older unused links for the driver stop working. */
export async function createDriverInvite(ctx: TenantContext, driverId: string, actorUserId: string): Promise<DriverInviteDto> {
  const db = getDb();
  const [driver] = await db.select({ id: schema.drivers.id, status: schema.drivers.status }).from(schema.drivers).where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, ctx.organizationId)));
  if (!driver) throw new NotFoundError("Driver not found");
  if (driver.status !== "active") throw new ValidationError("This driver is inactive. Make them active first.");
  const out = await issueDriverInvite(ctx.organizationId, driverId, actorUserId);
  await writeAudit({ action: "driver.app_invite_created", actorUserId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: {}, ipAddress: null, userAgent: null });
  return out;
}

/** Low level: a new single-use sign-in link for a driver row (older unused ones stop working). */
export async function issueDriverInvite(organizationId: string, driverId: string, actorUserId: string | null): Promise<DriverInviteDto> {
  const db = getDb();
  const token = newToken();
  const expiresAt = new Date(Date.now() + (await getPlatformSettings()).driverInviteDays * 86_400_000);
  await db.transaction(async (tx) => {
    await tx.update(schema.driverInvites).set({ expiresAt: new Date() }).where(and(eq(schema.driverInvites.driverId, driverId), isNull(schema.driverInvites.usedAt)));
    await tx.insert(schema.driverInvites).values({ organizationId, driverId, tokenHash: sha(token), expiresAt, createdBy: actorUserId });
  });
  return { driverId, url: `${origin()}/driver-app?t=${token}`, appUrl: `riogps://driver?t=${token}`, expiresAt: expiresAt.toISOString() };
}

// ---------- sessions (driver side) ----------

export const DeviceInfoSchema = z.object({
  platform: z.enum(["ios", "android", "web"]).optional(),
  appVersion: z.string().max(40).optional(),
  deviceModel: z.string().max(80).optional()
});
export type DeviceInfo = z.infer<typeof DeviceInfoSchema>;

export interface DriverSessionDto {
  token: string;
  driver: { id: string; name: string; phone: string | null };
  company: { id: string; name: string };
}

async function startSession(driverId: string, info: DeviceInfo): Promise<DriverSessionDto> {
  const db = getDb();
  const token = newToken();
  const out = await db.transaction(async (tx) => {
    const [d] = await tx
      .select({ id: schema.drivers.id, name: schema.drivers.name, phone: schema.drivers.phone, organizationId: schema.drivers.organizationId, status: schema.drivers.status, appLink: schema.drivers.appLink, orgName: schema.organizations.name, orgStatus: schema.organizations.status })
      .from(schema.drivers)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
      .where(eq(schema.drivers.id, driverId))
      .for("update", { of: schema.drivers });
    if (!d || d.status !== "active") throw new ForbiddenError("Your company hasn't set you up as an active driver. Ask them to add you.");
    if (d.orgStatus !== "active") throw new ForbiddenError(`${d.orgName} isn't active on RIO GPS right now.`);
    await ensurePhoneDevice(tx, d.id, d.organizationId, d.name);
    await tx.insert(schema.driverAppSessions).values({ driverId: d.id, organizationId: d.organizationId, tokenHash: sha(token), platform: info.platform ?? null, appVersion: info.appVersion ?? null, deviceModel: info.deviceModel ?? null });
    await tx
      .insert(schema.driverAppStatus)
      .values({ driverId: d.id, organizationId: d.organizationId, signedIn: true, platform: info.platform ?? null, appVersion: info.appVersion ?? null })
      .onConflictDoUpdate({ target: schema.driverAppStatus.driverId, set: { signedIn: true, platform: info.platform ?? null, appVersion: info.appVersion ?? null, updatedAt: new Date() } });
    // An independent driver's hidden home company ("RIO GPS drivers") shows as RIO GPS, like /me.
    return { token, driver: { id: d.id, name: d.name, phone: d.phone }, company: { id: d.organizationId, name: d.appLink === "self" ? SELF_COMPANY_NAME : d.orgName } };
  });
  await writeAudit({ action: "driver.app_signed_in", actorUserId: null, organizationId: out.company.id, targetType: "driver", targetId: out.driver.id, metadata: { platform: info.platform ?? null }, ipAddress: null, userAgent: null });
  return out;
}

/** The driver's phone as a "device" (created once, kept across sign-ins). */
async function ensurePhoneDevice(tx: Tx, driverId: string, organizationId: string, name: string): Promise<string> {
  const [existing] = await tx.select({ id: schema.drivers.phoneDeviceId }).from(schema.drivers).where(eq(schema.drivers.id, driverId));
  if (existing?.id) {
    await tx.update(schema.gpsDevices).set({ status: "active", organizationId, updatedAt: new Date() }).where(eq(schema.gpsDevices.id, existing.id));
    return existing.id;
  }
  const [provider] = await tx.select({ id: schema.gpsProviders.id }).from(schema.gpsProviders).where(eq(schema.gpsProviders.organizationId, organizationId)).limit(1);
  const [dev] = await tx
    .insert(schema.gpsDevices)
    .values({ organizationId, providerId: provider?.id ?? null, externalDeviceId: phoneExternalId(driverId), imei: `phone-${driverId}`, kind: "phone", model: "Phone (driver app)", name: `${name}'s phone`, status: "active" })
    .onConflictDoUpdate({ target: schema.gpsDevices.imei, set: { organizationId, status: "active", updatedAt: new Date() } })
    .returning({ id: schema.gpsDevices.id });
  await tx.update(schema.drivers).set({ phoneDeviceId: dev!.id }).where(eq(schema.drivers.id, driverId));
  return dev!.id;
}

/** The personal invite link signs the driver in (once). */
export async function redeemDriverInvite(token: string, info: DeviceInfo, ip: string | null): Promise<DriverSessionDto> {
  await assertRateLimit("driver-app-invite", ip ?? "unknown", 20, 3600, "Too many tries. Try again later.");
  const db = getDb();
  const [inv] = await db.select().from(schema.driverInvites).where(eq(schema.driverInvites.tokenHash, sha(token)));
  if (!inv || inv.usedAt || inv.expiresAt < new Date()) throw new ValidationError("This invite link has expired or was already used. Ask your company for a new one.");
  await db.update(schema.driverInvites).set({ usedAt: new Date() }).where(eq(schema.driverInvites.id, inv.id));
  // Opening the company's personal link is the driver saying yes to that company.
  await db.update(schema.drivers).set({ appLink: "active", appLinkAt: new Date() }).where(and(eq(schema.drivers.id, inv.driverId), inArray(schema.drivers.appLink, ["pending", "declined", "left"])));
  return startSession(inv.driverId, info);
}

export type PhoneStartDto = {
  sentTo: string | null;
  /** "firebase": the app opens /phone-check, where Google texts and checks the code. */
  channel: "sms" | "email" | "test" | "firebase" | null;
  /** No account for this number yet: the app asks for the driver's name, then makes the account. */
  newDriver: boolean;
  /** Test numbers only (demo range or the platform's test list): the code, for the app to fill in. */
  testCode?: string;
};

/** Demo numbers get codes back only outside production, or when RIO_DEMO_DRIVER_CODES=1. */
export function demoDriverCodesOn(env: { NODE_ENV: string; RIO_DEMO_DRIVER_CODES?: "0" | "1" } = getServerEnv()): boolean {
  if (env.RIO_DEMO_DRIVER_CODES) return env.RIO_DEMO_DRIVER_CODES === "1";
  return env.NODE_ENV !== "production";
}

/** Demo numbers +1 xxx 555-01xx (see demoDriverCodesOn), or a number on the platform's test list. */
export async function isTestDriverNumber(phone: string): Promise<boolean> {
  if (/^\+1\d{3}55501\d{2}$/.test(phone) && demoDriverCodesOn()) return true;
  const list = (await getPlatformSettings()).driverTestNumbers
    .split(/[\n,;]+/)
    .map((x) => normalizePhone(x.trim()))
    .filter(Boolean);
  return list.includes(phone);
}

/**
 * Phone sign-in or sign-up, step 1. Anyone can be a driver with their mobile number (no company
 * needed). The code goes by text when texts work; for a driver a company already has, by email
 * until then; for test numbers it comes back to the app.
 */
export async function startDriverPhoneSignIn(phoneRaw: string, ip: string | null, intent: "signin" | "signup" | "reset" = "signin"): Promise<PhoneStartDto> {
  await assertRateLimit("driver-app-phone", ip ?? "unknown", 10, 3600, "Too many tries. Try again later.");
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new ValidationError("Enter your mobile number, like (905) 555-0121.");
  // Sign-up for a number that already has a password: no text needed, they sign in instead.
  if (intent === "signup" && (await findDriverAccount(phone))) throw new ValidationError("This number already has a RIO GPS account. Sign in with your password, or reset it.");
  const [d] = await activeDriversByPhone(phone);
  // Forgot password: only for numbers that have an account, so we never text a stranger a sign-up code.
  if (intent === "reset" && !d && !(await findDriverAccount(phone))) throw new ValidationError("We couldn't find a RIO GPS account for this number. Check the number, or create a free account.");
  if (await isTestDriverNumber(phone)) {
    return { sentTo: null, channel: "test", newDriver: !d, testCode: await issueDriverTestCode(phone) };
  }
  if (!d) {
    if (phoneCodesVia() === null) throw new ValidationError("Text codes are coming soon, so new numbers can't sign up yet. If a company you drive for uses RIO GPS, ask them to add you with your email, or to send you their RIO GPS link.");
    const sent = await sendDriverSignupCode(phone);
    return { sentTo: sent.phone, channel: sent.phoneVia === "firebase" ? "firebase" : "sms", newDriver: true };
  }
  if (phoneCodesVia() === null && !d.email) {
    throw new ValidationError("We can't send you a code yet. Ask your company to add your email in RIO GPS, or to send you the app link.");
  }
  const sent = await sendDriverSignInCode(phone, { email: d.email, name: d.name });
  return sent.phone ? { sentTo: sent.phone, channel: sent.phoneVia === "firebase" ? "firebase" : "sms", newDriver: false } : { sentTo: sent.email, channel: "email", newDriver: false };
}

/** Step 2: the right code signs the driver in; a new number becomes a free driver account (needs a name). */
export async function verifyDriverPhoneSignIn(phoneRaw: string, code: string, info: DeviceInfo, name?: string | null, account?: { email?: string | null; password?: string | null }): Promise<DriverSessionDto & { created: boolean }> {
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new ValidationError("Enter your mobile number, like (905) 555-0121.");
  const [d0] = await activeDriversByPhone(phone);
  if (!d0 && !name?.trim()) throw new ValidationError("Enter your name to create your account.");
  // Sign-in v2: a password chosen at sign-up is checked before the code is used up.
  if (account?.password) await assertDriverAccountInput(phone, account.email, account.password);
  await checkDriverSignInCode(phone, code);
  if (account?.password) await setDriverPassword(phone, account.password, account.email);
  const [d] = await activeDriversByPhone(phone);
  if (d) {
    // A company that only asked (pending) gets nothing until the driver accepts it.
    if (account?.email && d.appLink !== "pending") await getDb().update(schema.drivers).set({ email: account.email.trim().toLowerCase(), updatedAt: new Date() }).where(and(eq(schema.drivers.id, d.id), isNull(schema.drivers.email)));
    return { ...(await startSession(d.id, info)), created: false };
  }
  const id = await createSelfDriver(phone, name!.trim());
  if (account?.email) await getDb().update(schema.drivers).set({ email: account.email.trim().toLowerCase() }).where(eq(schema.drivers.id, id));
  await writeAudit({ action: "driver.signed_up", actorUserId: null, organizationId: null, targetType: "driver", targetId: id, metadata: { password: Boolean(account?.password) }, ipAddress: null, userAgent: null });
  return { ...(await startSession(id, info)), created: true };
}

/** Sign-in v2: mobile number or email + password. No text is sent. */
export async function signInDriverWithPassword(login: string, password: string, info: DeviceInfo, ip: string | null): Promise<DriverSessionDto> {
  const phone = await checkDriverPassword(login, password, ip);
  const [d] = await activeDriversByPhone(phone);
  if (d) return startSession(d.id, info);
  // Every company let the driver go: they keep their own free account.
  const [any] = await getDb().select({ name: schema.drivers.name }).from(schema.drivers).where(eq(schema.drivers.phone, phone)).orderBy(desc(schema.drivers.updatedAt)).limit(1);
  return startSession(await createSelfDriver(phone, any?.name || "Driver"), info);
}

/** A signed-in driver sets or changes their password (after a code sign-in, or from Me). */
export async function setSignedInDriverPassword(auth: DriverAuth, password: string, email?: string | null): Promise<{ hasPassword: true; email: string | null }> {
  const [d] = await getDb().select({ phone: schema.drivers.phone }).from(schema.drivers).where(eq(schema.drivers.id, auth.driverId));
  if (!d?.phone) throw new ValidationError("Add your mobile number first: your company has none for you.");
  await setDriverPassword(d.phone, password, email);
  await writeAudit({ action: "driver.password_set", actorUserId: null, organizationId: auth.organizationId, targetType: "driver", targetId: auth.driverId, metadata: { email: Boolean(email) }, ipAddress: null, userAgent: null });
  return { hasPassword: true, email: (await driverHasPassword(d.phone)).email };
}

type SessionRow = SessionCandidate & { organizationId: string; name: string; email: string | null };

/**
 * Every row a sign-in for this number could belong to (accepted, pending, own account) with what
 * decides the choice: the truck and the newest open load at that company.
 */
async function sessionCandidates(phone: string): Promise<SessionRow[]> {
  const rows = await getDb().execute<{ id: string; organization_id: string; name: string; email: string | null; app_link: string; app_link_at: Date | string | null; vehicle_id: string | null; assigned_at: Date | string | null; created_at: Date | string; open_load_at: Date | string | null }>(sql`
    select d.id, d.organization_id, d.name, d.email, d.app_link, d.app_link_at, d.vehicle_id, d.assigned_at, d.created_at,
           case when d.app_link = 'active' then (
             select max(coalesce(l.accepted_at, l.created_at)) from loads l
             where l.organization_id = d.organization_id
               and l.status in ('tracking', 'at_pickup', 'in_transit', 'at_delivery')
               and ((d.vehicle_id is not null and l.vehicle_id = d.vehicle_id) or l.driver_phone = d.phone or l.co_driver_phone = d.phone)
           ) end as open_load_at
    from drivers d join organizations o on o.id = d.organization_id and o.status = 'active'
    where d.phone = ${phone} and d.status = 'active' and d.app_link in ('active', 'pending', 'self')`);
  const date = (v: Date | string | null) => (v ? new Date(v) : null);
  return rows.map((r) => ({ id: r.id, organizationId: r.organization_id, name: r.name, email: r.email, appLink: r.app_link, appLinkAt: date(r.app_link_at), vehicleId: r.vehicle_id, assignedAt: date(r.assigned_at), createdAt: new Date(r.created_at), openLoadAt: date(r.open_load_at) }));
}

/**
 * The driver row a new sign-in for this number belongs to (chooseSessionRow), or none. `email` is
 * the address a sign-in code can go to: the chosen row's, else one an accepted company has.
 */
async function activeDriversByPhone(phone: string): Promise<{ id: string; email: string | null; name: string; appLink: string }[]> {
  const rows = await sessionCandidates(phone);
  const pick = chooseSessionRow(rows);
  if (!pick) return [];
  const email = pick.email ?? rows.find((r) => r.appLink === "active" && r.email)?.email ?? rows.find((r) => r.email)?.email ?? null;
  return [{ id: pick.id, email, name: pick.name, appLink: pick.appLink }];
}

export interface DriverAuth {
  sessionId: string;
  driverId: string;
  organizationId: string;
}

/** "Authorization: Bearer <token>" from the driver app. */
export async function authenticateDriver(request: Request): Promise<DriverAuth> {
  const h = request.headers.get("authorization") ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token) throw new UnauthorizedError("Sign in to the driver app");
  const db = getDb();
  const [s] = await db
    .select({ id: schema.driverAppSessions.id, driverId: schema.driverAppSessions.driverId, organizationId: schema.driverAppSessions.organizationId, revokedAt: schema.driverAppSessions.revokedAt, status: schema.drivers.status, lastSeenAt: schema.driverAppSessions.lastSeenAt })
    .from(schema.driverAppSessions)
    .innerJoin(schema.drivers, eq(schema.drivers.id, schema.driverAppSessions.driverId))
    .where(eq(schema.driverAppSessions.tokenHash, sha(token)));
  if (!s || s.revokedAt || s.status !== "active") throw new UnauthorizedError("Your sign-in has ended. Sign in again.");
  if (Date.now() - s.lastSeenAt.getTime() > 5 * 60_000) await db.update(schema.driverAppSessions).set({ lastSeenAt: new Date() }).where(eq(schema.driverAppSessions.id, s.id));
  return { sessionId: s.id, driverId: s.driverId, organizationId: s.organizationId };
}

/**
 * A sign-in made on the driver's own free account (link "self") moves to a company once the driver
 * has accepted one, like a fresh sign-in would pick it. Without this the app kept reading the
 * own-account row: "RIO GPS" in the header and "No vehicle assigned" after the owner gave a truck.
 * Returns the sign-in as it is now.
 */
export async function settleDriverSession(auth: DriverAuth): Promise<DriverAuth> {
  const db = getDb();
  const [cur] = await db.select({ id: schema.drivers.id, appLink: schema.drivers.appLink, phone: schema.drivers.phone }).from(schema.drivers).where(eq(schema.drivers.id, auth.driverId));
  if (!cur?.phone || cur.appLink !== "self") return auth;
  const rows = await sessionCandidates(cur.phone);
  const home = sessionHomeRow(cur, rows);
  if (!home) return auth;
  await db.transaction(async (tx) => {
    await ensurePhoneDevice(tx, home.id, home.organizationId, home.name);
    await tx.update(schema.driverAppSessions).set({ driverId: home.id, organizationId: home.organizationId }).where(eq(schema.driverAppSessions.id, auth.sessionId));
    await tx
      .insert(schema.driverAppStatus)
      .values({ driverId: home.id, organizationId: home.organizationId, signedIn: true })
      .onConflictDoUpdate({ target: schema.driverAppStatus.driverId, set: { signedIn: true, updatedAt: new Date() } });
  });
  await writeAudit({ action: "driver.app_session_moved", actorUserId: null, organizationId: home.organizationId, targetType: "driver", targetId: home.id, metadata: { from: "own_account" }, ipAddress: null, userAgent: null });
  return { sessionId: auth.sessionId, driverId: home.id, organizationId: home.organizationId };
}

export async function signOutDriver(auth: DriverAuth): Promise<void> {
  const db = getDb();
  await db.update(schema.driverAppSessions).set({ revokedAt: new Date() }).where(eq(schema.driverAppSessions.id, auth.sessionId));
  const [open] = await db.select({ id: schema.driverAppSessions.id }).from(schema.driverAppSessions).where(and(eq(schema.driverAppSessions.driverId, auth.driverId), isNull(schema.driverAppSessions.revokedAt))).limit(1);
  if (!open) await db.update(schema.driverAppStatus).set({ signedIn: false, updatedAt: new Date() }).where(eq(schema.driverAppStatus.driverId, auth.driverId));
  await writeAudit({ action: "driver.app_signed_out", actorUserId: null, organizationId: auth.organizationId, targetType: "driver", targetId: auth.driverId, metadata: {}, ipAddress: null, userAgent: null });
}

/** The carrier signs a driver out of every phone (or making them inactive does). */
export async function signOutDriverEverywhere(organizationId: string, driverId: string, actorUserId: string | null): Promise<number> {
  const db = getDb();
  // Another company's driver (or a made-up id) is "not found" and nothing is written (bugs-edge E-12).
  const [own] = await db.select({ id: schema.drivers.id }).from(schema.drivers).where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, organizationId)));
  if (!own) throw new NotFoundError("Driver not found");
  const tokens = await openPushTokens(organizationId, driverId);
  const rows = await db
    .update(schema.driverAppSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(schema.driverAppSessions.driverId, driverId), eq(schema.driverAppSessions.organizationId, organizationId), isNull(schema.driverAppSessions.revokedAt)))
    .returning({ id: schema.driverAppSessions.id });
  await db
    .update(schema.driverAppStatus)
    .set({ signedIn: false, updatedAt: new Date() })
    .where(and(eq(schema.driverAppStatus.driverId, driverId), eq(schema.driverAppStatus.organizationId, organizationId)));
  if (rows.length) await writeAudit({ action: "driver.app_signed_out_by_company", actorUserId, organizationId, targetType: "driver", targetId: driverId, metadata: { sessions: rows.length }, ipAddress: null, userAgent: null });
  // The phone shows "You're signed out" (D15) even before the app next talks to the server.
  if (tokens.length) await sendPushMessages(tokens.map((to) => ({ to, title: "You're signed out", body: "Your company signed you out of RIO GPS. Location sharing has stopped.", data: { type: "driver_signed_out" }, sound: "default" as const, channelId: "alerts" })));
  return rows.length;
}

// ---------- push to the driver's phone ----------

async function openPushTokens(organizationId: string, driverId: string): Promise<string[]> {
  const rows = await getDb()
    .select({ token: schema.driverAppSessions.pushToken })
    .from(schema.driverAppSessions)
    .where(and(eq(schema.driverAppSessions.driverId, driverId), eq(schema.driverAppSessions.organizationId, organizationId), isNull(schema.driverAppSessions.revokedAt), isNotNull(schema.driverAppSessions.pushToken)));
  return [...new Set(rows.map((r) => r.token!).filter(Boolean))];
}

export const PushTokenSchema = z.object({ token: z.string().trim().min(10).max(300).regex(/^(ExponentPushToken|ExpoPushToken)\[.+\]$/, "Not a push address").nullable() });

/** The driver app saves (or clears) this phone's push address for its session. */
export async function setDriverPushToken(auth: DriverAuth, token: string | null): Promise<void> {
  await getDb().transaction(async (tx) => {
    // One phone, one sign-in: the address leaves any other session that still holds it (the phone
    // changed hands, or the app was reinstalled without signing out), so pushes reach this driver only.
    if (token) await tx.update(schema.driverAppSessions).set({ pushToken: null }).where(and(eq(schema.driverAppSessions.pushToken, token), sql`${schema.driverAppSessions.id} <> ${auth.sessionId}`));
    await tx.update(schema.driverAppSessions).set({ pushToken: token }).where(eq(schema.driverAppSessions.id, auth.sessionId));
  });
}

/** How long the company waits before asking the same driver again. */
export const ASK_LOCATION_EVERY_MS = 15 * 60_000;
export const AskLocationSchema = z.object({ message: z.string().trim().max(240).optional() });

/**
 * "Ask to turn on location" (A10B, O6): a push to the driver's phone with a Turn on button.
 * At most once every 15 minutes per driver; the driver sees who asked.
 */
export async function askDriverLocation(ctx: TenantContext, driverId: string, actor: { userId: string; name: string }, message?: string, now = new Date()): Promise<{ sent: number; askedAt: string; nextAt: string }> {
  const db = getDb();
  const [d] = await db
    .select({ id: schema.drivers.id, name: schema.drivers.name, status: schema.drivers.status, askedAt: schema.driverAppStatus.locationAskedAt, signedIn: schema.driverAppStatus.signedIn })
    .from(schema.drivers)
    .leftJoin(schema.driverAppStatus, eq(schema.driverAppStatus.driverId, schema.drivers.id))
    .where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, ctx.organizationId)));
  if (!d) throw new NotFoundError("Driver not found");
  if (d.status !== "active") throw new ValidationError("This driver is inactive.");
  if (!d.signedIn) throw new ValidationError(`${d.name} isn't signed in to the driver app. Send an app invite instead.`);
  if (d.askedAt && now.getTime() - d.askedAt.getTime() < ASK_LOCATION_EVERY_MS) {
    const wait = Math.ceil((ASK_LOCATION_EVERY_MS - (now.getTime() - d.askedAt.getTime())) / 60_000);
    throw new TooManyRequestsError(`You asked recently. You can ask ${d.name} again in ${wait} min.`);
  }
  const tokens = await openPushTokens(ctx.organizationId, driverId);
  if (!tokens.length) throw new ValidationError(`${d.name}'s phone hasn't turned on notifications. Call them instead.`);
  const body = message?.trim() || "Your company can't see your location. Tap to turn it back on.";
  const { sent } = await sendPushMessages(
    tokens.map((to) => ({ to, title: `${actor.name} asks: turn on location`, body, data: { type: "location_request", from: actor.name, message: message?.trim() ?? "", at: now.toISOString() }, sound: "default" as const, channelId: "alerts" }))
  );
  await db.update(schema.driverAppStatus).set({ locationAskedAt: now, locationAskedBy: actor.userId, updatedAt: now }).where(and(eq(schema.driverAppStatus.driverId, driverId), eq(schema.driverAppStatus.organizationId, ctx.organizationId)));
  await writeAudit({ action: "driver.location_requested", actorUserId: actor.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: { sent, message: message?.trim() ?? null }, ipAddress: null, userAgent: null });
  return { sent, askedAt: now.toISOString(), nextAt: new Date(now.getTime() + ASK_LOCATION_EVERY_MS).toISOString() };
}

// ---------- location reports ----------

const Point = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  speedKph: z.number().min(0).max(400).nullable().optional(),
  headingDeg: z.number().min(0).max(360).nullable().optional(),
  altitudeM: z.number().min(-1000).max(10000).nullable().optional(),
  accuracyM: z.number().min(0).max(100000).nullable().optional(),
  recordedAt: z.coerce.date()
});

export const DriverReportSchema = z.object({
  points: z.array(Point).max(500).default([]),
  battery: z.object({ pct: z.number().int().min(0).max(100), charging: z.boolean().optional() }).optional(),
  permission: z.enum(["always", "while_using", "off"]).optional(),
  locationEnabled: z.boolean().optional(),
  appVersion: z.string().max(40).optional(),
  platform: z.enum(["ios", "android", "web"]).optional()
});
export type DriverReport = z.infer<typeof DriverReportSchema>;

/** Points worse than this are dropped (a phone with no GPS lock guesses from cell towers). */

/**
 * Stores the phone's points (oldest first) through the tracker pipeline and updates the phone's
 * status (battery, permission). Queued points from a dead zone are accepted (history only when older
 * than the current position).
 */
export async function recordDriverReport(auth: DriverAuth, report: DriverReport, now = new Date()): Promise<{ stored: number }> {
  const db = getDb();
  const [me] = await db.select({ id: schema.drivers.id }).from(schema.drivers).where(eq(schema.drivers.id, auth.driverId));
  if (!me) throw new UnauthorizedError("Your sign-in has ended. Sign in again.");
  const { driverMaxAccuracyM: maxAccuracyM } = await getPlatformSettings();
  const points = [...report.points].filter((p) => p.recordedAt.getTime() <= now.getTime() + 120_000 && (p.accuracyM ?? 0) <= maxAccuracyM).sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  // The phone's state before this report, for "location turned off" / "battery low" alerts.
  const [prevStatus] = await db
    .select({ permission: schema.driverAppStatus.permission, locationEnabled: schema.driverAppStatus.locationEnabled, batteryPct: schema.driverAppStatus.batteryPct, charging: schema.driverAppStatus.charging })
    .from(schema.driverAppStatus)
    .where(eq(schema.driverAppStatus.driverId, auth.driverId));
  // Driver-first: one phone, every company the driver said yes to. A company that only asked
  // (pending), was declined or was left gets nothing.
  let stored = 0;
  const targets = await sharingTargets(auth.driverId);
  for (const driver of targets) {
    stored = Math.max(stored, await storeFor(driver, points, report, now));
  }
  // Loads sent to this phone (own company or accepted from a broker) follow the same points.
  const [d] = await db.select({ phone: schema.drivers.phone, name: schema.drivers.name }).from(schema.drivers).where(eq(schema.drivers.id, auth.driverId));
  if (d?.phone) await phoneHealthLoadAlerts(d.phone, d.name, prevStatus ?? null, report, now);
  // A working driver with no load on this phone: the companies hear about it too (core driver-phone-alerts).
  await driverHealthAlerts(
    targets,
    prevStatus ?? null,
    {
      permission: report.permission ?? prevStatus?.permission ?? null,
      locationEnabled: report.locationEnabled ?? prevStatus?.locationEnabled ?? null,
      batteryPct: report.battery ? report.battery.pct : (prevStatus?.batteryPct ?? null),
      charging: report.battery ? (report.battery.charging ?? null) : (prevStatus?.charging ?? null)
    },
    now
  ).catch((err) => logger.error("driver_app.driver_alerts_failed", {}, err));
  if (d?.phone && points.length) {
    const positions = points.map((p) => ({ latitude: p.latitude, longitude: p.longitude, accuracyM: p.accuracyM ?? null, speedKph: p.speedKph ?? null, headingDeg: p.headingDeg ?? null, recordedAt: p.recordedAt.toISOString() }));
    for (const loadId of await feedingLoadIds(d.phone)) {
      const r = await recordAppLoadPositions(loadId, positions, now).catch((err) => {
        logger.error("driver_app.load_feed_failed", { loadId }, err);
        return null;
      });
      if (r) stored = Math.max(stored, r.accepted);
    }
    // Truck loads whose tracker has gone silent follow this phone until the tracker is back.
    await updateTruckLoadsFromDriverPhone(d.phone, targets.map((t) => t.organizationId), points.map((p) => ({ latitude: p.latitude, longitude: p.longitude, accuracyM: p.accuracyM ?? null, speedKph: p.speedKph ?? null, at: p.recordedAt })), now);
  }
  return { stored };
}

/**
 * A phone-tracked load needs the phone: when the driver turns location off or the battery runs low
 * while it is under way, the company that sent it hears about it at once (once per change).
 */
async function phoneHealthLoadAlerts(phone: string, driverName: string, prev: PhoneHealth | null, report: DriverReport, now: Date) {
  const next: PhoneHealth = {
    permission: report.permission ?? prev?.permission ?? null,
    locationEnabled: report.locationEnabled ?? prev?.locationEnabled ?? null,
    batteryPct: report.battery ? report.battery.pct : (prev?.batteryPct ?? null),
    charging: report.battery ? (report.battery.charging ?? null) : (prev?.charging ?? null)
  };
  const types = phoneHealthAlerts(prev, next);
  if (!types.length) return;
  try {
    const ids = await feedingLoadIds(phone);
    if (!ids.length) return;
    const loads = await getDb().select({ id: schema.loads.id, organizationId: schema.loads.organizationId, reference: schema.loads.reference, vehicleId: schema.loads.vehicleId }).from(schema.loads).where(inArray(schema.loads.id, ids));
    for (const l of loads) await raiseLoadAlerts(l, types.map((type) => ({ type, at: now, details: { driverName, ...(type === "load_low_battery" ? { batteryPct: next.batteryPct } : {}) } })));
  } catch (err) {
    logger.error("driver_app.phone_alerts_failed", {}, err);
  }
}

type Target = { id: string; organizationId: string; phoneDeviceId: string | null; vehicleId: string | null; name: string };

/** The driver rows (one per company) that receive this phone's location. */
export async function sharingTargets(driverId: string): Promise<Target[]> {
  const db = getDb();
  const cols = { id: schema.drivers.id, organizationId: schema.drivers.organizationId, phoneDeviceId: schema.drivers.phoneDeviceId, vehicleId: schema.drivers.vehicleId, name: schema.drivers.name, phone: schema.drivers.phone };
  const [d] = await db.select(cols).from(schema.drivers).where(eq(schema.drivers.id, driverId));
  if (!d) return [];
  const rows = await db
    .select(cols)
    .from(schema.drivers)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
    .where(and(d.phone ? eq(schema.drivers.phone, d.phone) : eq(schema.drivers.id, d.id), eq(schema.drivers.status, "active"), eq(schema.organizations.status, "active"), eq(schema.drivers.appLink, "active")));
  return rows.map(({ phone: _p, ...r }) => r);
}

async function storeFor(driver: Target, points: DriverReport["points"], report: DriverReport, now: Date): Promise<number> {
  const db = getDb();
  const deviceId = driver.phoneDeviceId ?? (await db.transaction((tx) => ensurePhoneDevice(tx, driver.id, driver.organizationId, driver.name)));
  await syncPhoneAssignment(driver.organizationId, deviceId, driver.vehicleId, now);
  let stored = 0;
  let lastFix: Date | null = null;
  for (const p of points) {
    const pos: NormalizedPosition = {
      externalDeviceId: phoneExternalId(driver.id),
      imei: null,
      latitude: p.latitude,
      longitude: p.longitude,
      speedKph: p.speedKph ?? null,
      headingDeg: p.headingDeg ?? null,
      altitudeM: p.altitudeM ?? null,
      recordedAt: p.recordedAt,
      valid: true,
      ignition: null,
      motion: p.speedKph !== null && p.speedKph !== undefined ? p.speedKph >= 5 : null
    };
    const outcome = await ingestPosition(pos, { now });
    if (outcome.status === "stored") {
      stored++;
      lastFix = p.recordedAt;
      if (outcome.currentUpdated) await afterStoredPosition({ id: outcome.deviceId, organizationId: outcome.organizationId }, pos, p.accuracyM ?? null);
    }
  }
  await db
    .insert(schema.driverAppStatus)
    .values({
      driverId: driver.id,
      organizationId: driver.organizationId,
      signedIn: true,
      batteryPct: report.battery?.pct ?? null,
      charging: report.battery?.charging ?? null,
      permission: report.permission ?? null,
      locationEnabled: report.locationEnabled ?? null,
      platform: report.platform ?? null,
      appVersion: report.appVersion ?? null,
      lastReportAt: now,
      lastFixAt: lastFix
    })
    .onConflictDoUpdate({
      target: schema.driverAppStatus.driverId,
      set: {
        signedIn: true,
        lastReportAt: now,
        updatedAt: now,
        ...(report.battery ? { batteryPct: report.battery.pct, charging: report.battery.charging ?? null } : {}),
        ...(report.permission ? { permission: report.permission } : {}),
        ...(report.locationEnabled !== undefined ? { locationEnabled: report.locationEnabled } : {}),
        ...(report.platform ? { platform: report.platform } : {}),
        ...(report.appVersion ? { appVersion: report.appVersion } : {}),
        ...(lastFix ? { lastFixAt: sql`greatest(${schema.driverAppStatus.lastFixAt}, ${lastFix.toISOString()}::timestamptz)` } : {})
      }
    });
  return stored;
}

/**
 * Tracker first: the phone stands for the driver's truck only when that truck has no tracker of its
 * own. Otherwise (or with no truck) the phone is unassigned and shows as the driver.
 */
async function syncPhoneAssignment(organizationId: string, phoneDeviceId: string, vehicleId: string | null, now: Date): Promise<void> {
  const db = getDb();
  let target: string | null = null;
  if (vehicleId) {
    const [tracker] = await db
      .select({ id: schema.deviceAssignments.id })
      .from(schema.deviceAssignments)
      .innerJoin(schema.gpsDevices, eq(schema.gpsDevices.id, schema.deviceAssignments.deviceId))
      .where(and(eq(schema.deviceAssignments.vehicleId, vehicleId), eq(schema.deviceAssignments.organizationId, organizationId), isNull(schema.deviceAssignments.unassignedAt), eq(schema.gpsDevices.kind, "tracker"), eq(schema.gpsDevices.status, "active")))
      .limit(1);
    if (!tracker) target = vehicleId;
  }
  const [current] = await db
    .select({ id: schema.deviceAssignments.id, vehicleId: schema.deviceAssignments.vehicleId })
    .from(schema.deviceAssignments)
    .where(and(eq(schema.deviceAssignments.deviceId, phoneDeviceId), eq(schema.deviceAssignments.organizationId, organizationId), isNull(schema.deviceAssignments.unassignedAt)))
    .limit(1);
  if ((current?.vehicleId ?? null) === target) return;
  await db.transaction(async (tx) => {
    if (current) await tx.update(schema.deviceAssignments).set({ unassignedAt: now }).where(eq(schema.deviceAssignments.id, current.id));
    if (target) await tx.insert(schema.deviceAssignments).values({ organizationId, deviceId: phoneDeviceId, vehicleId: target, assignedAt: now });
  });
}

// ---------- what the driver app shows ----------

export interface DriverMeDto {
  driver: { id: string; name: string; phone: string | null; email: string | null; licenseNumber: string | null; licenseExpiresOn: string | null; /** Set when the driver has a picture (GET /driver-app/me/photo?v=). */ photoVersion?: number | null };
  /** This company's link to the driver: pending until the driver accepts. */
  link: "pending" | "active" | "declined" | "left" | "self";
  /** Companies waiting for the driver to accept. */
  pendingRequests: number;
  /** Companies that see the driver's location now. */
  companiesSharing: number;
  company: { id: string; name: string; phone: string | null };
  /** The truck the driver's company assigned; `company` says which company (a driver can work for several). */
  vehicle: { id: string; name: string; type: string; licensePlate: string | null; plateRegion: string | null; unitNumber: string | null; description: string | null; company: { id: string; name: string } } | null;
  sharing: { always: true; note: string };
  /** The company asked to turn location on in the last hour. */
  locationRequest: { at: string; from: string | null } | null;
  /** Sign-in v2: whether the driver can sign in with a password (else the app offers to set one). */
  account: { hasPassword: boolean; email: string | null };
}

/** A request from the company in the last hour, shown on D14 when the app opens. */
async function recentLocationRequest(driverId: string): Promise<{ at: string; from: string | null } | null> {
  const [r] = await getDb()
    .select({ at: schema.driverAppStatus.locationAskedAt, from: schema.users.name })
    .from(schema.driverAppStatus)
    .leftJoin(schema.users, eq(schema.users.id, schema.driverAppStatus.locationAskedBy))
    .where(eq(schema.driverAppStatus.driverId, driverId));
  if (!r?.at || Date.now() - r.at.getTime() > 60 * 60_000) return null;
  return { at: r.at.toISOString(), from: r.from ?? null };
}

/**
 * The truck on Today (D3B). The owner assigns it on the company's driver row (drivers.vehicle_id,
 * PATCH /api/drivers/:id); the sign-in's company comes first, then other companies the driver
 * accepted. Each vehicle is read inside its own company.
 */
async function assignedVehicle(driverId: string, phone: string | null): Promise<DriverMeDto["vehicle"]> {
  const db = getDb();
  const rows = await db
    .select({ id: schema.drivers.id, organizationId: schema.drivers.organizationId, appLink: schema.drivers.appLink, appLinkAt: schema.drivers.appLinkAt, vehicleId: schema.drivers.vehicleId, assignedAt: schema.drivers.assignedAt })
    .from(schema.drivers)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
    .where(and(phone ? eq(schema.drivers.phone, phone) : eq(schema.drivers.id, driverId), eq(schema.drivers.status, "active"), eq(schema.organizations.status, "active"), isNotNull(schema.drivers.vehicleId)));
  const pick = pickAssignedVehicle(driverId, rows);
  if (!pick?.vehicleId) return null;
  const [v] = await db
    .select({ id: schema.vehicles.id, name: schema.vehicles.name, type: schema.vehicles.type, plate: schema.vehicles.licensePlate, region: schema.vehicles.plateRegion, unit: schema.vehicles.unitNumber, make: schema.vehicles.make, model: schema.vehicles.model, year: schema.vehicles.modelYear, orgId: schema.organizations.id, orgName: schema.organizations.name })
    .from(schema.vehicles)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.vehicles.organizationId))
    .where(and(eq(schema.vehicles.id, pick.vehicleId), eq(schema.vehicles.organizationId, pick.organizationId)));
  if (!v || v.name === null || v.type === null) return null;
  return {
    id: v.id,
    name: v.name,
    type: v.type,
    licensePlate: v.plate,
    plateRegion: v.region,
    unitNumber: v.unit,
    description: [v.year, v.make, v.model].filter(Boolean).join(" ") || null,
    company: { id: v.orgId, name: v.orgName }
  };
}

export async function driverMe(signIn: DriverAuth): Promise<DriverMeDto> {
  const auth = await settleDriverSession(signIn);
  const db = getDb();
  const [r] = await db
    .select({ id: schema.drivers.id, name: schema.drivers.name, phone: schema.drivers.phone, email: schema.drivers.email, lic: schema.drivers.licenseNumber, licExp: schema.drivers.licenseExpiresOn, photoKey: schema.drivers.photoKey, photoAt: schema.drivers.photoUpdatedAt, link: schema.drivers.appLink, orgId: schema.organizations.id, orgName: schema.organizations.name, orgPhone: schema.organizations.contactPhone })
    .from(schema.drivers)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
    .where(and(eq(schema.drivers.id, auth.driverId), eq(schema.drivers.organizationId, auth.organizationId)));
  if (!r) throw new UnauthorizedError("Your sign-in has ended. Sign in again.");
  const vehicle = await assignedVehicle(auth.driverId, r.phone);
  let pendingRequests = 0;
  let companiesSharing = r.link === "active" ? 1 : 0;
  if (r.phone) {
    const [c] = await db
      .select({ pending: sql<number>`count(*) filter (where ${schema.drivers.appLink} = 'pending')::int`, sharing: sql<number>`count(*) filter (where ${schema.drivers.appLink} = 'active')::int` })
      .from(schema.drivers)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
      .where(and(eq(schema.drivers.phone, r.phone), eq(schema.drivers.status, "active"), eq(schema.organizations.status, "active")));
    pendingRequests = Number(c?.pending ?? 0);
    companiesSharing = Number(c?.sharing ?? 0);
  }
  // An independent driver (no company yet) belongs to a hidden home: show RIO GPS, not that name.
  const self = r.link === "self";
  return {
    driver: { id: r.id, name: r.name, phone: r.phone, email: r.email, licenseNumber: r.lic, licenseExpiresOn: r.licExp ? String(r.licExp).slice(0, 10) : null, photoVersion: r.photoKey && r.photoAt ? r.photoAt.getTime() : null },
    link: r.link as DriverMeDto["link"],
    pendingRequests,
    companiesSharing,
    company: self ? { id: r.orgId, name: SELF_COMPANY_NAME, phone: null } : { id: r.orgId, name: r.orgName, phone: r.orgPhone },
    vehicle,
    sharing: { always: true, note: self && companiesSharing === 0 ? "No company sees your location. A company you accept a load from sees that load only." : companiesSharing > 1 ? `${companiesSharing} companies see your location while you're signed in.` : companiesSharing === 1 ? `${r.link === "active" ? r.orgName : "One company"} sees your location while you're signed in.` : "No company sees your location yet." },
    locationRequest: await recentLocationRequest(auth.driverId),
    account: await driverHasPassword(r.phone)
  };
}

// ---------- what the carrier sees ----------

export type DriverAppState = "sharing" | "stale" | "location_off" | "signed_out" | "no_app";

export interface DriverAppStatusDto {
  driverId: string;
  state: DriverAppState;
  batteryPct: number | null;
  charging: boolean | null;
  permission: string | null;
  platform: string | null;
  appVersion: string | null;
  lastReportAt: string | null;
  lastFixAt: string | null;
  phoneDeviceId: string | null;
  inviteSentAt: string | null;
  /** The company last asked this driver to turn location on. */
  locationAskedAt: string | null;
  /** The driver's phone can get notifications (needed to ask). */
  canNotify: boolean;
}

/** A phone that hasn't reported for this long is "stale" (asleep, no signal, app killed). Default; Platform settings can change it. */
const STALE_MS = PHONE_STALE_MS;

/** The app state from the phone's last report: one rule in core (phoneAppState), shared with load cards. */
export function appState(row: { signedIn: boolean | null; permission: string | null; locationEnabled: boolean | null; lastReportAt: Date | null } | null, now = Date.now(), staleMs = STALE_MS): DriverAppState {
  return phoneAppState(row, now, staleMs);
}

export async function listDriverAppStatus(organizationId: string, driverIds?: string[]): Promise<DriverAppStatusDto[]> {
  const db = getDb();
  const where = driverIds?.length ? and(eq(schema.drivers.organizationId, organizationId), inArray(schema.drivers.id, driverIds)) : eq(schema.drivers.organizationId, organizationId);
  const rows = await db
    .select({
      driverId: schema.drivers.id,
      phoneDeviceId: schema.drivers.phoneDeviceId,
      signedIn: schema.driverAppStatus.signedIn,
      permission: schema.driverAppStatus.permission,
      locationEnabled: schema.driverAppStatus.locationEnabled,
      batteryPct: schema.driverAppStatus.batteryPct,
      charging: schema.driverAppStatus.charging,
      platform: schema.driverAppStatus.platform,
      appVersion: schema.driverAppStatus.appVersion,
      lastReportAt: schema.driverAppStatus.lastReportAt,
      lastFixAt: schema.driverAppStatus.lastFixAt,
      inviteSentAt: sql<Date | null>`(select max(i.created_at) from driver_invites i where i.driver_id = ${schema.drivers.id})`,
      locationAskedAt: schema.driverAppStatus.locationAskedAt,
      canNotify: sql<boolean>`exists (select 1 from driver_app_sessions x where x.driver_id = ${schema.drivers.id} and x.revoked_at is null and x.push_token is not null)`
    })
    .from(schema.drivers)
    .leftJoin(schema.driverAppStatus, eq(schema.driverAppStatus.driverId, schema.drivers.id))
    .where(where);
  const now = Date.now();
  const staleMs = (await getPlatformSettings()).driverStaleMinutes * 60_000;
  const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
  return rows.map((r) => ({
    driverId: r.driverId,
    state: appState(r.signedIn === null ? null : { signedIn: r.signedIn, permission: r.permission, locationEnabled: r.locationEnabled, lastReportAt: r.lastReportAt }, now, staleMs),
    batteryPct: r.batteryPct,
    charging: r.charging,
    permission: r.permission,
    platform: r.platform,
    appVersion: r.appVersion,
    lastReportAt: iso(r.lastReportAt),
    lastFixAt: iso(r.lastFixAt),
    phoneDeviceId: r.phoneDeviceId,
    inviteSentAt: iso(r.inviteSentAt),
    locationAskedAt: iso(r.locationAskedAt),
    canNotify: Boolean(r.canNotify)
  }));
}

export interface MapDriverDto {
  id: string;
  name: string;
  phone: string | null;
  vehicle: { id: string; name: string } | null;
  /** The device whose position stands for the driver: the truck's tracker first, else the phone. */
  deviceId: string | null;
  source: "tracker" | "phone" | null;
  app: DriverAppStatusDto;
  /** The driver's open load, when the caller added it (the map route does). */
  load?: import("./loads").LoadSummaryDto | null;
  /** Last known position of that device (for "nearest driver" and distances). */
  position: { latitude: number; longitude: number; at: string } | null;
}

/** Every active driver for the live map's Drivers view (A03): where each one is and their app. */
export async function driversForMap(organizationId: string): Promise<MapDriverDto[]> {
  const rows = await getDb().execute<{ id: string; name: string; phone: string | null; vehicle_id: string | null; vehicle_name: string | null; tracker_id: string | null; tracker_kind: string | null; phone_device_id: string | null }>(sql`
    select d.id, d.name, d.phone, v.id as vehicle_id, v.name as vehicle_name, a.device_id as tracker_id, g.kind as tracker_kind, d.phone_device_id
    from drivers d
    left join vehicles v on v.id = d.vehicle_id and v.organization_id = d.organization_id
    left join device_assignments a on a.vehicle_id = v.id and a.unassigned_at is null and a.organization_id = d.organization_id
    left join gps_devices g on g.id = a.device_id
    where d.organization_id = ${organizationId} and d.status = 'active'
    order by lower(d.name)`);
  const status = new Map((await listDriverAppStatus(organizationId)).map((s) => [s.driverId, s]));
  const out = rows.map((r) => {
    const app = status.get(r.id)!;
    const tracker = r.tracker_id && r.tracker_kind === "tracker" ? r.tracker_id : null;
    const phoneDev = r.phone_device_id && app.state !== "no_app" ? r.phone_device_id : null;
    // A phone that stands in for a truck without a tracker is that truck's device.
    const deviceId = tracker ?? (r.tracker_id && r.tracker_kind === "phone" ? r.tracker_id : phoneDev);
    return {
      id: r.id,
      name: r.name,
      phone: r.phone,
      vehicle: r.vehicle_id ? { id: r.vehicle_id, name: r.vehicle_name ?? "" } : null,
      deviceId,
      source: tracker ? "tracker" : deviceId ? "phone" : null,
      app,
      position: null as MapDriverDto["position"]
    } satisfies MapDriverDto;
  });
  const ids = [...new Set(out.map((d) => d.deviceId).filter((x): x is string => Boolean(x)))];
  if (ids.length) {
    const locs = await getDb().execute<{ device_id: string; latitude: number; longitude: number; recorded_at: Date | string }>(sql`
      select cl.device_id, cl.latitude, cl.longitude, cl.recorded_at
      from current_locations cl join gps_devices g on g.id = cl.device_id and g.organization_id = ${organizationId}
      where cl.device_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
    const byId = new Map(locs.map((l) => [l.device_id, l]));
    for (const d of out) {
      const l = d.deviceId ? byId.get(d.deviceId) : undefined;
      if (l) d.position = { latitude: Number(l.latitude), longitude: Number(l.longitude), at: new Date(l.recorded_at).toISOString() };
    }
  }
  return out;
}

/** What an invite link is for, without using it up (the /driver-app page shows "Join <company>"). */
export async function peekDriverInvite(token: string): Promise<{ state: "ok" | "used" | "expired" | "unknown"; driverName?: string; companyName?: string }> {
  const [r] = await getDb()
    .select({ usedAt: schema.driverInvites.usedAt, expiresAt: schema.driverInvites.expiresAt, driverName: schema.drivers.name, companyName: schema.organizations.name })
    .from(schema.driverInvites)
    .innerJoin(schema.drivers, eq(schema.drivers.id, schema.driverInvites.driverId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.driverInvites.organizationId))
    .where(eq(schema.driverInvites.tokenHash, sha(token)));
  if (!r) return { state: "unknown" };
  const who = { driverName: r.driverName, companyName: r.companyName };
  if (r.usedAt) return { state: "used", ...who };
  if (r.expiresAt < new Date()) return { state: "expired", ...who };
  return { state: "ok", ...who };
}

// ---------- the driver's loads (driver app Today / Loads) ----------

export interface DriverLoadDto {
  canAddFuelReceipt: boolean;
  id: string;
  reference: string;
  status: string;
  notes: string | null;
  intermediateStops: import("@rio-gps/core/loads").IntermediateStop[];
  stopIndex: number;
  pickup: { name: string | null; address: string; lat: number; lon: number; appointmentAt: string | null; timeZone: string | null; /** No appointment (FCFS): appointmentAt is when the place opens, windowEndAt when it closes. */ fcfs?: boolean; windowEndAt?: string | null };
  delivery: { name: string | null; address: string; lat: number; lon: number; appointmentAt: string | null; timeZone: string | null; /** No appointment (FCFS): appointmentAt is when the place opens, windowEndAt when it closes. */ fcfs?: boolean; windowEndAt?: string | null };
  deliveredAt: string | null;
  /** The company the load came from ("From" on the card); broker: a loads-only company (the card says "(broker)"). */
  from: { id: string; name: string; phone: string | null; broker: boolean };
  /** own: from a company the driver works for; outside: accepted from someone else (sees this load only). */
  kind: "own" | "outside";
  /** Sent to the driver's phone (the phone tracks it) rather than followed by a truck's tracker. */
  byPhone: boolean;
  /** The truck that carries it (Today prefers the load on the driver's own truck); null for phone-only loads. */
  vehicleId: string | null;
  /** That truck, named by the load's own company (not the sign-in company's truck). */
  vehicle: { id: string; name: string } | null;
  /** The driver stopped sharing for this load. */
  paused: boolean;
  /** The number the driver gives at the shipper. */
  pickupNumber: string | null;
  deliveryNumber: string | null;
  /** Pickup → delivery: the road route, or an estimate. */
  distance: LoadDistance;
  /** The sending company's units: miles (imperial) or km (metric). */
  units: "imperial" | "metric";
  /** Road distance pickup → delivery when a routing service gave one (two-stop loads), for the progress bar. */
  routeDistanceM: number | null;
  /** Where the load was last seen (its truck's tracker or the driver's phone) and how fast. */
  lastPosition: { latitude: number; longitude: number; speedKph: number | null; at: string } | null;
  /** Arrival estimate at the stop it's heading to, from a fresh position; null otherwise. */
  eta: { target: "pickup" | "delivery"; at: string; distanceM: number; lateByMinutes: number | null; late: boolean } | null;
  /** The next stop's appointment: on time, late or missed (core appointmentStatus). */
  appointment?: AppointmentStatus | null;
  /** Late for the next stop (late ETA or missed appointment), also when the position is stale (W-5). */
  late: boolean;
  /** Waiting its turn: the driver is on another load (core phoneLoadTurn); no position or ETA. */
  startsLater?: boolean;
  /** Tracking, but no position for a while. */
  stale: boolean;
  /** Required paperwork sent / asked for (GET /driver-app/loads only; other callers leave it out). */
  docs?: { done: number; total: number };
  /** Team load: the other driver on this load; null when driving alone. */
  teamWith?: { name: string | null; phone: string | null } | null;
}

/**
 * Loads for this driver: from every company they work for (on their truck there, or sent to their
 * number; those start without an answer), plus loads from others that the driver accepted. Open
 * loads plus those delivered in the last 24 hours, soonest pickup first. Requests waiting for an
 * answer are listed by driverLoadRequests.
 */
export async function driverLoads(auth: DriverAuth, opts: { doneDays?: number; /** Only delivered loads, any time, newest first, a page at a time (the app's Done tab, 2026-12-20). */ donePage?: { limit: number; offset: number } } = {}): Promise<DriverLoadDto[]> {
  const doneDays = Math.min(31, Math.max(1, Math.trunc(opts.doneDays ?? 1)));
  const db = getDb();
  const [d] = await db.select({ id: schema.drivers.id, phone: schema.drivers.phone }).from(schema.drivers).where(eq(schema.drivers.id, auth.driverId));
  if (!d) throw new UnauthorizedError("Your sign-in has ended. Sign in again.");
  const phone = d.phone ? normalizePhone(d.phone) : null;
  const own = await ownOrgIds(phone, d.id);
  if (phone) await startOwnLoads(phone, own);
  const linked = await sharingTargets(auth.driverId);
  const trucks = linked.filter((t) => t.vehicleId).map((t) => sql`(l.organization_id = ${t.organizationId} and l.vehicle_id = ${t.vehicleId})`);
  const carriers = await carrierIds(own);
  const ownIn = own.length ? sql`l.organization_id in (${sql.join(own.map((o) => sql`${o}`), sql`, `)})` : sql`false`;
  const rows = await db.execute<{ id: string; reference: string; status: string; notes: string | null; intermediate_stops: import("@rio-gps/core/loads").IntermediateStop[]; stop_index: number; pickup_name: string | null; pickup_address: string; pickup_lat: number; pickup_lon: number; pickup_appointment_at: Date | null; pickup_fcfs: boolean | null; pickup_window_end_at: Date | null; delivery_fcfs: boolean | null; delivery_window_end_at: Date | null; driver_name: string | null; driver_phone: string | null; co_driver_name: string | null; co_driver_phone: string | null; pickup_time_zone: string | null; delivery_name: string | null; delivery_address: string; delivery_lat: number; delivery_lon: number; delivery_appointment_at: Date | null; delivery_time_zone: string | null; delivered_at: Date | null; org_id: string; org_name: string; org_phone: string | null; tracking_mode: string; sharing_stopped_at: Date | null; is_own: boolean; pickup_number: string | null; delivery_number: string | null; route_distance_m: number | null; unit_system: "imperial" | "metric"; last_lat: number | null; last_lon: number | null; last_speed_kph: number | null; last_position_at: Date | null; accepted_at: Date | null; created_at: Date; vehicle_id: string | null; vehicle_name: string | null }>(sql`
    select l.id, l.reference, l.status, l.notes, l.pickup_name, l.pickup_address, l.pickup_lat, l.pickup_lon, l.pickup_appointment_at, l.pickup_time_zone, l.delivery_time_zone,
           l.delivery_name, l.delivery_address, l.delivery_lat, l.delivery_lon, l.delivery_appointment_at, l.ended_at as delivered_at,
           o.id as org_id, o.name as org_name, o.contact_phone as org_phone, l.tracking_mode, l.sharing_stopped_at, ${ownIn} as is_own,
           l.pickup_fcfs, l.pickup_window_end_at, l.delivery_fcfs, l.delivery_window_end_at, l.driver_name, l.driver_phone, l.co_driver_name, l.co_driver_phone,
           l.intermediate_stops, l.stop_index, l.pickup_number, l.delivery_number, l.route_distance_m, o.unit_system,
           l.last_lat, l.last_lon, l.last_speed_kph, l.last_position_at, l.accepted_at, l.created_at, l.vehicle_id, v.name as vehicle_name
    from loads l join organizations o on o.id = l.organization_id and o.status = 'active'
    left join vehicles v on v.id = l.vehicle_id and v.organization_id = l.organization_id
    where (
        ${trucks.length ? sql.join(trucks, sql` or `) : sql`false`}
        or (${phone ? sql`(l.driver_phone = ${phone} or l.co_driver_phone = ${phone})` : sql`false`} and (${ownIn} or (l.tracking_mode = 'phone' and l.accepted_at is not null)))
      )
      and l.status not in ('cancelled', 'declined')
      and ${opts.donePage ? sql`l.status = 'delivered'` : sql`(l.status <> 'delivered' or l.ended_at > now() - make_interval(days => ${doneDays}))`}
    order by ${opts.donePage ? sql`coalesce(l.ended_at, l.updated_at) desc, l.id desc` : sql`(l.status = 'delivered'), coalesce(l.pickup_appointment_at, l.created_at)`}
    limit ${opts.donePage ? Math.min(100, Math.max(1, Math.trunc(opts.donePage.limit))) : 50}
    offset ${opts.donePage ? Math.max(0, Math.trunc(opts.donePage.offset)) : 0}`);
  const iso = (v: Date | string | null) => (v ? new Date(v).toISOString() : null);
  const now = new Date();
  const [brokers, later] = await Promise.all([brokerIds(rows.map((r) => r.org_id)), phone ? laterPhoneLoads(rows.map((r) => ({ trackingMode: r.tracking_mode, status: r.status, driverPhone: phone }))) : Promise.resolve(new Set<string>())]);
  return rows.map((r) => {
    const status = r.status as LoadStatus;
    // Waiting its turn (core phoneLoadTurn): no position or ETA from the phone's other load (W-7), like the company's list.
    const waits = later.has(r.id) && r.tracking_mode === "phone";
    const at = r.last_position_at ? new Date(r.last_position_at) : null;
    const last = at && r.last_lat !== null && r.last_lon !== null ? { latitude: Number(r.last_lat), longitude: Number(r.last_lon), speedKph: r.last_speed_kph === null ? null : Number(r.last_speed_kph), at: at.toISOString() } : null;
    // Late is judged against the stop's deadline: the appointment, or the end of the open hours of a "no appointment (FCFS)" stop.
    const stop = (k: "pickup" | "delivery") => ({ latitude: Number(r[`${k}_lat`]), longitude: Number(r[`${k}_lon`]), radiusM: 0, appointmentAt: stopDeadline({ appointmentAt: r[`${k}_appointment_at`] ? new Date(r[`${k}_appointment_at`]!) : null, fcfs: r[`${k}_fcfs`], windowEndAt: r[`${k}_window_end_at`] ? new Date(r[`${k}_window_end_at`]!) : null }) });
    const middle = deadlineStops(r.intermediate_stops);
    // Same estimate as the company's load list (toLoadSummary): only from a fresh position, never while paused.
    const raw = last && at && !waits && !r.sharing_stopped_at && etaPositionFresh(at, now) ? estimateLoadEta(status, last, at, stop("pickup"), stop("delivery"), middle[r.stop_index - 1]) : null;
    const appointment = appointmentStatus({ status, stopIndex: r.stop_index, pickup: stop("pickup"), delivery: stop("delivery"), intermediateStops: middle, eta: raw ? { at: raw.eta } : null }, now);
    const eta = etaWithAppointment(raw ? { target: raw.target, at: raw.eta.toISOString(), distanceM: raw.distanceM, lateByMinutes: raw.lateByMinutes, late: raw.late } : null, appointment);
    const since = at ?? (r.accepted_at ? new Date(r.accepted_at) : new Date(r.created_at));
    return {
    id: r.id,
    reference: r.reference,
    status: r.status,
    notes: r.notes,
    // The driver's own carrier, at any point of the load: a truck load whose tracker has not reported yet
    // (still "invited") or a load waiting its turn gets fuel receipts too; drivers fuel before the pickup.
    canAddFuelReceipt: r.is_own && carriers.has(r.org_id),
    intermediateStops: r.intermediate_stops,
    stopIndex: r.stop_index,
    pickup: { name: r.pickup_name, address: r.pickup_address, lat: Number(r.pickup_lat), lon: Number(r.pickup_lon), appointmentAt: iso(r.pickup_appointment_at), timeZone: r.pickup_time_zone, fcfs: Boolean(r.pickup_fcfs), windowEndAt: iso(r.pickup_window_end_at) },
    delivery: { name: r.delivery_name, address: r.delivery_address, lat: Number(r.delivery_lat), lon: Number(r.delivery_lon), appointmentAt: iso(r.delivery_appointment_at), timeZone: r.delivery_time_zone, fcfs: Boolean(r.delivery_fcfs), windowEndAt: iso(r.delivery_window_end_at) },
    deliveredAt: iso(r.delivered_at),
    // Team load: the other driver on it (both are equal), so each sees who they drive with.
    teamWith: phone && r.co_driver_phone ? (r.co_driver_phone === phone ? { name: r.driver_name, phone: r.driver_phone } : { name: r.co_driver_name, phone: r.co_driver_phone }) : null,
    from: { id: r.org_id, name: r.org_name, phone: r.org_phone, broker: brokers.has(r.org_id) },
    kind: r.is_own ? "own" : "outside",
    byPhone: r.tracking_mode === "phone",
    vehicleId: r.vehicle_id ?? null,
    vehicle: r.vehicle_id ? { id: r.vehicle_id, name: r.vehicle_name ?? "Truck" } : null,
    paused: Boolean(r.sharing_stopped_at),
    pickupNumber: r.pickup_number,
    deliveryNumber: r.delivery_number ?? null,
    distance: loadDistance(r.route_distance_m === null ? null : Number(r.route_distance_m), { latitude: Number(r.pickup_lat), longitude: Number(r.pickup_lon) }, { latitude: Number(r.delivery_lat), longitude: Number(r.delivery_lon) }, r.intermediate_stops),
    units: r.unit_system === "metric" ? "metric" : "imperial",
    routeDistanceM: r.route_distance_m === null ? null : Number(r.route_distance_m),
    lastPosition: r.sharing_stopped_at || waits ? null : last,
    eta,
    appointment,
    late: Boolean(eta?.late) || isAppointmentLate(appointment),
    ...(waits ? { startsLater: true } : {}),
    stale: isLoadTracking(status) && !waits && !r.sharing_stopped_at && isLoadPositionStale(since, now)
  } satisfies DriverLoadDto;
  });
}
