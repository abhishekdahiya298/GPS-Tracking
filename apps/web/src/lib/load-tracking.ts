import { estimateLoadEta, etaPositionFresh, isLoadEnded, isLoadTracking, LOAD_STALE_MINUTES, advanceRoute, orderedStops, type LoadEventType, type LoadStatus } from "@rio-gps/core/loads";
import { deadlineStops, deliveryDeadline, pickupDeadline } from "./load-deadlines";
import { appointmentStatus, shouldAlertAppointment, stopAtIndex, type AppointmentStatus } from "@rio-gps/core/appointments";
import { stopZone } from "@rio-gps/core/stop-time";
import type { LoadAlertType } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { deliver, type FiredEvent } from "./alerts";
import { logger } from "./logger";
import { laterPhoneLoads } from "./phone-load-turns";

/**
 * What happens when a load gets new positions, from either source:
 * - the driver's phone (driver link / app), via recordDriverPositions in load-public.ts
 * - one of the organization's own trackers (vehicle mode), via the GPS ingest webhook
 *
 * Positions move the status forward (nextLoadStatus), update the "last position", clear a
 * "no signal" alert, and raise alerts for arrivals and automatic delivery. A periodic check
 * (runLoadChecks) raises "running late" and "no signal" once each.
 */
type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type LoadRow = typeof schema.loads.$inferSelect;

export interface LoadPoint {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  speedKph: number | null;
  at: Date;
}

export interface AppliedPositions {
  status: LoadStatus;
  events: { stopIndex?: number; type: LoadEventType; at: Date; latitude: number; longitude: number }[];
}

/**
 * Applies positions (oldest first, already stored or not needed to be stored) to a load row that
 * the caller has locked FOR UPDATE inside `tx`. Only positions newer than the load's last
 * position count. Writes the load row and its timeline events; returns what changed.
 */
export async function applyLoadPositions(tx: Tx, l: LoadRow, points: LoadPoint[], now = new Date()): Promise<AppliedPositions> {
  const lastAt = l.lastPositionAt?.getTime() ?? 0;
  // A tracker uploading its buffer can send positions from before the load existed: they don't move
  // it (bugs-edge E-07). Two minutes of slack for phone clocks.
  const notBefore = l.createdAt.getTime() - LOAD_CLOCK_SLACK_MS;
  let status = l.status;
  const events: AppliedPositions["events"] = [];
  const pickup = { latitude: l.pickupLat, longitude: l.pickupLon, radiusM: l.pickupRadiusM };
  const delivery = { latitude: l.deliveryLat, longitude: l.deliveryLon, radiusM: l.deliveryRadiusM };
  let index = l.stopIndex;
  const stops = orderedStops(pickup, l.intermediateStops, delivery);
  let newest: LoadPoint | null = null;
  let arrivedFinalAt: Date | null = null;
  let endedAt: Date | null = null;
  for (const p of points) {
    if (p.at.getTime() <= lastAt || p.at.getTime() < notBefore) continue;
    newest = p;
    const step = advanceRoute(status, index, p, stops);
    for (const type of step.events) events.push({ stopIndex: type.startsWith("departed") ? index : step.index, type, at: p.at, latitude: p.latitude, longitude: p.longitude });
    // On time or late is judged at the arrival at the final delivery, by the position's own time (E-04).
    if (step.events.includes("arrived_delivery") && step.index === stops.length - 1) arrivedFinalAt = p.at;
    index = step.index;
    status = step.status;
    if (isLoadEnded(status)) {
      // Ended by this position: at its time, not when the server got it (a backlog can be hours late).
      endedAt = p.at;
      break;
    }
  }
  if (newest) {
    await tx
      .update(schema.loads)
      .set({
        status,
        stopIndex: index,
        ...(index !== l.stopIndex ? { lateAlertTarget: null } : {}),
        lastLat: newest.latitude,
        lastLon: newest.longitude,
        lastAccuracyM: newest.accuracyM,
        lastSpeedKph: newest.speedKph,
        lastPositionAt: newest.at,
        staleAlertedAt: null,
        ...(arrivedFinalAt ? { deliveryArrivedAt: arrivedFinalAt } : {}),
        ...(endedAt ? { endedAt } : {}),
        updatedAt: now
      })
      .where(eq(schema.loads.id, l.id));
  }
  if (events.length) {
    await tx.insert(schema.loadEvents).values(events.map((e) => ({ organizationId: l.organizationId, loadId: l.id, type: e.type, at: e.at, latitude: e.latitude, longitude: e.longitude, detail: { automatic: true, stopIndex: e.stopIndex } })));
    logger.info("load.status_changed", { loadId: l.id, from: l.status, to: status });
  }
  return { status, events };
}

