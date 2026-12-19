import { assertCanAdd } from "./entitlements";
import type { TenantContext } from "@rio-gps/core";
import { normalizePhone, PHONE_HINT } from "./phone";
import { notifyDriverRequest, notifyVehicleAssigned, releaseDriverFromCompany } from "./driver-links";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { appState, type DriverAppState } from "./driver-app";
import { ConflictError, NotFoundError } from "./errors";
import { getPlatformSettings } from "./platform-settings";
import { likePattern, PAGE_SIZES } from "./fleet-list";
import { summarizeLoads, type LoadSummaryDto } from "./loads";
import { driverDocuments } from "./paperwork";
import { offlineThresholdSeconds } from "./env";
import { DEFAULT_MAX_FIX_AGE_SECONDS, DRIVING_KPH, NO_SIGNAL_SECONDS, isSilent } from "@rio-gps/core/freshness";
import { DRIVER_FRESH_MS, DRIVER_MOVING_KPH } from "@rio-gps/core/driver-status";
import { vehicleLiveState } from "@rio-gps/core/vehicle-status";
import { optionalDateOnly } from "./date-input";

/**
 * Drivers and the vehicle each one drives now. One driver per vehicle at a time:
 * assigning a vehicle that already has a driver moves that vehicle to the new driver.
 * Every query is scoped to ctx.organizationId; foreign ids behave like missing ones.
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional();

export const DriverInputSchema = z.object({
  name: z.string().trim().min(1, "Enter the driver's name").max(120),
  phone: z
    .string()
    .trim()
    .max(40)
    .transform((s, c) => {
      if (s === "") return null;
      const p = normalizePhone(s);
      if (!p) {
        c.addIssue({ code: z.ZodIssueCode.custom, message: PHONE_HINT });
        return z.NEVER;
      }
      return p;
    })
    .nullable()
    .optional(),
  email: z
    .string()
    .trim()
    .max(200)
    .transform((s) => (s === "" ? null : s))
    .pipe(z.string().email("Enter an email like name@company.com").nullable())
    .nullable()
    .optional(),
  licenseNumber: optionalText(60),
  licenseExpiresOn: optionalDateOnly().nullable().optional(),
  vehicleId: z
    .string()
    .transform((s) => (s === "" ? null : s))
    .pipe(z.string().uuid().nullable())
    .nullable()
    .optional(),
  status: z.enum(["active", "inactive"]).optional(),
  notes: optionalText(2000)
});
export const DriverPatchSchema = DriverInputSchema.partial();
export type DriverInput = z.infer<typeof DriverInputSchema>;

export const DRIVER_FILTERS = ["all", "active", "driving", "assigned", "unassigned", "license", "inactive", "sharing", "location_off", "pending", "no_app", "no_load"] as const;
export const DriverListQuery = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => (PAGE_SIZES as readonly number[]).includes(n))
    .default(25),
  search: z.string().trim().max(100).default(""),
  /** "driving": drivers on the road first, then with a vehicle, then the rest (the default). */
  sort: z.enum(["driving", "name", "vehicle", "license", "updated"]).default("driving"),
  direction: z.enum(["asc", "desc"]).default("asc"),
  // Active drivers by default (A09); "all" adds the inactive ones.
  state: z.enum(DRIVER_FILTERS).default("active")
});
export type DriverListQuery = z.infer<typeof DriverListQuery>;

export interface DriverRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  licenseNumber: string | null;
  licenseExpiresOn: string | null;
  status: "active" | "inactive";
  /** Set when the driver has a picture: its version, for GET /api/drivers/{id}/photo?v={photoVersion}. */
  photoVersion: number | null;
  notes: string | null;
  assignedAt: string | null;
  vehicle: {
    id: string;
    name: string;
    type: string;
    licensePlate: string | null;
    deviceId: string | null;
    moving: boolean;
    speedKph: number | null;
    lastSeenAt: string | null;
    /**
     * The truck's tracker while it reports (the Vehicles rule, vehicleLiveState): the driver's status
     * comes from it before the phone. Null with no tracker, or when the tracker is silent.
     */
    live: { moving: boolean; at: string } | null;
  } | null;
  /** Driver-first: has the driver accepted this company? */
  link: { state: "pending" | "active" | "declined" | "left"; at: string | null };
  /**
   * The load this driver is on (by phone or truck), with route, ETA and how far along it is. Only a
   * load the driver accepted (or that follows the truck): a load still waiting for the driver's yes
   * is `request`, so the Drivers list never says "driving PO-4470" while Loads says "Waiting for driver".
   */
  load: LoadSummaryDto | null;
  /** The newest load sent to this driver's phone and not accepted yet ("Request sent"). */
  request: { id: string; reference: string; sentAt: string | null } | null;
  /**
   * Where the driver is: the truck's tracker when it reports (most accurate), otherwise the
   * phone. `phoneOff` marks a driver whose phone location is off while the truck still reports.
   */
  where: { latitude: number; longitude: number; at: string; source: "tracker" | "phone"; phoneOff: boolean } | null;
  /** The RIO GPS app on the driver's phone (always on while signed in). */
  app: { state: DriverAppState; permission: string | null; platform: string | null; batteryPct: number | null; charging: boolean | null; lastReportAt: string | null; phoneDeviceId: string | null; speedKph: number | null; inviteSentAt: string | null; locationAskedAt: string | null; canNotify: boolean };
}

