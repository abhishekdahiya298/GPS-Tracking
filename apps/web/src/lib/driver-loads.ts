import { stopZone } from "@rio-gps/core/stop-time";
import { isLoadEnded, isLoadTracking, LOAD_MANUAL_STAGES, loadDistance, type LoadDistance, type LoadManualStage } from "@rio-gps/core/loads";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { DRIVERS_ORG_SLUG } from "./customer-scope";
import type { DriverAuth } from "./driver-app";
import { driverLoads, issueDriverInvite } from "./driver-app";
import { getServerEnv } from "./env";
import { ConflictError, NotFoundError, UnauthenticatedError as UnauthorizedError, ValidationError } from "./errors";
import { applyManualStage } from "./load-stage";
import { raiseLoadAlerts } from "./load-tracking";
import { logger } from "./logger";
import { phoneLoadTurns } from "./phone-load-turns";
import { recordBillableLoad } from "./plans";
import { sendPushMessages } from "./push";

/**
 * Loads sent to a driver's phone (driver-first, no browser link).
 *
 * - A load from a company the driver works for (accepted) needs no answer: it is the driver's own
 *   company, so it starts tracking when the app picks it up.
 * - A load from anyone else (a broker) is a load request: the driver accepts or declines in the
 *   app. After accepting, that company sees this load only, from the app, until it ends.
 * - A driver with no company yet gets a hidden home row (organization "rio-gps-drivers", link
 *   "self") so they can sign in to the app; that row never shares location with anyone.
 */

export { DRIVERS_ORG_SLUG };
export { phoneLoadTurns };
const origin = () => new URL(getServerEnv().AUTH_URL).origin;

let driversOrgCache: string | null = null;
/** The hidden organization that holds independent drivers (created on first use). */
export async function driversOrgId(): Promise<string> {
  if (driversOrgCache) return driversOrgCache;
  const db = getDb();
  await db.insert(schema.organizations).values({ name: "RIO GPS drivers", slug: DRIVERS_ORG_SLUG, status: "active", platformNotes: "Hidden: home of independent drivers in the driver app. Not a customer." }).onConflictDoNothing();
  const [o] = await db.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.slug, DRIVERS_ORG_SLUG));
  driversOrgCache = o!.id;
  return o!.id;
}
export function _resetDriversOrgCacheForTests() {
  driversOrgCache = null;
}

/** A driver's own account with no company yet (hidden home row). Returns the driver row id. */
export async function createSelfDriver(phone: string, name: string): Promise<string> {
  const db = getDb();
  const [have] = await db.select({ id: schema.drivers.id }).from(schema.drivers).where(and(eq(schema.drivers.phone, phone), eq(schema.drivers.appLink, "self"), eq(schema.drivers.status, "active")));
  if (have) {
    await db.update(schema.drivers).set({ name, updatedAt: new Date() }).where(eq(schema.drivers.id, have.id));
    return have.id;
  }
  const [row] = await db.insert(schema.drivers).values({ organizationId: await driversOrgId(), name, phone, appLink: "self", appLinkAt: new Date() }).returning({ id: schema.drivers.id });
  return row!.id;
}

/**
 * Before a load goes to a phone number: how the driver gets it.
 * - Has the app open somewhere: a notification (and the request waits in the app).
 * - Works for a company already: the generic app page (they sign in with their number).
 * - Nobody yet: a personal one-tap sign-in link (works before texts do).
 */
