import { nearestTown, type NearTown } from "./towns";
import { assertCanAdd } from "./entitlements";
import { createHash, randomBytes } from "node:crypto";
import { normalizePhone } from "./phone";
import { canonicalTimeZone, contextHasModule, isValidTimeZone, type TenantContext } from "@rio-gps/core";
import {
  LOAD_MANUAL_STAGES,
  type LoadManualStage,
  LOAD_RADIUS_DEFAULT_M,
  LOAD_RADIUS_MAX_M,
  LOAD_RADIUS_MIN_M,
  LOAD_STATUSES,
  deliveryPunctuality,
  estimateLoadEta,
  etaPositionFresh,
  isLoadEnded,
  canArchiveLoad,
  canDeleteLoad,
  endedLoadLockedFields,
  fcfsWindowProblem,
  isLoadTracking,
  loadDistance,
  loadSignal,
  reachedExtraStops,
  reachedStopChange,
  type LoadDistance,
  type LoadEventType,
  type LoadStatus
} from "@rio-gps/core/loads";
import { phoneAppState, type PhoneAppState } from "@rio-gps/core/driver-status";
import { appointmentStatus, etaWithAppointment, isAppointmentLate, type AppointmentStatus } from "@rio-gps/core/appointments";
import { getDb, schema } from "@rio-gps/db";
import { getPlatformSettings } from "./platform-settings";
import { logger } from "./logger";
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { getServerEnv } from "./env";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { recordBillableLoad } from "./plans";
import { paperworkCounts } from "./paperwork";
import { assertRateLimit } from "./rate-limit";
import { appAccessForPhone, notifyDriverPhone } from "./driver-loads";
import { laterPhoneLoads } from "./phone-load-turns";
import { inviteTextsEnabled, sendSms, type SmsResult } from "./sms";
import { rememberStops } from "./load-places";
import { applyManualStage } from "./load-stage";
import { noteGoogleStops, noteIntermediatePlaces } from "./google-place-refs";

/**
 * Broker loads (the signed-in side). A load is tracked through the driver's phone, and only
 * with the driver's consent, from accepting the invite until the load ends.
 *
 * Links: the driver link (/d#token) and the shipper link (/track#token) carry 256 random bits
 * in the URL fragment; only SHA-256 hashes are stored, so a link is shown once and getting a
 * new one replaces the old one.
 */
type Meta = { ipAddress: string | null; userAgent: string | null };

export const hashLoadToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const LoadTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const newToken = () => randomBytes(32).toString("base64url");

/** Invites (text messages) per load per hour: bounds SMS cost and annoyance. */
const INVITES_PER_LOAD_PER_HOUR = 5;
/** Trail points returned for the detail map (the newest ones). */
const TRAIL_LIMIT = 2_000;

export { normalizePhone } from "./phone";
import { deadlineStops, deliveryDeadline, pickupDeadline } from "./load-deadlines";

const PhoneSchema = z
  .string()
  .max(30)
  .transform((v, c) => {
    const p = normalizePhone(v);
    if (!p) {
      c.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a mobile number like (416) 555-0123 or +14165550123" });
      return z.NEVER;
    }
    return p;
  });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const StopSchema = z.object({
  name: optionalText(80),
  address: z.string().trim().min(3).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** Set when the stop was picked from Google search (Google package): its position must be refreshed or replaced within 30 days. */
  googlePlaceId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{10,300}$/)
    .nullish()
    .transform((v) => v ?? null),
  radiusM: z.number().int().min(LOAD_RADIUS_MIN_M).max(LOAD_RADIUS_MAX_M).default(LOAD_RADIUS_DEFAULT_M),
  appointmentAt: z
    .string()
    .datetime({ offset: true })
    .nullish()
    .transform((v) => (v ? new Date(v) : null)),
  /** No appointment (first come, first served): appointmentAt is when the place opens, windowEndAt when it closes. */
  fcfs: z.boolean().optional(),
  windowEndAt: z
    .string()
    .datetime({ offset: true })
    .nullish()
    .transform((v) => (v ? new Date(v) : null)),
  /** Time zone chosen for the stop; omitted = keep, null = from the address. */
  timeZone: z
    .string()
    .max(64)
    .nullish()
    .refine((v) => v == null || isValidTimeZone(v), "Choose a time zone from the list.")
    .transform((v) => (v == null ? v : canonicalTimeZone(v)))
});

const LoadFields = z.object({
  reference: z.string().trim().min(1).max(40),
  carrierName: optionalText(120),
  /** Who the load is for (shipper / customer). */
  customerName: optionalText(120),
  /** The number the driver gives at the shipper (pickup #, PO, BOL). */
  pickupNumber: optionalText(40),
  /** The number the driver gives at the final delivery. */
  deliveryNumber: optionalText(40),
  driverName: optionalText(80),
  driverPhone: PhoneSchema.nullish().transform((v) => v ?? null),
  /** Team load: the second driver (both drivers are equal). Omitted = keep, null = no second driver. */
  coDriverName: optionalText(80).optional(),
  coDriverPhone: PhoneSchema.nullish().optional(),
  notes: optionalText(1_000),
  intermediateStops: z.array(StopSchema.extend({ kind: z.enum(["pickup", "delivery"]), /** Pickup # or delivery # for this stop. */ number: optionalText(40) })).max(48).optional(),
  pickup: StopSchema,
  delivery: StopSchema
});

/**
 * phone: tracked through the driver's phone (driver link, consent).
 * vehicle: tracked by one of the organization's own vehicles' RIO tracker; starts at once.
 */
export const LoadInputSchema = LoadFields.extend({
  trackingMode: z.enum(["phone", "vehicle"]).default("phone"),
  vehicleId: z.string().uuid().nullish().transform((v) => v ?? null),
  /** This load's own paperwork list (Off/Optional/Required per item); empty = the company's list. */
  paperwork: z
    .array(z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/), mode: z.enum(["off", "optional", "required"]) }))
    .max(20)
    .optional(),
  /** Text the driver the invite now (when SMS is set up). */
  sendInvite: z.boolean().default(true),
  /**
   * The broker confirms the driver agreed to receive a text about this load. Required for an automatic
   * text (carriers need documented opt-in); recorded on the load's timeline and in the audit log.
   */
  driverConsent: z.boolean().default(false)
}).superRefine((v, c) => {
  if (v.trackingMode === "phone" && !v.driverPhone) c.addIssue({ code: z.ZodIssueCode.custom, path: ["driverPhone"], message: "Enter the driver's mobile number" });
  if (v.trackingMode === "vehicle" && !v.vehicleId) c.addIssue({ code: z.ZodIssueCode.custom, path: ["vehicleId"], message: "Choose the vehicle that hauls this load" });
});
export type LoadInput = z.infer<typeof LoadInputSchema>;

/** How a load is tracked is fixed at creation; a vehicle-mode load can switch vehicles. */
export const LoadPatchSchema = LoadFields.extend({
  vehicleId: z.string().uuid(),
  /** Before pickup, a load can move between the driver's phone and a truck's tracker (Assign from the map). */
  trackingMode: z.enum(["phone", "vehicle"]),
  /**
   * The load's `version` the form was opened with. A different current version means someone else
   * saved in between: 409 (bugs-edge E-10). Optional so older app builds keep working.
   */
  version: z.number().int().min(0).max(2_147_483_647)
})
  .partial()
  .refine((v) => Object.keys(v).some((k) => k !== "version"), "Nothing to update");

/** The 409 for a save from a form opened before someone else's save (bugs-edge E-10). */
export const STALE_LOAD_MESSAGE = "Someone else changed this load — reload to see their changes";

export const LoadActionSchema = z.object({ action: z.enum(["delivered", "cancel", "archive", "restore", "stage"]), reason: z.string().trim().max(300).nullish(), /** With "stage": the stage set by hand. */ stage: z.enum(LOAD_MANUAL_STAGES).optional() }).refine((v) => v.action !== "stage" || v.stage !== undefined, { message: "Choose a status", path: ["stage"] });

export const LOAD_LIST_FILTERS = ["active", "ended", "all"] as const;

export interface LoadStopDto {
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  appointmentAt: string | null;
  /** Chosen for this stop; null = from the address (stopZone). */
  timeZone?: string | null;
  /** No appointment (first come, first served): appointmentAt is when the place opens, windowEndAt when it closes. */
  fcfs?: boolean;
  windowEndAt?: string | null;
}