/** The pending load request column (json from Postgres) as the API sends it. */
function requestOf(v: unknown): DriverRow["request"] {
  const j = (typeof v === "string" ? (JSON.parse(v) as unknown) : v) as { id?: unknown; reference?: unknown; sentAt?: unknown } | null;
  if (!j || !j.id) return null;
  return { id: String(j.id), reference: String(j.reference ?? ""), sentAt: j.sentAt ? new Date(String(j.sentAt)).toISOString() : null };
}

/** Licence expiring within 30 days (or already expired). */
const licenseSoon = sql`(d.license_expires_on is not null and d.license_expires_on <= (now() at time zone 'utc')::date + 30)`;

/**
 * The truck's tracker as the Vehicles page sees it (core vehicleLiveState), only while it still
 * reports: moving or not, and since when its newest position holds.
 */
export function truckLive(
  r: { v_dstatus?: unknown; v_last_seen?: unknown; v_seen?: unknown; v_speed?: unknown; v_ignition?: unknown; v_power?: unknown; v_type?: unknown },
  nowMs: number,
  offlineSeconds: number
): { moving: boolean; at: string } | null {
  if (r.v_dstatus !== "active" || !r.v_last_seen) return null;
  const lastSeenAt = new Date(r.v_last_seen as string);
  const fix = r.v_seen ? { recordedAt: new Date(r.v_seen as string), speedKph: r.v_speed == null ? null : Number(r.v_speed), ignition: r.v_ignition == null ? null : Boolean(r.v_ignition) } : null;
  if (isSilent(lastSeenAt, fix, nowMs, offlineSeconds)) return null;
  const power = r.v_power == null ? null : Number(r.v_power);
  const state = vehicleLiveState({ towed: r.v_type === "trailer", lastSeenAt, fix, powerV: Number.isFinite(power) ? power : null }, nowMs, offlineSeconds);
  return { moving: state === "moving", at: (fix?.recordedAt ?? lastSeenAt).toISOString() };
}