export async function appAccessForPhone(phone: string, name: string | null, actorUserId: string | null): Promise<{ link: string; hasApp: boolean }> {
  const db = getDb();
  const rows = await db
    .select({ id: schema.drivers.id, appLink: schema.drivers.appLink, organizationId: schema.drivers.organizationId })
    .from(schema.drivers)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
    .where(and(eq(schema.drivers.phone, phone), eq(schema.drivers.status, "active"), eq(schema.organizations.status, "active")));
  const [open] = rows.length
    ? await db
        .select({ id: schema.driverAppSessions.id })
        .from(schema.driverAppSessions)
        .where(and(inArray(schema.driverAppSessions.driverId, rows.map((r) => r.id)), isNull(schema.driverAppSessions.revokedAt)))
        .limit(1)
    : [];
  const hasApp = Boolean(open);
  if (hasApp || rows.some((r) => r.appLink === "active")) return { link: `${origin()}/driver-app`, hasApp };
  // Sign-in for this number: the company's own row if the driver is theirs, otherwise a hidden home row.
  let home = rows.find((r) => r.appLink === "self");
  if (!home) {
    const orgId = await driversOrgId();
    const [row] = await db.insert(schema.drivers).values({ organizationId: orgId, name: name?.trim() || "Driver", phone, appLink: "self", appLinkAt: new Date() }).returning({ id: schema.drivers.id, appLink: schema.drivers.appLink, organizationId: schema.drivers.organizationId });
    home = row!;
  }
  const inv = await issueDriverInvite(home.organizationId, home.id, actorUserId);
  return { link: inv.url, hasApp };
}

/** A notification to every phone signed in with this number. Best effort. */
export async function notifyDriverPhone(phone: string, title: string, body: string, data: Record<string, string | number>): Promise<number> {
  try {
    const rows = await getDb()
      .select({ token: schema.driverAppSessions.pushToken })
      .from(schema.driverAppSessions)
      .innerJoin(schema.drivers, eq(schema.drivers.id, schema.driverAppSessions.driverId))
      .where(and(eq(schema.drivers.phone, phone), isNull(schema.driverAppSessions.revokedAt), isNotNull(schema.driverAppSessions.pushToken)));
    const tokens = [...new Set(rows.map((r) => r.token!).filter(Boolean))];
    if (!tokens.length) return 0;
    return (await sendPushMessages(tokens.map((to) => ({ to, title, body, data, sound: "default" as const, channelId: "alerts" })))).sent;
  } catch (err) {
    logger.error("driver_loads.notify_failed", {}, err);
    return 0;
  }
}

// ---------- driver side ----------

async function me(auth: DriverAuth) {
  const [d] = await getDb().select({ id: schema.drivers.id, phone: schema.drivers.phone, appLink: schema.drivers.appLink, organizationId: schema.drivers.organizationId }).from(schema.drivers).where(eq(schema.drivers.id, auth.driverId));
  if (!d) throw new UnauthorizedError("Your sign-in has ended. Sign in again.");
  return d;
}

/** Companies the driver works for (accepted): their loads need no answer. */
export async function ownOrgIds(phone: string | null, driverId: string): Promise<string[]> {
  const rows = await getDb()
    .select({ organizationId: schema.drivers.organizationId })
    .from(schema.drivers)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
    .where(and(phone ? eq(schema.drivers.phone, phone) : eq(schema.drivers.id, driverId), eq(schema.drivers.status, "active"), eq(schema.organizations.status, "active"), eq(schema.drivers.appLink, "active")));
  return [...new Set(rows.map((r) => r.organizationId))];
}

export interface LoadRequestDto {
  id: string;
  reference: string;
  from: { id: string; name: string; phone: string | null };
  intermediateStops: import("@rio-gps/core/loads").IntermediateStop[];
  stopIndex: number;
  pickup: { timeZone: string; name: string | null; address: string; appointmentAt: string | null };
  delivery: { timeZone: string; name: string | null; address: string; appointmentAt: string | null };
  notes: string | null;
  askedAt: string;
  pickupNumber: string | null;
  deliveryNumber: string | null;
  distance: LoadDistance;
  units: "imperial" | "metric";
}

const iso = (v: Date | string | null) => (v ? new Date(v).toISOString() : null);