/** Positions recorded up to this long before the load was created still count (phone clocks drift). */
export const LOAD_CLOCK_SLACK_MS = 120_000;

// ---------- alerts ----------

/** Problems are emailed to the team; arrivals and deliveries are in-app and push only. */
const EMAILED: readonly LoadAlertType[] = ["load_late", "load_no_signal", "load_paused", "load_location_off"];

const ALERT_FOR_EVENT: Partial<Record<LoadEventType, LoadAlertType>> = {
  arrived_pickup: "load_arrived",
  arrived_delivery: "load_arrived",
  delivered: "load_delivered",
  sharing_stopped: "load_paused"
};

export interface LoadAlert {
  type: LoadAlertType;
  at: Date;
  latitude?: number | null;
  longitude?: number | null;
  details?: Record<string, unknown>;
}

/** Inserts alert events for a load and delivers them (live list, push, email for problems). Never throws. */
export async function raiseLoadAlerts(l: Pick<LoadRow, "id" | "organizationId" | "reference" | "vehicleId">, alerts: LoadAlert[]): Promise<void> {
  if (!alerts.length) return;
  try {
    const rows = await getDb()
      .insert(schema.alertEvents)
      .values(
        alerts.map((a) => ({
          organizationId: l.organizationId,
          ruleId: null,
          ruleName: `Load ${l.reference}`,
          type: a.type,
          deviceId: null,
          vehicleId: l.vehicleId,
          occurredAt: a.at,
          latitude: a.latitude ?? null,
          longitude: a.longitude ?? null,
          details: { loadId: l.id, reference: l.reference, ...(a.details ?? {}) }
        }))
      )
      .returning();
    const fired: FiredEvent[] = rows.map(row => ({ row, rule: { id: "", name: `Load ${l.reference}`, notifyEmail: false } }));
    try {
      const issues = fired.filter(f => EMAILED.includes(f.row.type as LoadAlertType));
      if (issues.length) {
        const prefs = schema.paperworkSettings;
        const [settings] = await getDb().select({ mode: prefs.loadAlertEmail }).from(prefs).where(eq(prefs.organizationId, l.organizationId));
        for (const issue of issues) {
          if (settings?.mode === "off") continue;
          if (settings?.mode === "every") {
            issue.rule.notifyEmail = true;
            continue;
          }
          const loads = schema.loads;
          const claimed = await getDb().update(loads)
            .set({ emailedLoadIssues: sql`array_append(${loads.emailedLoadIssues}, ${issue.row.type}::text)` })
            .where(and(eq(loads.organizationId, l.organizationId), eq(loads.id, l.id),
              sql`not (${issue.row.type}::text = any(${loads.emailedLoadIssues}))`)).returning({ id: loads.id });
          issue.rule.notifyEmail = claimed.length > 0;
        }
      }
    } catch (err) {
      logger.error("load.email_settings_failed", { loadId: l.id }, err);
    }
    await deliver(l.organizationId, fired);
    // Delivered: the load packet goes out if the company sends it on delivery.
    if (alerts.some((a) => a.type === "load_delivered")) void import("./paperwork").then((m) => m.maybeSendPacket(l.organizationId, l.id, "delivered"));
  } catch (err) {
    logger.error("load.alerts_failed", { loadId: l.id }, err);
  }
}