export async function listDriversPage(organizationId: string, q: DriverListQuery, opts: { id?: string } = {}) {
  const db = getDb();
  const offlineSeconds = offlineThresholdSeconds();
  const staleMin = (await getPlatformSettings()).driverStaleMinutes;
  const search = q.search
    ? sql` and (d.name ilike ${likePattern(q.search)} or coalesce(d.phone, '') ilike ${likePattern(q.search)} or coalesce(d.email, '') ilike ${likePattern(q.search)} or coalesce(d.license_number, '') ilike ${likePattern(q.search)} or coalesce(v.name, '') ilike ${likePattern(q.search)})`
    : sql``;
  const base = sql`
    from drivers d
    left join vehicles v on v.id = d.vehicle_id and v.organization_id = d.organization_id
    -- The truck's device: a tracker always wins over a phone on the same vehicle (as on Vehicles),
    -- and one row per driver even when a vehicle has two devices.
    left join lateral (
      select gd.id, gd.kind, gd.status, gd.last_seen_at from device_assignments da
      join gps_devices gd on gd.id = da.device_id and gd.organization_id = d.organization_id
      where da.vehicle_id = v.id and da.organization_id = d.organization_id and da.unassigned_at is null
      order by (gd.kind = 'tracker') desc, gd.last_seen_at desc nulls last
      limit 1
    ) a on true
    left join current_locations cl on cl.device_id = a.id
    left join driver_app_status s on s.driver_id = d.id
    left join current_locations pl on pl.device_id = d.phone_device_id
    where d.organization_id = ${organizationId}${search}${opts.id ? sql` and d.id = ${opts.id}` : sql``}`;
  // "Driving" with the rows' own rule (core driverStatus): the truck's tracker while it reports
  // (truckLive / vehicleLiveState: silent 15 min after driving, 4 h 30 parked), otherwise the phone.
  const offSec = offlineThresholdSeconds();
  const trackerLive = sql`(a.kind = 'tracker' and a.status = 'active' and a.last_seen_at is not null
    and a.last_seen_at > now() - make_interval(secs => case when coalesce(cl.speed_kph, 0) >= ${DRIVING_KPH} then ${NO_SIGNAL_SECONDS}::int else ${offSec}::int end))`;
  const trackerMoving = sql`(${trackerLive} and coalesce(cl.speed_kph, 0) >= ${DRIVING_KPH} and cl.recorded_at > now() - make_interval(secs => ${DEFAULT_MAX_FIX_AGE_SECONDS}))`;
  const phoneMoving = sql`(s.signed_in and coalesce(s.permission, '') <> 'off' and s.location_enabled is not false and s.last_report_at > now() - make_interval(mins => ${staleMin}) and coalesce(pl.speed_kph, 0) >= ${DRIVER_MOVING_KPH} and pl.recorded_at > now() - make_interval(secs => ${DRIVER_FRESH_MS / 1000}))`;
  const drivingNow = sql`(${trackerMoving} or (not ${trackerLive} and ${phoneMoving}))`;
  const filters: Record<(typeof DRIVER_FILTERS)[number], SQL> = {
    all: sql`true`,
    active: sql`d.status = 'active'`,
    driving: sql`d.status = 'active' and ${drivingNow}`,
    assigned: sql`d.status = 'active' and d.vehicle_id is not null`,
    unassigned: sql`d.status = 'active' and d.vehicle_id is null`,
    license: licenseSoon,
    inactive: sql`d.status = 'inactive'`,
    sharing: sql`d.status = 'active' and s.signed_in and coalesce(s.permission, '') <> 'off' and s.location_enabled is not false and s.last_report_at > now() - make_interval(mins => ${staleMin})`,
    location_off: sql`d.status = 'active' and s.signed_in and (s.permission = 'off' or s.location_enabled = false)`,
    pending: sql`d.status = 'active' and d.app_link <> 'active'`,
    no_app: sql`d.status = 'active' and d.app_link = 'active' and (s.driver_id is null or not s.signed_in)`,
    no_load: sql`d.status = 'active' and not exists (select 1 from loads l
                where l.organization_id = d.organization_id and l.status not in ('delivered', 'cancelled', 'declined')
                  and ((d.phone is not null and (l.driver_phone = d.phone or l.co_driver_phone = d.phone)) or (d.vehicle_id is not null and l.vehicle_id = d.vehicle_id)))`
  };
  const dir = q.direction === "desc" ? sql`desc` : sql`asc`;
  const order = {
    driving: sql`${drivingNow} desc, (d.vehicle_id is null) asc, lower(d.name) ${dir}`,
    name: sql`lower(d.name) ${dir}`,
    vehicle: sql`lower(v.name) ${dir} nulls last`,
    license: sql`d.license_expires_on ${dir} nulls last`,
    updated: sql`d.updated_at ${dir}`
  }[q.sort];
  const [rows, counts] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      select d.*, v.name as v_name, v.type as v_type, v.license_plate as v_plate, a.id as v_device,
             a.kind as v_kind, a.status as v_dstatus, a.last_seen_at as v_last_seen,
             cl.speed_kph as v_speed, cl.recorded_at as v_seen, cl.latitude as v_lat, cl.longitude as v_lon,
             cl.ignition as v_ignition, cl.raw_payload->>'externalPowerV' as v_power,
             pl.latitude as p_lat, pl.longitude as p_lon, pl.recorded_at as p_seen,
             s.signed_in as s_signed_in, s.permission as s_permission, s.platform as s_platform, s.location_enabled as s_loc, s.battery_pct as s_battery, s.charging as s_charging, s.last_report_at as s_report,
             pl.speed_kph as p_speed,
             (select max(i.created_at) from driver_invites i where i.driver_id = d.id) as s_invited,
             s.location_asked_at as s_asked,
             exists (select 1 from driver_app_sessions x where x.driver_id = d.id and x.revoked_at is null and x.push_token is not null) as s_notify,
             (select l.id from loads l
                where l.organization_id = d.organization_id and l.status not in ('invited', 'delivered', 'cancelled', 'declined')
                  and ((d.phone is not null and (l.driver_phone = d.phone or l.co_driver_phone = d.phone)) or (d.vehicle_id is not null and l.vehicle_id = d.vehicle_id))
                -- The load being driven: one under way first, then the earliest pickup (the newest-made load is often the next one, not this one).
                order by (l.status in ('at_pickup', 'in_transit', 'at_delivery')) desc, coalesce(l.pickup_appointment_at, l.created_at) asc, l.created_at asc limit 1) as l_load,
             (select json_build_object('id', l.id, 'reference', l.reference, 'sentAt', coalesce(l.invite_sent_at, l.created_at)) from loads l
                where l.organization_id = d.organization_id and l.status = 'invited'
                  and l.tracking_mode = 'phone' and l.accepted_at is null
                  and d.phone is not null and l.driver_phone = d.phone
                order by l.created_at desc limit 1) as l_request,
             count(*) over() as total
      ${base} and ${filters[q.state]}
      order by d.status asc, ${order}, d.id
      limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`),
    db.execute<Record<string, number>>(sql`
      select count(*)::int as all,
        count(*) filter (where ${filters.active})::int as active,
        count(*) filter (where ${filters.driving})::int as driving,
        count(*) filter (where ${filters.assigned})::int as assigned,
        count(*) filter (where ${filters.unassigned})::int as unassigned,
        count(*) filter (where ${filters.license})::int as license,
        count(*) filter (where ${filters.inactive})::int as inactive,
        count(*) filter (where ${filters.sharing})::int as sharing,
        count(*) filter (where ${filters.location_off})::int as location_off,
        count(*) filter (where ${filters.pending})::int as pending,
        count(*) filter (where ${filters.no_app})::int as no_app,
        count(*) filter (where ${filters.no_load})::int as no_load
      ${base}`)
  ]);
  const now = Date.now();
  const loadIds = [...new Set(rows.map((r) => r.l_load as string | null).filter((x): x is string => Boolean(x)))];
  const loadRows = loadIds.length
    ? await db
        .select({ l: schema.loads, vehicleName: schema.vehicles.name })
        .from(schema.loads)
        .leftJoin(schema.vehicles, and(eq(schema.vehicles.id, schema.loads.vehicleId), eq(schema.vehicles.organizationId, schema.loads.organizationId)))
        .where(and(eq(schema.loads.organizationId, organizationId), inArray(schema.loads.id, loadIds)))
    : [];
  const loadDtos = await summarizeLoads(organizationId, loadRows.map((x) => ({ row: x.l, vehicleName: x.vehicleName })), new Date(now));
  const loadsById = new Map(loadDtos.map((x) => [x.id, x]));
  return {
    items: rows.map((r): DriverRow => {
      const seen = r.v_seen ? new Date(r.v_seen as string) : null;
      const phoneSeen = r.p_seen ? new Date(r.p_seen as string) : null;
      const app = appState(r.s_signed_in == null ? null : { signedIn: Boolean(r.s_signed_in), permission: (r.s_permission as string | null) ?? null, locationEnabled: r.s_loc == null ? null : Boolean(r.s_loc), lastReportAt: r.s_report ? new Date(r.s_report as string) : null }, now, staleMin * 60_000);
      const isTracker = r.v_kind === "tracker";
      const truck = isTracker ? truckLive(r, now, offlineSeconds) : null;
      // The truck's tracker wins while it reports (or reported in the last 30 minutes); otherwise the newer of the two.
      const trackerFresh = Boolean(seen && r.v_lat != null && (truck || now - seen.getTime() < 30 * 60_000));
      const useTracker = isTracker && r.v_lat != null && seen && (trackerFresh || !phoneSeen || seen >= phoneSeen);
      const where: DriverRow["where"] =
        useTracker && seen
          ? { latitude: Number(r.v_lat), longitude: Number(r.v_lon), at: seen.toISOString(), source: "tracker", phoneOff: app === "location_off" }
          : phoneSeen && r.p_lat != null
            ? { latitude: Number(r.p_lat), longitude: Number(r.p_lon), at: phoneSeen.toISOString(), source: "phone", phoneOff: app === "location_off" }
            : null;
      return {
        id: String(r.id),
        name: String(r.name),
        phone: (r.phone as string | null) ?? null,
        email: (r.email as string | null) ?? null,
        licenseNumber: (r.license_number as string | null) ?? null,
        licenseExpiresOn: r.license_expires_on ? String(r.license_expires_on).slice(0, 10) : null,
        status: r.status as "active" | "inactive",
        photoVersion: r.photo_key && r.photo_updated_at ? new Date(r.photo_updated_at as string).getTime() : null,
        notes: (r.notes as string | null) ?? null,
        assignedAt: r.assigned_at ? new Date(r.assigned_at as string).toISOString() : null,
        link: { state: (r.app_link as DriverRow["link"]["state"]) ?? "active", at: r.app_link_at ? new Date(r.app_link_at as string).toISOString() : null },
        load: r.l_load ? (loadsById.get(String(r.l_load)) ?? null) : null,
        request: requestOf(r.l_request),
        where,
        vehicle: r.vehicle_id
          ? {
              id: String(r.vehicle_id),
              name: String(r.v_name),
              type: String(r.v_type ?? "truck"),
              licensePlate: (r.v_plate as string | null) ?? null,
              deviceId: (r.v_device as string | null) ?? null,
              speedKph: r.v_speed == null ? null : Number(r.v_speed),
              lastSeenAt: seen ? seen.toISOString() : null,
              moving: Boolean(seen && now - seen.getTime() < 10 * 60_000 && Number(r.v_speed ?? 0) >= 5),
              live: truck
            }
          : null,
        app: {
          state: app,
          permission: (r.s_permission as string | null) ?? null,
          platform: (r.s_platform as string | null) ?? null,
          batteryPct: r.s_battery == null ? null : Number(r.s_battery),
          charging: r.s_charging == null ? null : Boolean(r.s_charging),
          lastReportAt: r.s_report ? new Date(r.s_report as string).toISOString() : null,
          phoneDeviceId: (r.phone_device_id as string | null) ?? null,
          speedKph: r.p_speed == null ? null : Number(r.p_speed),
          inviteSentAt: r.s_invited ? new Date(r.s_invited as string).toISOString() : null,
          locationAskedAt: r.s_asked ? new Date(r.s_asked as string).toISOString() : null,
          canNotify: Boolean(r.s_notify)
        }
      };
    }),
    total: Number(rows[0]?.total ?? 0),
    page: q.page,
    pageSize: q.pageSize,
    counts: (counts[0] ?? { all: 0, active: 0, driving: 0, assigned: 0, unassigned: 0, license: 0, inactive: 0, sharing: 0, location_off: 0, pending: 0, no_app: 0, no_load: 0 }) as Record<(typeof DRIVER_FILTERS)[number], number>
  };
}

/** The active driver of each vehicle (for lists, the map and vehicle details). */
export async function driversByVehicle(organizationId: string): Promise<Map<string, { id: string; name: string; phone: string | null }>> {
  const rows = await getDb()
    .select({ id: schema.drivers.id, name: schema.drivers.name, phone: schema.drivers.phone, vehicleId: schema.drivers.vehicleId })
    .from(schema.drivers)
    .where(and(eq(schema.drivers.organizationId, organizationId), eq(schema.drivers.status, "active")));
  const m = new Map<string, { id: string; name: string; phone: string | null }>();
  for (const r of rows) if (r.vehicleId) m.set(r.vehicleId, { id: r.id, name: r.name, phone: r.phone });
  return m;
}

type Meta = { ipAddress: string | null; userAgent: string | null };
type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** Checks the vehicle belongs to the organization and frees it from any other driver. */
async function takeVehicle(tx: Tx, organizationId: string, vehicleId: string, driverId: string | null) {
  const [v] = await tx
    .select({ id: schema.vehicles.id })
    .from(schema.vehicles)
    .where(and(eq(schema.vehicles.id, vehicleId), eq(schema.vehicles.organizationId, organizationId)));
  if (!v) throw new NotFoundError("Vehicle not found");
  await tx
    .update(schema.drivers)
    .set({ vehicleId: null, assignedAt: null, updatedAt: new Date() })
    .where(and(eq(schema.drivers.organizationId, organizationId), eq(schema.drivers.vehicleId, vehicleId), ...(driverId ? [ne(schema.drivers.id, driverId)] : [])));
}


/**
 * Keeps driver_assignments in step with drivers.vehicle_id: closes the driver's open
 * row (and any other driver's open row on the new vehicle), then opens a new one.
 */
async function recordAssignment(tx: Tx, organizationId: string, driverId: string, vehicleId: string | null, at: Date) {
  await tx
    .update(schema.driverAssignments)
    .set({ unassignedAt: at })
    .where(
      and(
        eq(schema.driverAssignments.organizationId, organizationId),
        eq(schema.driverAssignments.driverId, driverId),
        isNull(schema.driverAssignments.unassignedAt),
        ...(vehicleId ? [ne(schema.driverAssignments.vehicleId, vehicleId)] : [])
      )
    );
  if (!vehicleId) return;
  await tx
    .update(schema.driverAssignments)
    .set({ unassignedAt: at })
    .where(
      and(
        eq(schema.driverAssignments.organizationId, organizationId),
        eq(schema.driverAssignments.vehicleId, vehicleId),
        isNull(schema.driverAssignments.unassignedAt),
        ne(schema.driverAssignments.driverId, driverId)
      )
    );
  const [open] = await tx
    .select({ id: schema.driverAssignments.id })
    .from(schema.driverAssignments)
    .where(and(eq(schema.driverAssignments.driverId, driverId), eq(schema.driverAssignments.vehicleId, vehicleId), isNull(schema.driverAssignments.unassignedAt)));
  if (!open) await tx.insert(schema.driverAssignments).values({ organizationId, driverId, vehicleId, assignedAt: at });
}

export interface AssignmentRow {
  id: string;
  driver: { id: string; name: string; status: "active" | "inactive" };
  vehicle: { id: string; name: string; type: string; licensePlate: string | null };
  assignedAt: string;
  unassignedAt: string | null;
  /** Distance the vehicle's trackers recorded on the days of this assignment (whole days, so approximate at the edges). */
  distanceM: number;
}

/** Assignment history for one driver or one vehicle, newest first. */
export async function assignmentHistory(organizationId: string, by: { driverId: string } | { vehicleId: string }, limit = 20): Promise<AssignmentRow[]> {
  const where = "driverId" in by ? sql`h.driver_id = ${by.driverId}` : sql`h.vehicle_id = ${by.vehicleId}`;
  const rows = await getDb().execute<Record<string, unknown>>(sql`
    select h.id, h.assigned_at, h.unassigned_at,
           d.id as d_id, d.name as d_name, d.status as d_status,
           v.id as v_id, v.name as v_name, v.type as v_type, v.license_plate as v_plate,
           coalesce((
             select sum(s.distance_m) from device_assignments a
             join device_daily_stats s on s.device_id = a.device_id and s.organization_id = ${organizationId}
             where a.vehicle_id = h.vehicle_id and a.organization_id = ${organizationId}
               and s.day >= h.assigned_at::date and s.day <= coalesce(h.unassigned_at, now())::date
               and s.day >= a.assigned_at::date and s.day <= coalesce(a.unassigned_at, now())::date
           ), 0)::bigint as distance_m
    from driver_assignments h
    join drivers d on d.id = h.driver_id and d.organization_id = ${organizationId}
    join vehicles v on v.id = h.vehicle_id and v.organization_id = ${organizationId}
    where h.organization_id = ${organizationId} and ${where}
    order by h.assigned_at desc
    limit ${limit}`);
  return rows.map((r) => ({
    id: String(r.id),
    driver: { id: String(r.d_id), name: String(r.d_name), status: r.d_status as "active" | "inactive" },
    vehicle: { id: String(r.v_id), name: String(r.v_name), type: String(r.v_type ?? "truck"), licensePlate: (r.v_plate as string | null) ?? null },
    assignedAt: new Date(r.assigned_at as string).toISOString(),
    unassignedAt: r.unassigned_at ? new Date(r.unassigned_at as string).toISOString() : null,
    distanceM: Number(r.distance_m ?? 0)
  }));
}

export async function createDriver(ctx: TenantContext, input: DriverInput, meta: Meta) {
  const d = await getDb().transaction(async (tx) => {
    if ((input.status ?? "active") === "active") await assertCanAdd(ctx.organizationId, "drivers", tx);
    if (input.vehicleId) await takeVehicle(tx, ctx.organizationId, input.vehicleId, null);
    const [row] = await tx
      .insert(schema.drivers)
      .values({
        organizationId: ctx.organizationId,
        name: input.name,
        phone: input.phone ?? null,
        email: input.email ?? null,
        licenseNumber: input.licenseNumber ?? null,
        licenseExpiresOn: input.licenseExpiresOn ?? null,
        vehicleId: input.vehicleId ?? null,
        assignedAt: input.vehicleId ? new Date() : null,
        status: input.status ?? "active",
        notes: input.notes ?? null,
        // Driver-first: with a phone number the driver has to accept before the company sees them.
        appLink: input.phone ? "pending" : "active",
        appLinkAt: new Date()
      })
      .returning();
    if (row!.vehicleId) await recordAssignment(tx, ctx.organizationId, row!.id, row!.vehicleId, row!.assignedAt ?? new Date());
    return row!;
  });
  await writeAudit({ action: "driver.created", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: d.id, metadata: { name: d.name }, ...meta });
  if (d.appLink === "pending") await notifyDriverRequest(ctx.organizationId, d.phone);
  return d;
}

export async function updateDriver(ctx: TenantContext, id: string, patch: Partial<DriverInput>, meta: Meta) {
  const { gotVehicle, ...d } = await getDb().transaction(async (tx) => {
    const [cur] = await tx
      .select()
      .from(schema.drivers)
      .where(and(eq(schema.drivers.id, id), eq(schema.drivers.organizationId, ctx.organizationId)))
      .for("update");
    if (!cur) throw new NotFoundError("Driver not found");
    const vehicleChanged = patch.vehicleId !== undefined && patch.vehicleId !== cur.vehicleId;
    if (vehicleChanged && patch.vehicleId) await takeVehicle(tx, ctx.organizationId, patch.vehicleId, id);
    // An inactive driver drives nothing.
    const deactivating = patch.status === "inactive";
    // A new number is a new person to ask.
    const phoneChanged = patch.phone !== undefined && patch.phone !== null && patch.phone !== cur.phone;
    const [row] = await tx
      .update(schema.drivers)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
        ...(phoneChanged ? { appLink: "pending", appLinkAt: new Date() } : {}),
        ...(patch.email !== undefined ? { email: patch.email } : {}),
        ...(patch.licenseNumber !== undefined ? { licenseNumber: patch.licenseNumber } : {}),
        ...(patch.licenseExpiresOn !== undefined ? { licenseExpiresOn: patch.licenseExpiresOn } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(deactivating ? { vehicleId: null, assignedAt: null } : vehicleChanged ? { vehicleId: patch.vehicleId ?? null, assignedAt: patch.vehicleId ? new Date() : null } : {}),
        updatedAt: new Date()
      })
      .where(eq(schema.drivers.id, id))
      .returning();
    if (deactivating || vehicleChanged) await recordAssignment(tx, ctx.organizationId, id, row!.vehicleId, new Date());
    return { ...row!, gotVehicle: vehicleChanged && !deactivating && Boolean(row!.vehicleId) };
  });
  await writeAudit({ action: "driver.updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: id, metadata: { fields: Object.keys(patch) }, ...meta });
  if (patch.phone && d.appLink === "pending") await notifyDriverRequest(ctx.organizationId, d.phone);
  // A new truck: the driver's app shows it on Today and the phone says so.
  if (gotVehicle && d.vehicleId) await notifyVehicleAssigned(ctx.organizationId, id, d.vehicleId);
  // An inactive driver can't use the driver app: sharing stops on every phone.
  // The driver keeps their own account: their phone moves to another company or their own account.
  if (patch.status === "inactive") await releaseDriverFromCompany(ctx.organizationId, id);
  return d;
}

export async function deleteDriver(ctx: TenantContext, id: string, meta: Meta) {
  // Their miles record (office changes, closed periods) is a pay record: keep it, archive instead.
  const [kept] = await getDb().execute<{ n: number }>(sql`
    select (select count(*) from driver_mile_adjustments where organization_id = ${ctx.organizationId} and driver_id = ${id})
         + (select count(*) from driver_mile_periods where organization_id = ${ctx.organizationId} and driver_id = ${id}) as n`);
  if (Number(kept?.n ?? 0) > 0) throw new ConflictError("This driver has a miles record (changes or closed periods). Archive the driver instead, so the record is kept.");
  await releaseDriverFromCompany(ctx.organizationId, id);
  const [d] = await getDb()
    .delete(schema.drivers)
    .where(and(eq(schema.drivers.id, id), eq(schema.drivers.organizationId, ctx.organizationId)))
    .returning({ id: schema.drivers.id, name: schema.drivers.name, phoneDeviceId: schema.drivers.phoneDeviceId });
  if (!d) throw new NotFoundError("Driver not found");
  // Their phone stops being a device (its history stays with the company).
  if (d.phoneDeviceId) {
    await getDb().update(schema.deviceAssignments).set({ unassignedAt: new Date() }).where(and(eq(schema.deviceAssignments.deviceId, d.phoneDeviceId), isNull(schema.deviceAssignments.unassignedAt)));
    await getDb().update(schema.gpsDevices).set({ status: "retired", updatedAt: new Date() }).where(eq(schema.gpsDevices.id, d.phoneDeviceId));
  }
  await writeAudit({ action: "driver.deleted", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: id, metadata: { name: d.name }, ...meta });
}


export interface DriverRecord {
  history: AssignmentRow[];
  /** Last 7 days on the vehicles this driver drove (only the days they were assigned). */
  week: { distanceM: number; drivingS: number; trips: number; speeding: number };
  /** The driver's latest loads with this company (A42), newest first. */
  loads: LoadSummaryDto[];
  /** How many loads the driver has with this company in all (the list above may be the newest few). */
  loadsTotal: number;
  /** The newest paperwork the driver sent (A42). */
  documents: Awaited<ReturnType<typeof driverDocuments>>;
}

/** A driver's record: vehicle history and the last 7 days, for the side panel on Drivers. */
export async function driverRecord(organizationId: string, driverId: string, now = new Date(), opts: { loads?: number; documents?: number } = {}): Promise<DriverRecord> {
  const [history, stats, speeding] = await Promise.all([
    assignmentHistory(organizationId, { driverId }, 20),
    getDb().execute<{ distance_m: number; driving_s: number; trips: number }>(sql`
      select coalesce(sum(s.distance_m), 0)::bigint as distance_m, coalesce(sum(s.driving_s), 0)::bigint as driving_s, coalesce(sum(s.trips), 0)::int as trips
      from driver_assignments h
      join device_assignments a on a.vehicle_id = h.vehicle_id and a.organization_id = ${organizationId}
      join device_daily_stats s on s.device_id = a.device_id and s.organization_id = ${organizationId}
      where h.organization_id = ${organizationId} and h.driver_id = ${driverId}
        and s.day > (${now.toISOString()}::timestamptz)::date - 7
        and s.day >= h.assigned_at::date and s.day <= coalesce(h.unassigned_at, now())::date
        and s.day >= a.assigned_at::date and s.day <= coalesce(a.unassigned_at, now())::date`),
    getDb().execute<{ n: number }>(sql`
      select count(*)::int as n from alert_events e
      join driver_assignments h on h.vehicle_id = e.vehicle_id and h.organization_id = ${organizationId} and h.driver_id = ${driverId}
        and e.occurred_at >= h.assigned_at and e.occurred_at < coalesce(h.unassigned_at, 'infinity')
      where e.organization_id = ${organizationId} and e.type = 'speeding' and e.occurred_at > ${now.toISOString()}::timestamptz - interval '7 days'`)
  ]);
  const st = stats[0];
  const [me] = await getDb().select({ phone: schema.drivers.phone, vehicleId: schema.drivers.vehicleId }).from(schema.drivers).where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, organizationId)));
  // The driver's loads: by their phone (team loads too), and truck loads made without a phone number for the truck they drive.
  const mine = me ? or(me.phone ? eq(schema.loads.driverPhone, me.phone) : undefined, me.phone ? eq(schema.loads.coDriverPhone, me.phone) : undefined, me.vehicleId ? and(eq(schema.loads.trackingMode, "vehicle"), eq(schema.loads.vehicleId, me.vehicleId), isNull(schema.loads.driverPhone)) : undefined) : undefined;
  const loadRows = mine && (opts.loads ?? 12) > 0
    ? await getDb()
        .select({ l: schema.loads, vehicleName: schema.vehicles.name })
        .from(schema.loads)
        .leftJoin(schema.vehicles, eq(schema.vehicles.id, schema.loads.vehicleId))
        .where(and(eq(schema.loads.organizationId, organizationId), mine))
        .orderBy(sql`${schema.loads.createdAt} desc`)
        .limit(opts.loads ?? 12)
    : [];
  const countLoads = async () => {
    if (!mine || (opts.loads ?? 12) <= 0) return 0;
    const [c] = await getDb().select({ n: sql<number>`count(*)::int` }).from(schema.loads).where(and(eq(schema.loads.organizationId, organizationId), mine));
    return Number(c?.n ?? 0);
  };
  const [loads, documents, loadsTotal] = await Promise.all([summarizeLoads(organizationId, loadRows.map((x) => ({ row: x.l, vehicleName: x.vehicleName })), now), driverDocuments(organizationId, driverId, opts.documents ?? 12), countLoads()]);
  return { history, loads, loadsTotal, documents, week: { distanceM: Number(st?.distance_m ?? 0), drivingS: Number(st?.driving_s ?? 0), trips: Number(st?.trips ?? 0), speeding: Number(speeding[0]?.n ?? 0) } };
}