/** Loads sent to the driver's number by companies they don't work for, waiting for an answer. */
export async function driverLoadRequests(auth: DriverAuth): Promise<LoadRequestDto[]> {
  const d = await me(auth);
  if (!d.phone) return [];
  const own = await ownOrgIds(d.phone, d.id);
  const rows = await getDb().execute<{ id: string; reference: string; org_id: string; org_name: string; org_phone: string | null; intermediate_stops: import("@rio-gps/core/loads").IntermediateStop[]; stop_index: number; pickup_name: string | null; pickup_address: string; pickup_appointment_at: Date | null; pickup_time_zone: string | null; delivery_name: string | null; delivery_address: string; delivery_appointment_at: Date | null; delivery_time_zone: string | null; notes: string | null; asked: Date; pickup_number: string | null; delivery_number: string | null; route_distance_m: number | null; pickup_lat: number; pickup_lon: number; delivery_lat: number; delivery_lon: number; unit_system: string }>(sql`
    select l.id, l.reference, o.id as org_id, o.name as org_name, o.contact_phone as org_phone, l.pickup_name, l.pickup_address, l.pickup_appointment_at, l.pickup_time_zone, l.delivery_time_zone,
           l.delivery_name, l.delivery_address, l.delivery_appointment_at, l.notes, coalesce(l.invite_sent_at, l.created_at) as asked,
           l.intermediate_stops, l.stop_index, l.pickup_number, l.delivery_number, l.route_distance_m, l.pickup_lat, l.pickup_lon, l.delivery_lat, l.delivery_lon, o.unit_system
    from loads l join organizations o on o.id = l.organization_id and o.status = 'active'
    where l.tracking_mode = 'phone' and l.driver_phone = ${d.phone} and l.accepted_at is null and l.status not in ('delivered', 'cancelled', 'declined')
      ${own.length ? sql`and l.organization_id not in (${sql.join(own.map((o) => sql`${o}`), sql`, `)})` : sql``}
    order by coalesce(l.pickup_appointment_at, l.created_at)
    limit 20`);
  return rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    from: { id: r.org_id, name: r.org_name, phone: r.org_phone },
    intermediateStops: r.intermediate_stops,
    stopIndex: r.stop_index,
    pickup: { timeZone: r.pickup_time_zone ?? stopZone({ lat: Number(r.pickup_lat), lon: Number(r.pickup_lon) }), name: r.pickup_name, address: r.pickup_address, appointmentAt: iso(r.pickup_appointment_at) },
    delivery: { timeZone: r.delivery_time_zone ?? stopZone({ lat: Number(r.delivery_lat), lon: Number(r.delivery_lon) }), name: r.delivery_name, address: r.delivery_address, appointmentAt: iso(r.delivery_appointment_at) },
    notes: r.notes,
    askedAt: iso(r.asked)!,
    pickupNumber: r.pickup_number,
    deliveryNumber: r.delivery_number ?? null,
    distance: loadDistance(r.route_distance_m === null ? null : Number(r.route_distance_m), { latitude: Number(r.pickup_lat), longitude: Number(r.pickup_lon) }, { latitude: Number(r.delivery_lat), longitude: Number(r.delivery_lon) }, r.intermediate_stops),
    units: r.unit_system === "metric" ? "metric" : "imperial"
  }));
}

export const LoadAnswerSchema = z
  .object({
    action: z.enum(["accept", "decline", "stop", "resume", "delivered", "stage"]),
    /** Delivered (D6B): who signed for it, when the driver typed a name. */
    receivedBy: z.string().trim().max(80).nullish(),
    /** Stage: the status the driver sets by hand. */
    stage: z.enum(LOAD_MANUAL_STAGES).optional()
  })
  .refine((v) => v.action !== "stage" || v.stage !== undefined, { path: ["stage"], message: "Choose a status" });