export interface LoadSummaryDto {
  id: string;
  reference: string;
  status: LoadStatus;
  carrierName: string | null;
  customerName: string | null;
  pickupNumber: string | null;
  deliveryNumber: string | null;
  /** Pickup → delivery: the road route, or an estimate ("about"). */
  distance: LoadDistance;
  /** Why it was cancelled, when it was. */
  cancelReason: string | null;
  /** Road distance pickup -> delivery (metres) when a routing service worked it out; else null. */
  routeDistanceM: number | null;
  driverName: string | null;
  driverPhone: string | null;
  /** Team load: the second driver (both drivers are equal). */
  coDriverName?: string | null;
  coDriverPhone?: string | null;
  trackingMode: "phone" | "vehicle";
  vehicle: { id: string; name: string } | null;
  /**
   * Phone loads whose driver drives a truck with a RIO tracker: that truck's name. The tracker moves
   * the load too (tracker first, the phone as backup). Left out otherwise.
   */
  truckTracker?: string;
  intermediateStops: import("@rio-gps/core/loads").IntermediateStop[];
  stopIndex: number;
  pickup: LoadStopDto;
  delivery: LoadStopDto;
  lastPosition: { latitude: number; longitude: number; accuracyM: number | null; speedKph: number | null; at: string } | null;
  /** The driver accepted, then paused sharing. */
  sharingStopped: boolean;
  /** Tracking, but no position for 30 minutes. */
  stale: boolean;
  eta: { target: "pickup" | "delivery"; at: string; distanceM: number; lateByMinutes: number | null; late: boolean } | null;
  /** The next stop's appointment: on time, late (ETA past it) or missed (passed, not reached). Core appointmentStatus. */
  appointment?: AppointmentStatus | null;
  /**
   * Late for the next stop: the ETA is past its appointment, or the appointment passed and the stop
   * isn't reached. A property of the load, so it stays when the position goes stale and the ETA
   * disappears (bugs-matrix W-5).
   */
  late: boolean;
  /**
   * A phone load waiting its turn: the driver is on another load (core phoneLoadTurn). Shown as
   * "Starts later", with no position or ETA (bugs-matrix W-7). Left out otherwise.
   */
  startsLater?: boolean;
  /** When it was delivered, cancelled or declined (lists show this as the delivered time, like the detail). */
  endedAt: string | null;
  /** Set when the load was archived: it left the everyday lists (only under "Archived"). */
  archivedAt?: string | null;
  /** Never started (nobody accepted, no position): it can be deleted for good; any other load is archived instead. */
  canDelete?: boolean;
  /** Delivered loads: on time or late against the delivery appointment (LATE_GRACE_MINUTES), judged at the arrival at the delivery; null without one. */
  delivered: { late: boolean; lateByMinutes: number } | null;
  /** When it arrived at the final delivery (the position's time), when known (bugs-edge E-04). */
  deliveryArrivedAt?: string | null;
  /** Edit version: send it back with PATCH so a save from an older form is refused with 409 (bugs-edge E-10). */
  version: number;
  /** The town at the last position, from our own list (no outside lookup): "8 km W of Woodstock, ON". */
  near: NearTown | null;
  hasShipperLink: boolean;
  /** Paperwork done/required and what's missing (lists and cards; filled by withPaperwork). */
  paperwork?: { requiredDone: number; requiredCount: number; missing: number; docs: number; fuelCount?: number };
  createdAt: string;
  updatedAt: string;
}

export interface LoadEventDto {
  stopIndex?: number;
  type: LoadEventType;
  at: string;
  actorName: string | null;
  latitude: number | null;
  longitude: number | null;
  /** Set by hand, not from a position: by the driver in the app, or by the company's team ("hand"). */
  setBy?: "driver" | "hand";
  /** With setBy on an "updated" event: the status it was set to (a change that marks no arrival). */
  setStatus?: LoadManualStage;
}

export interface LoadDetailDto extends LoadSummaryDto {
  notes: string | null;
  inviteSentAt: string | null;
  acceptedAt: string | null;
  createdByName: string | null;
  events: LoadEventDto[];
  /** [lon, lat, epoch ms], oldest first. */
  trail: [number, number, number][];
  smsAvailable: boolean;
}

type LoadRow = typeof schema.loads.$inferSelect;

const stopDto = (r: LoadRow, k: "pickup" | "delivery"): LoadStopDto => ({
  name: r[`${k}Name`],
  address: r[`${k}Address`],
  latitude: r[`${k}Lat`],
  longitude: r[`${k}Lon`],
  radiusM: r[`${k}RadiusM`],
  appointmentAt: r[`${k}AppointmentAt`]?.toISOString() ?? null,
  timeZone: r[`${k}TimeZone`] ?? null,
  fcfs: r[`${k}Fcfs`] ?? false,
  windowEndAt: r[`${k}WindowEndAt`]?.toISOString() ?? null
});

/** The driver's phone for a phone-tracked load, as the Drivers list sees it (loadPhoneSignals). */
export interface LoadPhoneSignal {
  appState: PhoneAppState;
  position: { latitude: number; longitude: number; accuracyM: number | null; speedKph: number | null; at: Date } | null;
  /** Tracker first: the driver drives a truck with a RIO tracker (its name and newest position). */
  truck?: { name: string; position: { latitude: number; longitude: number; accuracyM: number | null; speedKph: number | null; at: Date } | null } | null;
}

export function toLoadSummary(r: LoadRow, now = new Date(), vehicleName: string | null = null, phone: LoadPhoneSignal | null = null, later = false): LoadSummaryDto {
  // A phone load waiting its turn (core phoneLoadTurn: the driver is on another load) has no
  // position, no ETA and no "no signal": whatever the phone says now is about another load (W-7).
  const startsLater = later && r.trackingMode === "phone" && (r.status === "invited" || r.status === "tracking");
  // One rule with the driver card (core loadSignal): the phone's own state and newest position count.
  const signal = startsLater ? { position: null, stale: false } : loadSignal(
    {
      status: r.status,
      trackingMode: r.trackingMode,
      sharingStopped: r.sharingStoppedAt !== null,
      lastPosition: r.lastLat !== null && r.lastLon !== null && r.lastPositionAt ? { latitude: r.lastLat, longitude: r.lastLon, accuracyM: r.lastAccuracyM, speedKph: r.lastSpeedKph, at: r.lastPositionAt } : null,
      // Counted from acceptance until the first position arrives.
      startedAt: r.acceptedAt ?? r.createdAt,
      phone
    },
    now
  );
  const pos = signal.position;
  const last = pos ? { latitude: pos.latitude, longitude: pos.longitude, accuracyM: pos.accuracyM, speedKph: pos.speedKph, at: pos.at.toISOString() } : null;
  // Late is judged against each stop's deadline: the appointment, or the end of the open hours of a "no appointment (FCFS)" stop.
  const pickup = { latitude: r.pickupLat, longitude: r.pickupLon, radiusM: r.pickupRadiusM, appointmentAt: pickupDeadline(r) };
  const delivery = { latitude: r.deliveryLat, longitude: r.deliveryLon, radiusM: r.deliveryRadiusM, appointmentAt: deliveryDeadline(r) };
  const middle = deadlineStops(r.intermediateStops);
  const raw = last && pos && !r.sharingStoppedAt && etaPositionFresh(pos.at, now) ? estimateLoadEta(r.status, last, pos.at, pickup, delivery, middle[r.stopIndex - 1]) : null;
  const appointment = appointmentStatus({ status: r.status, stopIndex: r.stopIndex, pickup, delivery, intermediateStops: middle, eta: raw ? { at: raw.eta } : null }, now);
  const eta = etaWithAppointment(raw ? { target: raw.target, at: raw.eta.toISOString(), distanceM: raw.distanceM, lateByMinutes: raw.lateByMinutes, late: raw.late } : null, appointment);
  return {
    id: r.id,
    ...(startsLater ? { startsLater: true } : {}),
    reference: r.reference,
    status: r.status,
    carrierName: r.carrierName,
    customerName: r.customerName,
    pickupNumber: r.pickupNumber ?? null,
    deliveryNumber: r.deliveryNumber ?? null,
    distance: loadDistance(r.routeDistanceM, pickup, delivery, r.intermediateStops),
    cancelReason: r.cancelReason,
    routeDistanceM: r.routeDistanceM ?? null,
    driverName: r.driverName,
    driverPhone: r.driverPhone,
    coDriverName: r.coDriverName ?? null,
    coDriverPhone: r.coDriverPhone ?? null,
    trackingMode: r.trackingMode,
    vehicle: r.vehicleId ? { id: r.vehicleId, name: vehicleName ?? "Vehicle" } : null,
    ...(r.trackingMode === "phone" && phone?.truck ? { truckTracker: phone.truck.name } : {}),
    intermediateStops: r.intermediateStops,
    stopIndex: r.stopIndex,
    pickup: stopDto(r, "pickup"),
    delivery: stopDto(r, "delivery"),
    lastPosition: last,
    sharingStopped: r.sharingStoppedAt !== null && isLoadTracking(r.status),
    stale: signal.stale,
    eta,
    appointment,
    late: Boolean(eta?.late) || isAppointmentLate(appointment),
    endedAt: r.endedAt?.toISOString() ?? null,
    archivedAt: r.archivedAt?.toISOString() ?? null,
    canDelete: canDeleteLoad({ status: r.status, acceptedAt: r.acceptedAt, hasPosition: r.lastPositionAt !== null }),
    delivered: deliveryPunctuality(r.status, r.endedAt, deliveryDeadline(r), r.deliveryArrivedAt),
    deliveryArrivedAt: r.deliveryArrivedAt?.toISOString() ?? null,
    version: r.version,
    near: last ? nearestTown(last.latitude, last.longitude) : null,
    hasShipperLink: r.shipperTokenHash !== null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString()
  };
}