/** Alerts for the timeline events a batch of positions (or a driver action) produced. */
export function alertsForEvents(events: { type: LoadEventType; at: Date; latitude?: number; longitude?: number }[]): LoadAlert[] {
  return events.flatMap((e) => {
    const type = ALERT_FOR_EVENT[e.type];
    if (!type) return [];
    const stop = e.type === "arrived_pickup" ? "pickup" : e.type === "arrived_delivery" ? "delivery" : undefined;
    return [{ type, at: e.at, latitude: e.latitude ?? null, longitude: e.longitude ?? null, details: stop ? { stop } : {} }];
  });
}

// ---------- vehicle mode ----------

/**
 * A new committed position from one of the organization's trackers: moves every active load
 * that follows the tracker's vehicle. Called after ingest; never fails the ingest.
 */
export async function updateLoadsForDevicePosition(device: { id: string; organizationId: string }, point: LoadPoint, now = new Date()): Promise<number> {
  try {
    const db = getDb();
    const a = schema.deviceAssignments;
    const l = schema.loads;
    const candidates = await db
      .select({ id: l.id })
      .from(l)
      .innerJoin(a, and(eq(a.vehicleId, l.vehicleId), eq(a.deviceId, device.id), eq(a.organizationId, device.organizationId), isNull(a.unassignedAt)))
      .where(and(eq(l.organizationId, device.organizationId), eq(l.trackingMode, "vehicle"), inArray(l.status, ["tracking", "at_pickup", "in_transit", "at_delivery"])));
    // Tracker first for phone loads too (owner 2026-12-19): a load sent to a driver's phone that the
    // driver accepted, while that driver drives a truck with this tracker, also moves with the
    // tracker. The phone keeps moving it as well (only newer positions count), so it stays the backup.
    const d = schema.drivers;
    const g = schema.gpsDevices;
    const phoneLoads = await db
      .selectDistinct({ id: l.id })
      .from(l)
      .innerJoin(d, and(eq(d.organizationId, l.organizationId), eq(d.status, "active"), or(eq(d.phone, l.driverPhone), eq(d.phone, l.coDriverPhone))))
      .innerJoin(a, and(eq(a.vehicleId, d.vehicleId), eq(a.deviceId, device.id), eq(a.organizationId, device.organizationId), isNull(a.unassignedAt)))
      .innerJoin(g, and(eq(g.id, a.deviceId), eq(g.kind, "tracker")))
      .where(and(eq(l.organizationId, device.organizationId), eq(l.trackingMode, "phone"), isNull(l.sharingStoppedAt), inArray(l.status, ["tracking", "at_pickup", "in_transit", "at_delivery"])));
    for (const p of phoneLoads) if (!candidates.some((c) => c.id === p.id)) candidates.push(p);
    for (const c of candidates) {
      const result = await db.transaction(async (tx) => {
        const [row] = await tx.select().from(l).where(eq(l.id, c.id)).for("update");
        if (!row || !isLoadTracking(row.status)) return null;
        return { row, applied: await applyLoadPositions(tx, row, [point], now) };
      });
      if (result) await raiseLoadAlerts(result.row, alertsForEvents(result.applied.events));
    }
    return candidates.length;
  } catch (err) {
    logger.error("load.vehicle_update_failed", { deviceId: device.id }, err);
    return 0;
  }
}

/**
 * Tracker first, the driver's phone as backup. A load that follows a truck whose tracker has gone
 * silent (no fix for LOAD_STALE_MINUTES: power cut, no signal, a fault) is moved by the phone of a
 * driver on that load instead, only in companies the driver shares their location with. When the
 * tracker reports again it takes over by itself (applyLoadPositions keeps only newer positions).
 * Called with the phone's new points, oldest first; never fails the phone's report.
 */