/**
 * The driver sets the load's status by hand in the app ("Change status"): heading to pickup, at
 * pickup, in transit or at delivery, forward or back, when their location missed a stop. Any load
 * the app shows them (their phone's, their truck's, a team load: the same door as Finish delivery),
 * once they have accepted it and until it ends. Same rule and timeline events as the company's
 * "Set status" (applyManualStage), marked as set by the driver. Tracking carries on from there.
 */
export async function setDriverLoadStage(auth: DriverAuth, loadId: string, stage: LoadManualStage, now = new Date()): Promise<void> {
  const mine = (await driverLoads(auth)).find((l) => l.id === loadId);
  const [row] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, loadId));
  if (!mine || !row) {
    // A request waiting for this driver's answer is theirs to see, not to change yet; anything else is not theirs.
    const d = await me(auth);
    if (row && d.phone && row.trackingMode === "phone" && row.driverPhone === d.phone && !row.acceptedAt && !isLoadEnded(row.status)) throw new ValidationError("Accept this load first. Then you can change its status.");
    throw new NotFoundError("That load isn't yours");
  }
  if (isLoadEnded(row.status)) throw new ValidationError("This load has ended.");
  // A load sent to the phone is the driver's to change only after Accept (their own company's start by themselves on their turn).
  if (row.status === "invited" || (row.trackingMode === "phone" && !row.acceptedAt)) throw new ValidationError("Accept this load first. Then you can change its status.");
  const { from, to } = await applyManualStage(row, stage, { actorUserId: null, detail: { manual: true, by: "driver" } }, now);
  await writeAudit({ action: "load.driver_stage_set", actorUserId: null, organizationId: row.organizationId, targetType: "load", targetId: loadId, metadata: { via: "app", from, to, driverId: auth.driverId }, ipAddress: null, userAgent: null });
}

/**
 * The driver answers a load sent to their number: accept (tracking starts, this company sees this
 * load), decline, stop sharing (paused; the company is alerted) or resume.
 */
/**
 * The driver finishes a delivery in the app (D6B): any load the app shows them (their phone's or
 * their truck's), once it is on the way to or at the delivery. Same effect as Mark as delivered on
 * the website, recorded as done in the app, with who signed for it.
 */
export async function deliverLoad(auth: DriverAuth, loadId: string, receivedBy: string | null, now = new Date()): Promise<void> {
  const mine = (await driverLoads(auth)).find((l) => l.id === loadId);
  if (!mine) throw new NotFoundError("That load isn't yours");
  if (mine.status === "delivered") return;
  if (mine.intermediateStops.length && mine.stopIndex <= mine.intermediateStops.length) throw new ValidationError("Complete the other stops before finishing the load.");
  if (mine.status !== "in_transit" && mine.status !== "at_delivery") throw new ValidationError("You can mark it delivered once you have picked it up.");
  const db = getDb();
  const [updated] = await db
    .update(schema.loads)
    .set({ status: "delivered", endedAt: now, updatedAt: now })
    .where(and(eq(schema.loads.id, loadId), inArray(schema.loads.status, ["in_transit", "at_delivery"])))
    .returning({ organizationId: schema.loads.organizationId });
  if (!updated) return;
  const name = receivedBy?.trim() || null;
  await db.insert(schema.loadEvents).values({ organizationId: updated.organizationId, loadId, type: "delivered", at: now, detail: { via: "app", ...(name ? { receivedBy: name } : {}) } });
  void import("./paperwork").then((m) => m.maybeSendPacket(updated.organizationId, loadId, "delivered")).catch((err) => logger.error("driver_loads.packet_failed", { loadId }, err));
  await writeAudit({ action: "load.driver_delivered", actorUserId: null, organizationId: updated.organizationId, targetType: "load", targetId: loadId, metadata: { via: "app", receivedBy: name }, ipAddress: null, userAgent: null });
}