const ENDED: LoadStatus[] = ["delivered", "cancelled", "declined"];

export async function listLoads(organizationId: string, opts: { filter?: (typeof LOAD_LIST_FILTERS)[number]; q?: string; /** Finished loads must have ended from this time on (older rows: pickup time, else when made); active loads always count. */ endedSince?: Date; /** "include": also the archived loads; "only": just those (default: left out). */ archived?: "include" | "only"; limit?: number; /** Skip this many (pages in the app: newest first). */ offset?: number } = {}, now = new Date()): Promise<LoadSummaryDto[]> {
  const rows = await getDb()
    .select({ l: schema.loads, vehicleName: schema.vehicles.name })
    .from(schema.loads)
    .leftJoin(schema.vehicles, and(eq(schema.vehicles.id, schema.loads.vehicleId), eq(schema.vehicles.organizationId, schema.loads.organizationId)))
    .where(loadListWhere(organizationId, opts))
    .orderBy(desc(schema.loads.createdAt), desc(schema.loads.id))
    .limit(opts.limit ?? 300)
    .offset(Math.max(0, opts.offset ?? 0));
  return summarizeLoads(organizationId, rows.map((r) => ({ row: r.l, vehicleName: r.vehicleName })), now);
}

/** How many loads a list asks for in all (the app pages through them as it scrolls). */
export async function countLoads(organizationId: string, opts: Omit<Parameters<typeof listLoads>[1], "limit" | "offset"> = {}): Promise<number> {
  const [c] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.loads)
    .leftJoin(schema.vehicles, and(eq(schema.vehicles.id, schema.loads.vehicleId), eq(schema.vehicles.organizationId, schema.loads.organizationId)))
    .where(loadListWhere(organizationId, opts ?? {}));
  return Number(c?.n ?? 0);
}

function loadListWhere(organizationId: string, opts: { filter?: (typeof LOAD_LIST_FILTERS)[number]; q?: string; endedSince?: Date; archived?: "include" | "only" }) {
  const l = schema.loads;
  const q = opts.q?.trim().slice(0, 80);
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  return and(
        eq(l.organizationId, organizationId),
        // Archived loads left the everyday lists; only the Loads page (its "Archived" chip) asks for them.
        opts.archived === "include" ? undefined : opts.archived === "only" ? isNotNull(l.archivedAt) : isNull(l.archivedAt),
        opts.filter === "ended" ? inArray(l.status, ENDED) : opts.filter === "all" ? undefined : notInArray(l.status, ENDED),
        opts.endedSince ? or(notInArray(l.status, ENDED), sql`coalesce(${l.endedAt}, ${l.pickupAppointmentAt}, ${l.createdAt}) >= ${opts.endedSince.toISOString()}::timestamptz`) : undefined,
        like ? or(ilike(l.reference, like), ilike(l.driverName, like), ilike(l.carrierName, like), ilike(l.customerName, like), sql`exists (select 1 from jsonb_array_elements(${l.intermediateStops}) x where x->>'address' ilike ${like} or x->>'name' ilike ${like})`, ilike(l.pickupAddress, like), ilike(l.deliveryAddress, like), ilike(l.driverPhone, like), ilike(schema.vehicles.name, like)) : undefined
  );
}

/**
 * The driver's phone for each phone-tracked load being tracked, keyed by load id: the same app
 * state and newest phone position the Drivers list uses, so a load card never says "Location off"
 * while the driver card says "Driving" (core loadSignal). Only the company's own drivers.
 */
export async function loadPhoneSignals(organizationId: string, rows: LoadRow[], now = new Date()): Promise<Map<string, LoadPhoneSignal>> {
  const out = new Map<string, LoadPhoneSignal>();
  const wanted = rows.filter((r) => r.trackingMode === "phone" && r.driverPhone && isLoadTracking(r.status) && !r.sharingStoppedAt);
  const phones = [...new Set(wanted.map((r) => r.driverPhone as string))];
  if (!phones.length) return out;
  const d = schema.drivers;
  const s = schema.driverAppStatus;
  const c = schema.currentLocations;
  const [found, settings] = await Promise.all([
    getDb()
      .select({ phone: d.phone, vehicleId: d.vehicleId, signedIn: s.signedIn, permission: s.permission, locationEnabled: s.locationEnabled, lastReportAt: s.lastReportAt, lat: c.latitude, lon: c.longitude, speedKph: c.speedKph, at: c.recordedAt })
      .from(d)
      .leftJoin(s, eq(s.driverId, d.id))
      .leftJoin(c, and(eq(c.deviceId, d.phoneDeviceId), eq(c.organizationId, d.organizationId)))
      .where(and(eq(d.organizationId, organizationId), inArray(d.phone, phones)))
      .orderBy(desc(s.lastReportAt)),
    getPlatformSettings()
  ]);
  // The trucks these drivers drive, with a RIO tracker on them now, and where each tracker is.
  const truckIds = [...new Set(found.map((f) => f.vehicleId).filter((x): x is string => Boolean(x)))];
  const a = schema.deviceAssignments;
  const g = schema.gpsDevices;
  const trucks = truckIds.length
    ? await getDb()
        .select({ vehicleId: a.vehicleId, name: schema.vehicles.name, lat: c.latitude, lon: c.longitude, speedKph: c.speedKph, at: c.recordedAt })
        .from(a)
        .innerJoin(g, and(eq(g.id, a.deviceId), eq(g.kind, "tracker")))
        .innerJoin(schema.vehicles, eq(schema.vehicles.id, a.vehicleId))
        .leftJoin(c, eq(c.deviceId, a.deviceId))
        .where(and(eq(a.organizationId, organizationId), inArray(a.vehicleId, truckIds), isNull(a.unassignedAt)))
    : [];
  const truckOf = new Map(trucks.map((t) => [t.vehicleId, { name: t.name, position: t.at && t.lat !== null && t.lon !== null ? { latitude: t.lat, longitude: t.lon, accuracyM: null, speedKph: t.speedKph, at: t.at } : null }]));
  const byPhone = new Map<string, LoadPhoneSignal>();
  for (const f of found) {
    if (!f.phone || byPhone.has(f.phone)) continue;
    byPhone.set(f.phone, {
      truck: f.vehicleId ? truckOf.get(f.vehicleId) ?? null : null,
      appState: phoneAppState(f.signedIn === null ? null : { signedIn: f.signedIn, permission: f.permission, locationEnabled: f.locationEnabled, lastReportAt: f.lastReportAt }, now.getTime(), settings.driverStaleMinutes * 60_000),
      position: f.at && f.lat !== null && f.lon !== null ? { latitude: f.lat, longitude: f.lon, accuracyM: null, speedKph: f.speedKph, at: f.at } : null
    });
  }
  for (const r of wanted) {
    const p = byPhone.get(r.driverPhone as string);
    if (p) out.set(r.id, p);
  }
  return out;
}

/** Load rows → summaries: the driver's phone (loadPhoneSignals) and paperwork counts added. Both lookups run at once. */
export async function summarizeLoads(organizationId: string, items: { row: LoadRow; vehicleName: string | null }[], now = new Date()): Promise<LoadSummaryDto[]> {
  const [phones, counts, turns] = await Promise.all([
    loadPhoneSignals(
      organizationId,
      items.map((x) => x.row),
      now
    ).catch((err) => {
      logger.error("loads.phone_signals_failed", { organizationId }, err);
      return new Map<string, LoadPhoneSignal>();
    }),
    paperworkFor(organizationId, items.map((x) => x.row)),
    laterPhoneLoads(items.map((x) => x.row))
  ]);
  return items.map((x) => {
    const dto = toLoadSummary(x.row, now, x.vehicleName, phones.get(x.row.id) ?? null, turns.has(x.row.id));
    return counts.has(x.row.id) ? { ...dto, paperwork: counts.get(x.row.id) } : dto;
  });
}