export async function updateTruckLoadsFromDriverPhone(phone: string, organizationIds: readonly string[], points: LoadPoint[], now = new Date()): Promise<number> {
  if (!phone || !organizationIds.length || !points.length) return 0;
  try {
    const db = getDb();
    const l = schema.loads;
    const a = schema.deviceAssignments;
    const g = schema.gpsDevices;
    const c = schema.currentLocations;
    const freshSince = new Date(now.getTime() - LOAD_STALE_MINUTES * 60_000);
    const candidates = await db
      .select({ id: l.id, vehicleId: l.vehicleId })
      .from(l)
      .where(and(inArray(l.organizationId, [...organizationIds]), eq(l.trackingMode, "vehicle"), or(eq(l.driverPhone, phone), eq(l.coDriverPhone, phone)), inArray(l.status, ["tracking", "at_pickup", "in_transit", "at_delivery"])));
    let moved = 0;
    for (const cand of candidates) {
      if (cand.vehicleId) {
        const [live] = await db
          .select({ id: c.deviceId })
          .from(a)
          .innerJoin(g, and(eq(g.id, a.deviceId), eq(g.kind, "tracker")))
          .innerJoin(c, eq(c.deviceId, a.deviceId))
          .where(and(eq(a.vehicleId, cand.vehicleId), isNull(a.unassignedAt), gt(c.recordedAt, freshSince)))
          .limit(1);
        // The truck's own tracker is reporting: it stays the source.
        if (live) continue;
      }
      const result = await db.transaction(async (tx) => {
        const [row] = await tx.select().from(l).where(eq(l.id, cand.id)).for("update");
        if (!row || !isLoadTracking(row.status)) return null;
        return { row, applied: await applyLoadPositions(tx, row, points, now) };
      });
      if (result) {
        moved++;
        await raiseLoadAlerts(result.row, alertsForEvents(result.applied.events));
      }
    }
    return moved;
  } catch (err) {
    logger.error("load.phone_backup_failed", {}, err);
    return 0;
  }
}

// ---------- periodic check ----------

const LOAD_CHECK_LOCK_KEY = 72_610_026;

/** The next stop's appointment when it is late or missed and worth an alert (core shouldAlertAppointment), else null. */
export function lateAppointment(r: Pick<LoadRow, "status" | "stopIndex" | "intermediateStops" | "pickupAppointmentAt" | "deliveryAppointmentAt"> & Partial<Pick<LoadRow, "pickupFcfs" | "pickupWindowEndAt" | "deliveryFcfs" | "deliveryWindowEndAt">>, etaAt: Date | null, now: Date): AppointmentStatus | null {
  const a = appointmentStatus({ status: r.status, stopIndex: r.stopIndex, pickup: { appointmentAt: pickupDeadline(r) }, delivery: { appointmentAt: deliveryDeadline(r) }, intermediateStops: deadlineStops(r.intermediateStops), eta: etaAt ? { at: etaAt } : null }, now);
  return shouldAlertAppointment(a) ? a : null;
}

/** The driver's one push for a late or missed stop (lib/load-late-push.ts). Never throws. */
async function notifyDriverLate(r: LoadRow, appt: AppointmentStatus, now: Date): Promise<void> {
  try {
    const { pushDriverLate } = await import("./load-late-push");
    await pushDriverLate(r, appt, now);
  } catch (err) {
    logger.error("load.driver_late_push_failed", { loadId: r.id }, err);
  }
}

/**
 * Once a minute (single runner): for every load being tracked and not paused,
 * - "no signal": no position for LOAD_STALE_MINUTES (counted from acceptance when there is none yet), raised once until a position arrives;
 * - "running late" / "missed appointment" (core appointments): the estimate is past the next stop's
 *   appointment, or the appointment itself has passed, plus grace; raised once per stop, with one
 *   push to the driver.
 */