export async function answerLoad(auth: DriverAuth, loadId: string, action: Exclude<z.infer<typeof LoadAnswerSchema>["action"], "delivered" | "stage">, now = new Date()): Promise<void> {
  const d = await me(auth);
  const db = getDb();
  const [l] = await db.select().from(schema.loads).where(and(eq(schema.loads.id, loadId), eq(schema.loads.trackingMode, "phone")));
  if (!l || !d.phone || l.driverPhone !== d.phone) throw new NotFoundError("That load isn't yours");
  // Accept / Decline after another answer (or a cancel) is a conflict, like losing the race (E-08).
  if (isLoadEnded(l.status)) throw action === "accept" || action === "decline" ? new ConflictError("This load has ended.") : new ValidationError("This load has ended.");
  const event = (type: "accepted" | "declined" | "sharing_stopped" | "sharing_resumed") => db.insert(schema.loadEvents).values({ organizationId: l.organizationId, loadId: l.id, type, at: now, detail: { via: "app" } });
  if (action === "accept") {
    if (l.acceptedAt) return;
    if (!(await accept(l, now, "RIO GPS driver app"))) {
      // Lost a race (bugs-edge E-08): a second Accept is harmless; after a Decline or a cancel it's a 409.
      const [cur] = await db.select({ status: schema.loads.status, acceptedAt: schema.loads.acceptedAt, driverPhone: schema.loads.driverPhone }).from(schema.loads).where(eq(schema.loads.id, l.id));
      if (cur?.acceptedAt && cur.driverPhone === d.phone && !isLoadEnded(cur.status)) return;
      throw new ConflictError(cur && isLoadEnded(cur.status) ? "This load has ended." : "This load changed. Refresh and try again.");
    }
    await notifyCarriers(d.phone, d.id, l);
  } else if (action === "decline") {
    if (l.acceptedAt) throw new ConflictError("You already accepted this load. Use Stop sharing instead.");
    await declineLoad(l, d.phone, now);
  } else if (action === "stop") {
    if (!isLoadTracking(l.status) || l.sharingStoppedAt) return;
    await db.update(schema.loads).set({ sharingStoppedAt: now, updatedAt: now }).where(eq(schema.loads.id, l.id));
    await event("sharing_stopped");
    await raiseLoadAlerts(l, [{ type: "load_paused", at: now, latitude: l.lastLat, longitude: l.lastLon }]);
  } else {
    if (!l.sharingStoppedAt) return;
    await db.update(schema.loads).set({ sharingStoppedAt: null, updatedAt: now }).where(eq(schema.loads.id, l.id));
    await event("sharing_resumed");
  }
  await writeAudit({ action: `load.driver_${action}`, actorUserId: null, organizationId: l.organizationId, targetType: "load", targetId: l.id, metadata: { via: "app" }, ipAddress: null, userAgent: null });
}

/** Not ended: the statuses an answer can still change. */
const OPEN_STATUSES = ["invited", "tracking", "at_pickup", "in_transit", "at_delivery"] as const;

/**
 * Accepts atomically (bugs-edge E-08): one conditional UPDATE … RETURNING decides the winner, so an
 * Accept racing a Decline (or a cancel, or a re-dispatch to another phone) can't both win. Only the
 * winner writes the event and the billable load, in the same transaction. Returns false when it lost.
 */
async function accept(l: typeof schema.loads.$inferSelect, now: Date, agent: string): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const [upd] = await tx
      .update(schema.loads)
      .set({ status: sql`case when ${schema.loads.status} = 'invited' then 'tracking'::load_status else ${schema.loads.status} end`, acceptedAt: now, consentUserAgent: agent, sharingStoppedAt: null, updatedAt: now })
      .where(and(eq(schema.loads.id, l.id), isNull(schema.loads.acceptedAt), inArray(schema.loads.status, [...OPEN_STATUSES]), l.driverPhone ? eq(schema.loads.driverPhone, l.driverPhone) : isNull(schema.loads.driverPhone)))
      .returning({ id: schema.loads.id });
    if (!upd) return false;
    await tx.insert(schema.loadEvents).values({ organizationId: l.organizationId, loadId: l.id, type: "accepted", at: now, detail: { via: "app" } });
    await recordBillableLoad(tx, l, now);
    return true;
  });
}