/** Paperwork counts per load (one query for all of them). Never fails the list. */
function paperworkFor(organizationId: string, rows: Pick<LoadRow, "id" | "status" | "paperwork">[]) {
  return paperworkCounts(
    organizationId,
    rows.map((r) => ({ id: r.id, status: r.status, paperwork: r.paperwork }))
  ).catch(() => new Map<string, NonNullable<LoadSummaryDto["paperwork"]>>());
}

/** Adds paperwork counts to load summaries (one query for all of them). Never fails the list. */
export async function withPaperwork(organizationId: string, items: { row: LoadRow; dto: LoadSummaryDto }[]): Promise<LoadSummaryDto[]> {
  const counts = await paperworkFor(organizationId, items.map((x) => x.row));
  return items.map((x) => (counts.has(x.row.id) ? { ...x.dto, paperwork: counts.get(x.row.id) } : x.dto));
}

async function loadRow(organizationId: string, id: string): Promise<LoadRow> {
  if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("Load not found");
  const [row] = await getDb()
    .select()
    .from(schema.loads)
    .where(and(eq(schema.loads.id, id), eq(schema.loads.organizationId, organizationId)));
  if (!row) throw new NotFoundError("Load not found");
  return row;
}

export async function getLoad(organizationId: string, id: string, now = new Date()): Promise<LoadDetailDto> {
  const r = await loadRow(organizationId, id);
  const db = getDb();
  const e = schema.loadEvents;
  const p = schema.loadPings;
  const h = schema.locationHistory;
  const trailFrom = r.acceptedAt ?? r.createdAt;
  const trailTo = r.endedAt;
  // One round trip: the driver's phone signal is read alongside the timeline and trail.
  const [events, pings, creator, vehicle, phone, later] = await Promise.all([
    db
      .select({ detail: e.detail, type: e.type, at: e.at, latitude: e.latitude, longitude: e.longitude, actorName: schema.users.name })
      .from(e)
      .leftJoin(schema.users, eq(schema.users.id, e.actorUserId))
      .where(and(eq(e.loadId, r.id), eq(e.organizationId, organizationId)))
      .orderBy(asc(e.at), asc(e.id)),
    // Phone loads: the positions the driver sent. Vehicle loads: the vehicle's own track while the load ran.
    r.trackingMode === "vehicle" && r.vehicleId
      ? db
          .select({ lat: h.latitude, lon: h.longitude, t: h.recordedAt })
          .from(h)
          .where(and(eq(h.vehicleId, r.vehicleId), eq(h.organizationId, organizationId), gte(h.recordedAt, trailFrom), trailTo ? lte(h.recordedAt, trailTo) : undefined))
          .orderBy(desc(h.recordedAt))
          .limit(TRAIL_LIMIT)
      : db
          .select({ lat: p.latitude, lon: p.longitude, t: p.recordedAt })
          .from(p)
          .where(and(eq(p.loadId, r.id), eq(p.organizationId, organizationId)))
          .orderBy(desc(p.recordedAt))
          .limit(TRAIL_LIMIT),
    r.createdBy ? db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, r.createdBy)) : Promise.resolve([]),
    r.vehicleId ? db.select({ name: schema.vehicles.name }).from(schema.vehicles).where(and(eq(schema.vehicles.id, r.vehicleId), eq(schema.vehicles.organizationId, organizationId))) : Promise.resolve([]),
    loadPhoneSignals(organizationId, [r], now).catch(() => new Map<string, LoadPhoneSignal>()),
    laterPhoneLoads([r])
  ]);
  return {
    ...toLoadSummary(r, now, vehicle[0]?.name ?? null, phone.get(r.id) ?? null, later.has(r.id)),
    notes: r.notes,
    inviteSentAt: r.inviteSentAt?.toISOString() ?? null,
    acceptedAt: r.acceptedAt?.toISOString() ?? null,
    endedAt: r.endedAt?.toISOString() ?? null,
    createdByName: creator[0]?.name || null,
    events: events.map((ev) => {
      const detail = ev.detail as { stopIndex?: number; manual?: boolean; by?: string; status?: string } | null;
      const manual = detail?.manual === true;
      const setStatus = manual ? LOAD_MANUAL_STAGES.find((st) => st === detail?.status) : undefined;
      return { stopIndex: detail?.stopIndex, type: ev.type as LoadEventType, at: ev.at.toISOString(), actorName: ev.actorName || null, latitude: ev.latitude, longitude: ev.longitude, ...(manual ? { setBy: detail?.by === "driver" ? ("driver" as const) : ("hand" as const) } : {}), ...(setStatus ? { setStatus } : {}) };
    }),
    trail: pings.reverse().map((pt) => [pt.lon, pt.lat, pt.t.getTime()]),
    smsAvailable: inviteTextsEnabled()
  };
}

/** A load stop as an address-book entry. */
function storedStops(stops: NonNullable<LoadInput["intermediateStops"]>) {
  return stops.map(({ kind, name, address, latitude, longitude, radiusM, appointmentAt, number, timeZone, fcfs, windowEndAt }) => ({
    kind, name: name ?? null, address, latitude, longitude, radiusM, appointmentAt: appointmentAt?.toISOString() ?? null,
    ...(number ? { number } : {}),
    ...(timeZone ? { timeZone } : {}),
    ...(fcfs ? { fcfs: true, windowEndAt: windowEndAt?.toISOString() ?? null } : {})
  }));
}

const placeOf = (st: z.infer<typeof StopSchema>) => ({ name: st.name ?? null, address: st.address, latitude: st.latitude, longitude: st.longitude, radiusM: st.radiusM, googlePlaceId: st.googlePlaceId });

const stopColumns = (k: "pickup" | "delivery", s: z.infer<typeof StopSchema>) => ({
  [`${k}Name`]: s.name,
  [`${k}Address`]: s.address,
  [`${k}Lat`]: s.latitude,
  [`${k}Lon`]: s.longitude,
  [`${k}RadiusM`]: s.radiusM,
  [`${k}AppointmentAt`]: s.appointmentAt,
  // Sent by forms that know the switch; older forms leave it out and keep what is stored.
  ...(s.fcfs !== undefined ? { [`${k}Fcfs`]: s.fcfs, [`${k}WindowEndAt`]: s.fcfs ? s.windowEndAt ?? null : null } : {}),
  ...(s.timeZone !== undefined ? { [`${k}TimeZone`]: s.timeZone } : {})
});

const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505";

export function driverLink(token: string): string {
  return `${new URL(getServerEnv().AUTH_URL).origin}/d#${token}`;
}
export function shipperLink(token: string): string {
  return `${new URL(getServerEnv().AUTH_URL).origin}/track#${token}`;
}

/**
 * Text of the invite. Says who asks, for which load and when it stops. Automatic texts (Twilio)
 * also say how to opt out; a message the broker sends from their own phone or WhatsApp does not.
 */
export function inviteText(orgName: string, reference: string, link: string, opts: { optOut?: boolean } = {}): string {
  const base = `${orgName} sent you load ${reference} in the RIO GPS driver app. Open ${link} to get the app and accept. Your location is shared for this load only and stops when it's delivered.`;
  return opts.optOut === false ? base : `${base} Reply STOP to opt out.`;
}

/** What the broker's own WhatsApp / Messages app needs to send the link: the number and the text. */
export interface DriverShare {
  phone: string | null;
  message: string;
}

async function orgName(organizationId: string): Promise<string> {
  const [o] = await getDb().select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, organizationId));
  return o?.name ?? "Your broker";
}

async function addEvent(organizationId: string, loadId: string, type: LoadEventType, actorUserId: string | null, at = new Date(), detail: Record<string, unknown> | null = null) {
  await getDb().insert(schema.loadEvents).values({ organizationId, loadId, type, actorUserId, at, detail });
}

async function textInvite(ctx: TenantContext, row: Pick<LoadRow, "id" | "reference" | "driverPhone">, link: string): Promise<SmsResult> {
  if (!row.driverPhone) return { sent: false, reason: "rejected", message: "This load has no driver mobile number." };
  await assertRateLimit("load_invite", row.id, INVITES_PER_LOAD_PER_HOUR, 3_600, "Too many invites for this load in the last hour. Copy the link and send it yourself.");
  const result = await sendSms(row.driverPhone, inviteText(await orgName(ctx.organizationId), row.reference, link, { optOut: true }));
  if (result.sent) {
    const now = new Date();
    await getDb().update(schema.loads).set({ inviteSentAt: now }).where(eq(schema.loads.id, row.id));
    await addEvent(ctx.organizationId, row.id, "invite_sent", ctx.userId, now, { channel: "sms" });
  }
  return result;
}