export async function runLoadChecks(now = new Date()): Promise<number> {
  const db = getDb();
  const pending = await db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ ok: boolean }>(sql`select pg_try_advisory_xact_lock(${LOAD_CHECK_LOCK_KEY}) as ok`);
    if (!(lock as { ok?: boolean } | undefined)?.ok) return [];
    const l = schema.loads;
    const rows = await tx
      .select()
      .from(l)
      .where(
        and(
          inArray(l.status, ["tracking", "at_pickup", "in_transit", "at_delivery"]),
          isNull(l.sharingStoppedAt),
          // Only active customers: a suspended or archived one gets no load alerts.
          sql`exists (select 1 from organizations o where o.id = ${l.organizationId} and o.status = 'active')`
        )
      )
      .limit(5_000);
    const out: { row: LoadRow; alert: LoadAlert; appt?: AppointmentStatus }[] = [];
    // A phone load waiting its turn (the driver is on another load) gets no "no signal" or late
    // alerts: its phone reports about the other load (bugs-matrix W-7).
    const later = await laterPhoneLoads(rows);
    for (const r of rows) {
      if (later.has(r.id)) continue;
      const since = r.lastPositionAt ?? r.acceptedAt ?? r.createdAt;
      if (!r.staleAlertedAt && now.getTime() - since.getTime() > LOAD_STALE_MINUTES * 60_000) {
        await tx.update(l).set({ staleAlertedAt: now }).where(eq(l.id, r.id));
        out.push({ row: r, alert: { type: "load_no_signal", at: now, latitude: r.lastLat, longitude: r.lastLon, details: { minutes: Math.round((now.getTime() - since.getTime()) / 60_000) } } });
      }
      // Running late / missed appointment (core appointments): once per stop, the company's alert and
      // the driver's push together. lateAlertTarget is cleared when the load moves on to the next stop.
      const raw =
        r.lastLat !== null && r.lastLon !== null && r.lastPositionAt && etaPositionFresh(r.lastPositionAt, now)
          ? estimateLoadEta(
              r.status,
              { latitude: r.lastLat, longitude: r.lastLon },
              r.lastPositionAt,
              { latitude: r.pickupLat, longitude: r.pickupLon, radiusM: r.pickupRadiusM, appointmentAt: pickupDeadline(r) },
              { latitude: r.deliveryLat, longitude: r.deliveryLon, radiusM: r.deliveryRadiusM, appointmentAt: deliveryDeadline(r) },
              deadlineStops(r.intermediateStops)[r.stopIndex - 1]
            )
          : null;
      const appt = lateAppointment(r, raw ? raw.eta : null, now);
      if (appt && r.lateAlertTarget !== appt.kind) {
        await tx.update(l).set({ lateAlertTarget: appt.kind }).where(eq(l.id, r.id));
        const stop = stopAtIndex({ pickup: { latitude: r.pickupLat, longitude: r.pickupLon, timeZone: r.pickupTimeZone }, delivery: { latitude: r.deliveryLat, longitude: r.deliveryLon, timeZone: r.deliveryTimeZone }, intermediateStops: r.intermediateStops }, appt.stopIndex)?.stop ?? null;
        out.push({
          row: r,
          appt,
          alert: {
            type: "load_late",
            at: now,
            latitude: r.lastLat,
            longitude: r.lastLon,
            details: {
              target: appt.kind,
              stopIndex: appt.stopIndex,
              missed: appt.state === "missed",
              appointmentAt: appt.appointmentAt,
              timeZone: stopZone(stop),
              lateByMinutes: appt.lateByMinutes,
              ...(appt.minutesAgo !== null ? { minutesAgo: appt.minutesAgo } : {}),
              ...(raw ? { etaAt: raw.eta.toISOString() } : {})
            }
          }
        });
      }
    }
    return out;
  });
  for (const p of pending) {
    await raiseLoadAlerts(p.row, [p.alert]);
    if (p.appt) await notifyDriverLate(p.row, p.appt, now);
  }
  return pending.length;
}

const g = globalThis as unknown as { __rioLoadScheduler?: NodeJS.Timeout };

export function startLoadScheduler(intervalMs = 60_000) {
  if (g.__rioLoadScheduler) return;
  const tick = () =>
    runLoadChecks().then(
      (n) => n > 0 && logger.info("load.checks", { fired: n }),
      (err) => logger.error("load.checks_failed", {}, err)
    );
  g.__rioLoadScheduler = setInterval(tick, intervalMs);
  g.__rioLoadScheduler.unref?.();
  logger.info("load.scheduler_started", { intervalSeconds: intervalMs / 1000 });
}