/**
 * The driver says no, atomically (E-08: only while nobody accepted and the load is open, else 409).
 * A load already under way (picked up, then handed to this driver) goes back to the company without
 * a driver ("Needs a driver") so it can be given to someone else (bugs-edge E-09); a new request ends.
 */
async function declineLoad(l: typeof schema.loads.$inferSelect, phone: string, now: Date): Promise<void> {
  const db = getDb();
  const handBack = l.status === "at_pickup" || l.status === "in_transit" || l.status === "at_delivery" || l.stopIndex > 0;
  const declined = await db.transaction(async (tx) => {
    const [upd] = await tx
      .update(schema.loads)
      .set(handBack ? { driverPhone: null, driverName: null, acceptedAt: null, sharingStoppedAt: null, updatedAt: now, version: sql`${schema.loads.version} + 1` } : { status: "declined", endedAt: now, updatedAt: now })
      .where(and(eq(schema.loads.id, l.id), isNull(schema.loads.acceptedAt), inArray(schema.loads.status, [...OPEN_STATUSES]), eq(schema.loads.driverPhone, phone)))
      .returning({ id: schema.loads.id });
    if (!upd) return false;
    await tx.insert(schema.loadEvents).values({ organizationId: l.organizationId, loadId: l.id, type: "declined", at: now, detail: { via: "app", ...(handBack ? { handedBack: true, driverName: l.driverName } : {}) } });
    return true;
  });
  if (declined) return;
  const [cur] = await db.select({ status: schema.loads.status, acceptedAt: schema.loads.acceptedAt, driverPhone: schema.loads.driverPhone }).from(schema.loads).where(eq(schema.loads.id, l.id));
  if (cur && cur.status === "declined" && !cur.acceptedAt) return; // a second Decline
  if (cur && cur.driverPhone !== phone) return; // already handed back (a second Decline) or given to someone else
  if (cur?.acceptedAt) throw new ConflictError("You already accepted this load. Use Stop sharing instead.");
  throw new ConflictError("This load has ended.");
}

/** The driver's own companies are told (not asked) when the driver takes a load from someone else. */
async function notifyCarriers(phone: string, driverId: string, l: typeof schema.loads.$inferSelect) {
  const own = await ownOrgIds(phone, driverId);
  const [broker] = await getDb().select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, l.organizationId));
  for (const orgId of own.filter((o) => o !== l.organizationId)) {
    const [row] = await getDb().select({ id: schema.drivers.id, name: schema.drivers.name }).from(schema.drivers).where(and(eq(schema.drivers.organizationId, orgId), eq(schema.drivers.phone, phone)));
    await writeAudit({ action: "driver.accepted_outside_load", actorUserId: null, organizationId: orgId, targetType: "driver", targetId: row?.id ?? driverId, metadata: { from: broker?.name ?? null, reference: l.reference }, ipAddress: null, userAgent: null });
  }
}

/**
 * Loads from the driver's own companies start without an answer (sent to the phone by the company
 * itself), but only the one that is the driver's turn (core phoneLoadTurn): opening the app must not
 * start tomorrow's load, or next March's, while the driver is on another one (bugs-matrix W-7).
 */
export async function startOwnLoads(phone: string, own: string[], now = new Date()): Promise<void> {
  if (!own.length) return;
  const db = getDb();
  const rows = await db.select().from(schema.loads).where(and(inArray(schema.loads.organizationId, own), eq(schema.loads.trackingMode, "phone"), eq(schema.loads.driverPhone, phone), isNull(schema.loads.acceptedAt), inArray(schema.loads.status, ["invited", "tracking", "at_pickup", "in_transit", "at_delivery"])));
  if (!rows.length) return;
  const turn = await phoneLoadTurns([phone]);
  for (const l of rows) if (turn.now.has(l.id)) await accept(l, now, "RIO GPS driver app (own company)");
}