export interface CreatedLoad {
  id: string;
  /** Shown once. null for a load tracked by one of the organization's vehicles. */
  driverLink: string | null;
  /** null when no text was attempted (not requested or SMS not set up). */
  sms: SmsResult | null;
  /** For sending the link from the broker's own WhatsApp or Messages app. null with no driver link. */
  share: DriverShare | null;
  /** The driver already has the RIO GPS app (they got a notification). */
  hasApp?: boolean;
}

/** The vehicle (same organization) and its tracker's latest fix, if any. */
async function vehicleForLoad(organizationId: string, vehicleId: string) {
  const db = getDb();
  const [v] = await db.select({ id: schema.vehicles.id }).from(schema.vehicles).where(and(eq(schema.vehicles.id, vehicleId), eq(schema.vehicles.organizationId, organizationId)));
  if (!v) throw new ValidationError("That vehicle was not found");
  const a = schema.deviceAssignments;
  const cl = schema.currentLocations;
  const [loc] = await db
    .select({ latitude: cl.latitude, longitude: cl.longitude, speedKph: cl.speedKph, recordedAt: cl.recordedAt })
    .from(a)
    .innerJoin(cl, and(eq(cl.deviceId, a.deviceId), eq(cl.organizationId, organizationId)))
    .where(and(eq(a.vehicleId, vehicleId), eq(a.organizationId, organizationId), isNull(a.unassignedAt)))
    .orderBy(desc(cl.recordedAt))
    .limit(1);
  return { loc: loc ?? null };
}

export async function createLoad(ctx: TenantContext, input: LoadInput, meta: Meta, now = new Date()): Promise<CreatedLoad> {
  // Fail fast; checked again under the lock in the insert's transaction (bugs-edge E-11).
  await assertCanAdd(ctx.organizationId, "loadsPerMonth");
  for (const st of [input.pickup, input.delivery, ...(input.intermediateStops ?? [])]) {
    const problem = fcfsWindowProblem(st);
    if (problem) throw new ValidationError(problem);
  }
  if (input.coDriverPhone && input.coDriverPhone === input.driverPhone) throw new ValidationError("The second driver must be a different person from the first driver");
  if (input.coDriverPhone && !input.driverPhone && input.trackingMode === "phone") throw new ValidationError("Add the first driver before a second driver");
  const token = newToken();
  const byVehicle = input.trackingMode === "vehicle";
  if (byVehicle && !contextHasModule(ctx, "gps")) throw new ValidationError("Tracking a load with your own vehicle needs a GPS plan. Use the driver's phone instead.");
  // A vehicle-mode load is tracked from the start (the organization's own tracker, no consent step);
  // it starts from the tracker's current fix so the map isn't empty until the next report.
  const vehicle = byVehicle ? await vehicleForLoad(ctx.organizationId, input.vehicleId!) : null;
  const willText = !byVehicle && input.sendInvite && inviteTextsEnabled();
  if (willText && !input.driverConsent) throw new ValidationError("Confirm the driver agreed to receive a text about this load, or untick the automatic text and send the link yourself.");
  let id: string;
  try {
    const [row] = await getDb().transaction(async (tx) => {
      await assertCanAdd(ctx.organizationId, "loadsPerMonth", tx);
      return tx
        .insert(schema.loads)
        .values({
          organizationId: ctx.organizationId,
          reference: input.reference,
          carrierName: input.carrierName,
          customerName: input.customerName,
          intermediateStops: storedStops(input.intermediateStops ?? []),
          pickupNumber: input.pickupNumber,
          deliveryNumber: input.deliveryNumber,
          driverName: input.driverName,
          driverPhone: input.driverPhone,
          coDriverName: input.coDriverPhone ? input.coDriverName ?? null : null,
          coDriverPhone: input.coDriverPhone ?? null,
          trackingMode: input.trackingMode,
          vehicleId: byVehicle ? input.vehicleId : null,
          ...(byVehicle ? { status: "tracking" as const, acceptedAt: now } : {}),
          ...(vehicle?.loc ? { lastLat: vehicle.loc.latitude, lastLon: vehicle.loc.longitude, lastSpeedKph: vehicle.loc.speedKph, lastPositionAt: vehicle.loc.recordedAt } : {}),
          notes: input.notes,
          paperwork: input.paperwork?.length ? input.paperwork : null,
          ...(stopColumns("pickup", input.pickup) as object),
          ...(stopColumns("delivery", input.delivery) as object),
          driverTokenHash: hashLoadToken(token),
          createdBy: ctx.userId,
          createdAt: now,
          updatedAt: now
        } as typeof schema.loads.$inferInsert)
        .returning({ id: schema.loads.id });
    });
    id = row!.id;
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError(`Load ${input.reference} already exists`);
    throw err;
  }
  await addEvent(ctx.organizationId, id, "created", ctx.userId, now, willText ? { driverTextConsent: true } : null);
  // Both stops go into the company's address book (offered first next time).
  await rememberStops(ctx.organizationId, [input.pickup, ...(input.intermediateStops ?? []), input.delivery].map(placeOf), now);
  if (input.intermediateStops?.length) await noteIntermediatePlaces(ctx.organizationId, id, [], input.intermediateStops);
  await noteGoogleStops(ctx.organizationId, id, { pickup: input.pickup.googlePlaceId, delivery: input.delivery.googlePlaceId });
  // Road distance for progress and "N mi" (best effort, in the background; needs a routing key).
  void import("./road-distance").then((m) => m.updateLoadRoadDistance(ctx.organizationId, id)).catch(() => undefined);
  // A vehicle-tracked load starts tracking at once, so it counts now (a phone load counts when the driver accepts).
  if (byVehicle) await recordBillableLoad(getDb(), { organizationId: ctx.organizationId, id, reference: input.reference }, now);
  await writeAudit({ action: "load.created", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, metadata: { reference: input.reference, ...(willText ? { driverTextConsent: true } : {}) }, ...meta });
  if (input.coDriverPhone) await notifyDriverPhone(input.coDriverPhone, `Team load ${input.reference}`, `You drive this load with ${input.driverName ?? "another driver"}. Open RIO GPS to see it.`, { type: "load", loadId: id }).catch(() => 0);
  if (byVehicle) {
    await notifyTruckLoad(ctx.organizationId, { reference: input.reference, vehicleId: input.vehicleId ?? null, driverPhone: input.driverPhone, pickup: input.pickup.name ?? input.pickup.address, delivery: input.delivery.name ?? input.delivery.address });
    return { id, driverLink: null, sms: null, share: null };
  }
  void token;
  return sendToDriverApp(ctx, { id, reference: input.reference, driverPhone: input.driverPhone, driverName: input.driverName ?? null }, willText);
}

/**
 * A truck-tracked load needs no accept, but the driver should still hear about it: a notification
 * to the load's driver and to whoever drives that truck in the app ("Your truck's tracker follows
 * it"). Best effort; the load is in their app either way.
 */
async function notifyTruckLoad(organizationId: string, l: { reference: string; vehicleId: string | null; driverPhone: string | null; pickup: string; delivery: string }): Promise<number> {
  try {
    const phones = new Set<string>(l.driverPhone ? [l.driverPhone] : []);
    if (l.vehicleId) {
      const rows = await getDb()
        .select({ phone: schema.drivers.phone })
        .from(schema.drivers)
        .where(and(eq(schema.drivers.organizationId, organizationId), eq(schema.drivers.vehicleId, l.vehicleId), eq(schema.drivers.status, "active"), eq(schema.drivers.appLink, "active")));
      for (const r of rows) if (r.phone) phones.add(r.phone);
    }
    if (!phones.size) return 0;
    const name = await orgName(organizationId);
    const short = (s: string) => s.split(",")[0]!.trim();
    let sent = 0;
    for (const phone of phones) sent += await notifyDriverPhone(phone, `${name}: new load ${l.reference}`, `${short(l.pickup)} → ${short(l.delivery)}. Your truck's tracker follows it.`, { type: "load_assigned", reference: l.reference });
    return sent;
  } catch (err) {
    logger.error("loads.truck_notify_failed", { organizationId }, err);
    return 0;
  }
}

/**
 * Driver-first: a phone load goes to the driver's RIO GPS app (no browser link). A driver with the
 * app gets a notification; everyone gets a link to the app (a one-tap sign-in when they have no
 * company yet), sent by text when texts work, or by the sender's WhatsApp.
 */