/** Phone loads this phone feeds now: accepted, tracking, not paused, and its turn (a later load gets no positions). */
export async function feedingLoadIds(phone: string): Promise<string[]> {
  const rows = await getDb()
    .select({ id: schema.loads.id })
    .from(schema.loads)
    .innerJoin(schema.organizations, and(eq(schema.organizations.id, schema.loads.organizationId), eq(schema.organizations.status, "active")))
    // A team load is fed by either driver's phone (both drivers are equal).
    .where(and(eq(schema.loads.trackingMode, "phone"), or(eq(schema.loads.driverPhone, phone), eq(schema.loads.coDriverPhone, phone)), isNotNull(schema.loads.acceptedAt), isNull(schema.loads.sharingStoppedAt), inArray(schema.loads.status, ["tracking", "at_pickup", "in_transit", "at_delivery"])));
  if (!rows.length) return [];
  const turn = await phoneLoadTurns([phone]);
  return rows.filter((r) => !turn.later.has(r.id)).map((r) => r.id);
}

export interface DriverLookup {
  /**
   * The driver has a RIO GPS account (signed in to the app at least once, or signed up in it): the
   * load waits in their app, no text needed.
   */
  onRio: boolean;
  /** Signed in on a phone right now: they also get a notification at once. */
  appNow: boolean;
  /** This company already worked with the driver (their driver, or a load before). */
  known: boolean;
  /** Full name when known; otherwise first name and last initial (privacy); null when not on RIO. */
  name: string | null;
  loadsWithYou: number;
}

/**
 * Broker/carrier driver lookup (A43): is this mobile number on RIO GPS? Shows only what's needed
 * to pick the right person: the full name for drivers the company worked with, otherwise
 * "Marcus J.". Nothing about other companies or loads. Callers rate-limit it.
 */
export async function lookupDriverPhone(organizationId: string, phone: string): Promise<DriverLookup> {
  const db = getDb();
  const rows = await db
    .select({ id: schema.drivers.id, name: schema.drivers.name, organizationId: schema.drivers.organizationId })
    .from(schema.drivers)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
    .where(and(eq(schema.drivers.phone, phone), eq(schema.drivers.status, "active"), eq(schema.organizations.status, "active")));
  // Signed in now, or ever: a driver who signed out (or whose app was reinstalled) still has an
  // account, and the load waits for them in the app.
  const [app] = rows.length
    ? await db
        .select({ now: sql<boolean>`bool_or(${schema.driverAppSessions.revokedAt} is null)`, ever: sql<number>`count(*)::int` })
        .from(schema.driverAppSessions)
        .where(inArray(schema.driverAppSessions.driverId, rows.map((r) => r.id)))
    : [];
  const appNow = Boolean(app?.now);
  // Not appLink "self" alone: a load to a new number makes a hidden "self" row before anyone signs in.
  const onRio = appNow || Number(app?.ever ?? 0) > 0;
  const mine = rows.find((r) => r.organizationId === organizationId);
  const [past] = await db
    .select({ n: sql<number>`count(*)::int`, name: sql<string | null>`max(${schema.loads.driverName})` })
    .from(schema.loads)
    .where(and(eq(schema.loads.organizationId, organizationId), eq(schema.loads.driverPhone, phone)));
  const loadsWithYou = Number(past?.n ?? 0);
  const known = Boolean(mine) || loadsWithYou > 0;
  const anyName = mine?.name ?? past?.name ?? rows.find((r) => r.name && r.name !== "Driver")?.name ?? null;
  const short = (n: string) => {
    const parts = n.trim().split(/\s+/);
    return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.` : parts[0]!;
  };
  return { onRio, appNow, known, name: anyName ? (known ? anyName : onRio ? short(anyName) : null) : null, loadsWithYou };
}