async function sendToDriverApp(ctx: TenantContext, row: { id: string; reference: string; driverPhone: string | null; driverName: string | null }, text: boolean): Promise<CreatedLoad> {
  if (!row.driverPhone) return { id: row.id, driverLink: null, sms: null, share: null, hasApp: false };
  const name = await orgName(ctx.organizationId);
  const access = await appAccessForPhone(row.driverPhone, row.driverName, ctx.userId);
  const pushed = await notifyDriverPhone(row.driverPhone, `${name}: load ${row.reference}`, "Open RIO GPS to accept or decline. They see your location for this load only.", { type: "load_request", loadId: row.id });
  if (pushed) {
    const now = new Date();
    await getDb().update(schema.loads).set({ inviteSentAt: now }).where(eq(schema.loads.id, row.id));
    await addEvent(ctx.organizationId, row.id, "invite_sent", ctx.userId, now, { channel: "app" });
  }
  const sms = text ? await textInvite(ctx, row, access.link) : null;
  return { id: row.id, driverLink: access.link, sms, share: { phone: row.driverPhone, message: inviteText(name, row.reference, access.link, { optOut: false }) }, hasApp: access.hasApp };
}

export async function updateLoad(ctx: TenantContext, id: string, patch: z.infer<typeof LoadPatchSchema>, meta: Meta, now = new Date()): Promise<void> {
  const row = await loadRow(ctx.organizationId, id);
  // Optimistic concurrency (bugs-edge E-10): a form opened on an older version can't silently undo a newer save.
  if (patch.version !== undefined && patch.version !== row.version) throw new ConflictError(STALE_LOAD_MESSAGE);
  if (isLoadEnded(row.status)) return updateEndedLoad(ctx, row, patch, meta, now);
  for (const st of [patch.pickup, patch.delivery, ...(patch.intermediateStops ?? [])]) {
    const problem = st ? fcfsWindowProblem(st) : null;
    if (problem) throw new ValidationError(problem);
  }
  const coPhone = patch.coDriverPhone !== undefined ? patch.coDriverPhone : row.coDriverPhone;
  const mainPhone = patch.driverPhone !== undefined ? patch.driverPhone : row.driverPhone;
  if (coPhone && coPhone === mainPhone) throw new ValidationError("The second driver must be a different person from the first driver");
  if (coPhone && !mainPhone && (patch.trackingMode ?? row.trackingMode) === "phone") throw new ValidationError("Add the first driver before a second driver");
  // After pickup the trip is under way: the pickup stays as it happened (a new shipment is a new load).
  if (patch.pickup && (row.stopIndex > 0 || row.status === "in_transit" || row.status === "at_delivery")) throw new ValidationError("The pickup can't be changed after the load was picked up. Create a new load for a new shipment.");
  const mode = patch.trackingMode ?? row.trackingMode;
  const switching = mode !== row.trackingMode;
  if (switching) {
    if (!["invited", "tracking"].includes(row.status)) throw new ValidationError("How a load is tracked can only change before pickup");
    if (mode === "vehicle" && !contextHasModule(ctx, "gps")) throw new ValidationError("Tracking a load with your own vehicle needs a GPS plan. Use the driver's phone instead.");
    if (mode === "vehicle" && !patch.vehicleId) throw new ValidationError("Choose the vehicle that hauls this load");
    if (mode === "phone" && !(patch.driverPhone ?? row.driverPhone)) throw new ValidationError("A load tracked by phone needs the driver's mobile number");
  }
  if (mode === "phone" && patch.driverPhone === null) throw new ValidationError("A load tracked by phone needs the driver's mobile number");
  let truck: Awaited<ReturnType<typeof vehicleForLoad>> | null = null;
  if (patch.vehicleId !== undefined) {
    if (mode !== "vehicle") throw new ValidationError("This load is tracked by the driver's phone");
    truck = await vehicleForLoad(ctx.organizationId, patch.vehicleId);
  }
  const set: Record<string, unknown> = { updatedAt: now, version: row.version + 1 };
  if (switching && mode === "vehicle") {
    // A truck's tracker needs no consent: tracking starts now, from the truck's latest fix.
    Object.assign(set, { trackingMode: "vehicle", status: "tracking", acceptedAt: row.acceptedAt ?? now, sharingStoppedAt: null });
    if (truck?.loc) Object.assign(set, { lastLat: truck.loc.latitude, lastLon: truck.loc.longitude, lastSpeedKph: truck.loc.speedKph, lastPositionAt: truck.loc.recordedAt });
  }
  if (switching && mode === "phone") Object.assign(set, { trackingMode: "phone", vehicleId: null, status: "invited", acceptedAt: null, sharingStoppedAt: null });
  // A different driver on a phone load has to get it (and, from outside their company, accept it).
  const newDriver = mode === "phone" && ((switching && Boolean(patch.driverPhone ?? row.driverPhone)) || (patch.driverPhone !== undefined && patch.driverPhone !== null && patch.driverPhone !== row.driverPhone));
  if (newDriver) Object.assign(set, { acceptedAt: null, sharingStoppedAt: null, ...(row.status === "tracking" ? { status: "invited" } : {}) });
  if (patch.vehicleId !== undefined) set.vehicleId = patch.vehicleId;
  for (const k of ["reference", "carrierName", "customerName", "pickupNumber", "deliveryNumber", "driverName", "driverPhone", "notes"] as const) if (patch[k] !== undefined) set[k] = patch[k];
  // Team load: set, change or remove the second driver (no phone = no second driver).
  if (patch.coDriverPhone !== undefined) Object.assign(set, { coDriverPhone: patch.coDriverPhone ?? null, ...(patch.coDriverPhone ? {} : { coDriverName: null }) });
  if (patch.coDriverName !== undefined && (patch.coDriverPhone ?? row.coDriverPhone) && patch.coDriverPhone !== null) set.coDriverName = patch.coDriverName;
  if (patch.intermediateStops) {
    // Under way: stops already reached stay as they were, in front; the ones still ahead can change.
    const reached = reachedExtraStops(row.status, row.stopIndex, row.intermediateStops.length);
    // Locked whole (core reachedStopChange): place, name, address, appointment, number, radius, zone.
    // 409: the edit conflicts with where the load is now (an old screen, another API client).
    if (patch.intermediateStops.length < reached || row.intermediateStops.slice(0, reached).some((s, i) => reachedStopChange(s, patch.intermediateStops![i]!) !== null))
      throw new ConflictError("Stops the load already reached can't change (name, address, time, number or radius). Add, remove or reorder only the stops still ahead.");
    Object.assign(set, { intermediateStops: storedStops(patch.intermediateStops), routeDistanceM: null, routeDistanceSource: null });
  }
  if (patch.pickup) Object.assign(set, stopColumns("pickup", patch.pickup));
  if (patch.delivery) Object.assign(set, stopColumns("delivery", patch.delivery));
  try {
    const changed = await getDb()
      .update(schema.loads)
      .set(set)
      .where(and(eq(schema.loads.id, id), eq(schema.loads.organizationId, ctx.organizationId), eq(schema.loads.status, row.status), eq(schema.loads.stopIndex, row.stopIndex), eq(schema.loads.version, row.version)))
      .returning({ id: schema.loads.id });
    if (!changed.length) throw new ConflictError(await updateConflictMessage(ctx.organizationId, id, row));
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError(`Load ${patch.reference} already exists`);
    throw err;
  }
  if (patch.intermediateStops && (row.intermediateStops.length || patch.intermediateStops.length)) await noteIntermediatePlaces(ctx.organizationId, id, row.intermediateStops, patch.intermediateStops);
  if (patch.pickup || patch.delivery) await noteGoogleStops(ctx.organizationId, id, { pickup: patch.pickup ? patch.pickup.googlePlaceId : undefined, delivery: patch.delivery ? patch.delivery.googlePlaceId : undefined });
  if (patch.pickup || patch.delivery || patch.intermediateStops) await rememberStops(ctx.organizationId, [patch.pickup, ...(patch.intermediateStops ?? []), patch.delivery].filter((x): x is z.infer<typeof StopSchema> => Boolean(x)).map(placeOf), now);
  if (patch.pickup || patch.delivery || patch.intermediateStops) void import("./road-distance").then((m) => m.updateLoadRoadDistance(ctx.organizationId, id)).catch(() => undefined);
  if (switching && mode === "vehicle" && !row.acceptedAt) await recordBillableLoad(getDb(), { organizationId: ctx.organizationId, id, reference: patch.reference ?? row.reference }, now);
  const fields = Object.keys(patch).filter((k) => k !== "version");
  await addEvent(ctx.organizationId, id, "updated", ctx.userId, now, { fields });
  await writeAudit({ action: "load.updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, metadata: { fields }, ...meta });
  if (newDriver) await sendToDriverApp(ctx, { id, reference: patch.reference ?? row.reference, driverPhone: (patch.driverPhone ?? row.driverPhone)!, driverName: patch.driverName ?? row.driverName }, false);
  // A second driver added or changed: the load is in their app, tell them.
  if (patch.coDriverPhone && patch.coDriverPhone !== row.coDriverPhone)
    await notifyDriverPhone(patch.coDriverPhone, `Team load ${patch.reference ?? row.reference}`, `You drive this load with ${patch.driverName ?? row.driverName ?? "another driver"}. Open RIO GPS to see it.`, { type: "load", loadId: id }).catch(() => 0);
  // A truck load given to another truck or driver: tell the new one.
  const truckChanged = mode === "vehicle" && ((patch.vehicleId !== undefined && patch.vehicleId !== row.vehicleId) || (patch.driverPhone != null && patch.driverPhone !== row.driverPhone) || switching);
  // Same driver, new stops, times or numbers: tell their app (they already have the load).
  const detailsChanged = Boolean(patch.intermediateStops || patch.pickup || patch.delivery || patch.pickupNumber !== undefined || patch.deliveryNumber !== undefined || patch.reference !== undefined || patch.notes !== undefined);
  const phoneNow = patch.driverPhone !== undefined ? patch.driverPhone : row.driverPhone;
  if (detailsChanged && !newDriver && !truckChanged && phoneNow && mode === "phone" && row.acceptedAt)
    await notifyDriverPhone(phoneNow, `Load ${patch.reference ?? row.reference} changed`, "Open RIO GPS to see the new stops, times or numbers.", { type: "load", loadId: id });
  if (truckChanged)
    await notifyTruckLoad(ctx.organizationId, { reference: patch.reference ?? row.reference, vehicleId: patch.vehicleId !== undefined ? patch.vehicleId : row.vehicleId, driverPhone: patch.driverPhone !== undefined ? patch.driverPhone : row.driverPhone, pickup: patch.pickup ? (patch.pickup.name ?? patch.pickup.address) : (row.pickupName ?? row.pickupAddress), delivery: patch.delivery ? (patch.delivery.name ?? patch.delivery.address) : (row.deliveryName ?? row.deliveryAddress) });
}

/**
 * A finished load (delivered, cancelled, declined) keeps its details editable: load number,
 * customer, carrier, pickup and delivery numbers, notes (core ENDED_LOAD_EDITABLE). Its stops,
 * times, driver and truck are the record of what happened and stay locked. Every change is on
 * the load's timeline and in the audit log; the driver is not notified.
 */
async function updateEndedLoad(ctx: TenantContext, row: LoadRow, patch: z.infer<typeof LoadPatchSchema>, meta: Meta, now: Date): Promise<void> {
  const locked = endedLoadLockedFields(patch);
  if (locked.length) throw new ValidationError("This load has ended. Its stops, times, driver and truck can no longer change; the load number, customer, carrier, numbers, notes and documents can.");
  const set: Record<string, unknown> = { updatedAt: now, version: row.version + 1 };
  for (const k of ["reference", "carrierName", "customerName", "pickupNumber", "deliveryNumber", "notes"] as const) if (patch[k] !== undefined) set[k] = patch[k];
  try {
    const changed = await getDb()
      .update(schema.loads)
      .set(set)
      .where(and(eq(schema.loads.id, row.id), eq(schema.loads.organizationId, ctx.organizationId), eq(schema.loads.version, row.version)))
      .returning({ id: schema.loads.id });
    if (!changed.length) throw new ConflictError(STALE_LOAD_MESSAGE);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError(`Load ${patch.reference} already exists`);
    throw err;
  }
  const fields = Object.keys(patch).filter((k) => k !== "version" && patch[k as keyof typeof patch] !== undefined);
  await addEvent(ctx.organizationId, row.id, "updated", ctx.userId, now, { fields, afterEnd: true });
  await writeAudit({ action: "load.updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: row.id, metadata: { fields, afterEnd: true, status: row.status }, ...meta });
}

/** Why the conditional update matched nothing: the load moved on (positions), or someone else saved first (E-10). */
async function updateConflictMessage(organizationId: string, id: string, before: LoadRow): Promise<string> {
  const [now] = await getDb().select({ status: schema.loads.status, stopIndex: schema.loads.stopIndex }).from(schema.loads).where(and(eq(schema.loads.id, id), eq(schema.loads.organizationId, organizationId)));
  return now && (now.status !== before.status || now.stopIndex !== before.stopIndex) ? "The load moved to another stop. Refresh and try again." : STALE_LOAD_MESSAGE;
}

/**
 * A new driver link (the old one stops working at once) and, when asked and available,
 * a text message with it. The driver keeps their consent if they had already accepted;
 * they only need to open the new link.
 */
export async function reissueDriverLink(ctx: TenantContext, id: string, opts: { send: boolean }, meta: Meta): Promise<{ driverLink: string; sms: SmsResult | null; share: DriverShare; hasApp: boolean }> {
  const row = await loadRow(ctx.organizationId, id);
  if (isLoadEnded(row.status)) throw new ValidationError("This load has ended");
  if (row.trackingMode !== "phone") throw new ValidationError("This load is tracked by a vehicle's tracker, not the driver's phone");
  await writeAudit({ action: "load.driver_link_reissued", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, metadata: { send: opts.send }, ...meta });
  const r = await sendToDriverApp(ctx, { id, reference: row.reference, driverPhone: row.driverPhone, driverName: row.driverName }, opts.send && inviteTextsEnabled());
  return { driverLink: r.driverLink ?? "", sms: r.sms, share: r.share ?? { phone: row.driverPhone, message: "" }, hasApp: Boolean(r.hasApp) };
}

/** Ends a load by hand. Tracking stops; the driver link stops accepting positions. */
export async function setLoadOutcome(ctx: TenantContext, id: string, action: "delivered" | "cancel", meta: Meta, now = new Date(), reason?: string | null): Promise<void> {
  const row = await loadRow(ctx.organizationId, id);
  if (isLoadEnded(row.status)) throw new ValidationError("This load has already ended");
  const status: LoadStatus = action === "delivered" ? "delivered" : "cancelled";
  const [updated] = await getDb()
    .update(schema.loads)
    .set({ status, endedAt: now, updatedAt: now, ...(status === "cancelled" ? { cancelReason: reason?.trim() || null } : {}) })
    .where(and(eq(schema.loads.id, id), eq(schema.loads.organizationId, ctx.organizationId), notInArray(schema.loads.status, ENDED)))
    .returning({ id: schema.loads.id });
  if (!updated) throw new ValidationError("This load has already ended");
  await addEvent(ctx.organizationId, id, action === "delivered" ? "delivered" : "cancelled", ctx.userId, now, { manual: true, ...(status === "cancelled" && reason?.trim() ? { reason: reason.trim() } : {}) });
  if (status === "delivered") void import("./paperwork").then((m) => m.maybeSendPacket(ctx.organizationId, id, "delivered"));
  await writeAudit({ action: `load.${status}`, actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, ...meta });
}

/**
 * Sets the load's stage by hand (core manualStage) when the tracker or phone missed a stop, so a
 * load that is really on the road does not stay on "Heading to pickup". Tracking carries on from
 * the new stage. Not for ended loads or ones the driver has not accepted.
 */
export async function setLoadStage(ctx: TenantContext, id: string, stage: LoadManualStage, meta: Meta, now = new Date()): Promise<void> {
  const row = await loadRow(ctx.organizationId, id);
  if (isLoadEnded(row.status)) throw new ValidationError("This load has already ended");
  if (row.status === "invited") throw new ValidationError("The driver has not accepted this load yet");
  const { from, to } = await applyManualStage(row, stage, { actorUserId: ctx.userId, detail: { manual: true } }, now);
  await writeAudit({ action: "load.stage_set", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, metadata: { from, to }, ...meta });
}

/**
 * Deletes the load for good, only when it never started (core canDeleteLoad: nobody accepted it,
 * no position was recorded). A load that ran is the company's history and part of the plan's
 * count: it is archived instead. The month's load count is kept either way (billable_loads).
 */
export async function deleteLoad(ctx: TenantContext, id: string, meta: Meta): Promise<void> {
  const row = await loadRow(ctx.organizationId, id);
  if (!canDeleteLoad({ status: row.status, acceptedAt: row.acceptedAt, hasPosition: row.lastPositionAt !== null }))
    throw new ConflictError(isLoadEnded(row.status) ? "This load already ran, so it can't be deleted. Archive it to take it off your lists." : "This load has started, so it can't be deleted. Cancel it first, then archive it.");
  await getDb()
    .delete(schema.loads)
    .where(and(eq(schema.loads.id, id), eq(schema.loads.organizationId, ctx.organizationId)));
  await writeAudit({ action: "load.deleted", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, metadata: { reference: row.reference }, ...meta });
}

/**
 * Archives a finished load (off the everyday lists, under "Archived", everything kept) or brings
 * it back. It still counts for the plan: archiving never frees a load from the month's count.
 */
export async function setLoadArchived(ctx: TenantContext, id: string, archived: boolean, meta: Meta, now = new Date()): Promise<void> {
  const row = await loadRow(ctx.organizationId, id);
  if (archived && !canArchiveLoad(row)) throw new ConflictError("Only a delivered or cancelled load can be archived");
  if (archived === (row.archivedAt !== null)) return;
  await getDb()
    .update(schema.loads)
    .set({ archivedAt: archived ? now : null, updatedAt: now })
    .where(and(eq(schema.loads.id, id), eq(schema.loads.organizationId, ctx.organizationId)));
  await addEvent(ctx.organizationId, id, archived ? "archived" : "restored", ctx.userId, now);
  await writeAudit({ action: archived ? "load.archived" : "load.restored", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, metadata: { reference: row.reference }, ...meta });
}

/** A new shipper link (replacing any earlier one). Returned once. */
export async function createShipperLink(ctx: TenantContext, id: string, meta: Meta): Promise<{ shipperLink: string }> {
  const row = await loadRow(ctx.organizationId, id);
  if (row.status === "cancelled" || row.status === "declined") throw new ValidationError("This load was not hauled");
  const token = newToken();
  await getDb()
    .update(schema.loads)
    .set({ shipperTokenHash: hashLoadToken(token), updatedAt: new Date() })
    .where(and(eq(schema.loads.id, id), eq(schema.loads.organizationId, ctx.organizationId)));
  await writeAudit({ action: "load.shipper_link_created", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, ...meta });
  return { shipperLink: shipperLink(token) };
}

export async function revokeShipperLink(ctx: TenantContext, id: string, meta: Meta): Promise<void> {
  await loadRow(ctx.organizationId, id);
  await getDb()
    .update(schema.loads)
    .set({ shipperTokenHash: null, updatedAt: new Date() })
    .where(and(eq(schema.loads.id, id), eq(schema.loads.organizationId, ctx.organizationId)));
  await writeAudit({ action: "load.shipper_link_revoked", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: id, ...meta });
}

/** Counts for the list header. */
export async function loadCounts(organizationId: string): Promise<Record<"active" | "ended", number>> {
  const l = schema.loads;
  const [c] = await getDb()
    .select({
      active: sql<number>`count(*) filter (where ${l.status} not in ('delivered','cancelled','declined'))::int`,
      ended: sql<number>`count(*) filter (where ${l.status} in ('delivered','cancelled','declined'))::int`
    })
    .from(l)
    .where(eq(l.organizationId, organizationId));
  return { active: c?.active ?? 0, ended: c?.ended ?? 0 };
}

export { LOAD_STATUSES };

/**
 * How far each load's driver went in the last 24 hours, and for how long they drove:
 * from the vehicle's tracker (vehicle loads) or the driver's phone pings (phone loads).
 * Segments longer than 20 minutes (gaps) or faster than 250 km/h (GPS jumps) don't count.
 */
export async function loadsDrivenLast24h(organizationId: string, loads: Pick<LoadSummaryDto, "id" | "trackingMode" | "vehicle">[], now = new Date()): Promise<Record<string, { distanceM: number; drivingS: number }>> {
  const out: Record<string, { distanceM: number; drivingS: number }> = {};
  const vehicleLoads = loads.filter((l) => l.trackingMode === "vehicle" && l.vehicle);
  const phoneLoads = loads.filter((l) => l.trackingMode === "phone");
  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const sumSql = (src: SQL) => sql`
    with pts as (${src}),
    seg as (
      select k, extract(epoch from (t - pt)) s,
             2 * 6371008.8 * asin(least(1, sqrt(power(sin(radians(lat - plat) / 2), 2) + cos(radians(plat)) * cos(radians(lat)) * power(sin(radians(lon - plon) / 2), 2)))) m,
             spd, pspd
      from pts where pt is not null
    )
    select k, coalesce(sum(m) filter (where s > 0 and s <= 1200 and (m / s) * 3.6 <= 250), 0)::float as m,
           coalesce(sum(s) filter (where s > 0 and s <= 1200 and (coalesce(spd, 0) >= 5 or coalesce(pspd, 0) >= 5)), 0)::float as s
    from seg group by k`;
  if (vehicleLoads.length) {
    const ids = [...new Set(vehicleLoads.map((l) => l.vehicle!.id))];
    const rows = await getDb().execute<{ k: string; m: number; s: number }>(
      sumSql(sql`
        select vehicle_id::text as k, recorded_at t, latitude lat, longitude lon, speed_kph spd,
               lag(recorded_at) over w pt, lag(latitude) over w plat, lag(longitude) over w plon, lag(speed_kph) over w pspd
        from location_history
        where organization_id = ${organizationId} and vehicle_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) and recorded_at > ${since}::timestamptz
        window w as (partition by vehicle_id order by recorded_at)`)
    );
    const byVehicle = new Map(rows.map((r) => [r.k, r]));
    for (const l of vehicleLoads) {
      const r = byVehicle.get(l.vehicle!.id);
      out[l.id] = { distanceM: Math.round(Number(r?.m ?? 0)), drivingS: Math.round(Number(r?.s ?? 0)) };
    }
  }
  if (phoneLoads.length) {
    const rows = await getDb().execute<{ k: string; m: number; s: number }>(
      sumSql(sql`
        select load_id::text as k, recorded_at t, latitude lat, longitude lon, speed_kph spd,
               lag(recorded_at) over w pt, lag(latitude) over w plat, lag(longitude) over w plon, lag(speed_kph) over w pspd
        from load_pings
        where organization_id = ${organizationId} and load_id in (${sql.join(phoneLoads.map((l) => sql`${l.id}::uuid`), sql`, `)}) and recorded_at > ${since}::timestamptz
        window w as (partition by load_id order by recorded_at)`)
    );
    for (const r of rows) out[r.k] = { distanceM: Math.round(Number(r.m)), drivingS: Math.round(Number(r.s)) };
  }
  return out;
}

/**
 * The open load of each driver (by their phone, team loads included, or their truck for a tracker load), the one being driven first:
 * for the live map's driver cards. Keyed by driver id.
 */
export async function openLoadsForDrivers(organizationId: string, drivers: { id: string; phone: string | null; vehicleId: string | null }[], now = new Date()): Promise<Map<string, LoadSummaryDto>> {
  const out = new Map<string, LoadSummaryDto>();
  const phones = drivers.map((d) => d.phone).filter((x): x is string => Boolean(x));
  const vehicles = drivers.map((d) => d.vehicleId).filter((x): x is string => Boolean(x));
  if (!phones.length && !vehicles.length) return out;
  const l = schema.loads;
  const rows = await getDb()
    .select({ l, vehicleName: schema.vehicles.name })
    .from(l)
    .leftJoin(schema.vehicles, and(eq(schema.vehicles.id, l.vehicleId), eq(schema.vehicles.organizationId, l.organizationId)))
    .where(and(eq(l.organizationId, organizationId), notInArray(l.status, ENDED), or(phones.length ? inArray(l.driverPhone, phones) : undefined, phones.length ? inArray(l.coDriverPhone, phones) : undefined, vehicles.length ? inArray(l.vehicleId, vehicles) : undefined)))
    // The load being driven first: under way, then accepted, then waiting; within each the earliest pickup (the same order as the Drivers list).
    .orderBy(sql`(${l.status} in ('at_pickup', 'in_transit', 'at_delivery')) desc`, sql`(${l.status} = 'invited') asc`, sql`coalesce(${l.pickupAppointmentAt}, ${l.createdAt}) asc`, asc(l.createdAt));
  const hits: { driverId: string; row: LoadRow; vehicleName: string | null }[] = [];
  for (const d of drivers) {
    const hit = rows.find((r) => (d.phone && (r.l.driverPhone === d.phone || r.l.coDriverPhone === d.phone)) || (d.vehicleId && r.l.trackingMode === "vehicle" && r.l.vehicleId === d.vehicleId));
    if (hit) hits.push({ driverId: d.id, row: hit.l, vehicleName: hit.vehicleName });
  }
  const dtos = await summarizeLoads(organizationId, hits.map((h) => ({ row: h.row, vehicleName: h.vehicleName })), now);
  hits.forEach((h, i) => out.set(h.driverId, dtos[i]!));
  return out;
}
