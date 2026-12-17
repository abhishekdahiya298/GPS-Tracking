/**
 * Driver phone alerts (owner's request, 2026-12-17): a working driver whose phone stops helping
 * (location off, no signal, battery low) and whose truck has no live tracker. The company hears
 * about it (Alerts page, push to the owner app under "Drivers", optional email) and the driver gets
 * one automatic reminder. The rule itself is pure: packages/core/src/driver-phone-alerts.ts.
 *
 * Loads that follow the phone keep raising their own load alerts; nothing is raised twice.
 */
import {
  DRIVER_ALERT_LIMITS,
  driverAlertDecision,
  driverHealthChanges,
  driverReminder,
  normalizeDriverAlertSettings,
  WORKING_KPH,
  type DriverAlertSettings,
  type DriverAlertType,
  type PhoneHealthNow,
  type TenantContext
} from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, desc, eq, gte, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { deliver, type FiredEvent } from "./alerts";
import { writeAudit } from "./audit";
import { feedingLoadIds } from "./driver-loads";
import { DriverListQuery, listDriversPage } from "./drivers";
import { logger } from "./logger";
import { sendPushMessages } from "./push";

// ---------- settings ----------

export async function getDriverAlertSettings(organizationId: string): Promise<DriverAlertSettings> {
  const [row] = await getDb().select({ settings: schema.driverAlertSettings.settings }).from(schema.driverAlertSettings).where(eq(schema.driverAlertSettings.organizationId, organizationId));
  return normalizeDriverAlertSettings((row?.settings ?? null) as Partial<DriverAlertSettings> | null);
}

export const DriverAlertSettingsInput = z.object({
  locationOff: z.boolean(),
  noSignal: z.boolean(),
  lowBattery: z.boolean(),
  batteryPct: z.number().int().min(DRIVER_ALERT_LIMITS.batteryPct.min).max(DRIVER_ALERT_LIMITS.batteryPct.max),
  noSignalMinutes: z.number().int().min(DRIVER_ALERT_LIMITS.noSignalMinutes.min).max(DRIVER_ALERT_LIMITS.noSignalMinutes.max),
  remindDriver: z.boolean(),
  email: z.boolean()
});

export async function saveDriverAlertSettings(ctx: TenantContext, input: z.infer<typeof DriverAlertSettingsInput>, meta: { ipAddress: string | null; userAgent: string | null }): Promise<DriverAlertSettings> {
  const settings = normalizeDriverAlertSettings(input);
  const now = new Date();
  await getDb()
    .insert(schema.driverAlertSettings)
    .values({ organizationId: ctx.organizationId, settings, updatedBy: ctx.userId, updatedAt: now })
    .onConflictDoUpdate({ target: schema.driverAlertSettings.organizationId, set: { settings, updatedBy: ctx.userId, updatedAt: now } });
  await writeAudit({ action: "driver_alerts.settings_changed", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "organization", targetId: ctx.organizationId, metadata: settings as unknown as Record<string, unknown>, ...meta });
  return settings;
}

// ---------- facts about one driver ----------

interface DriverFacts {
  driverId: string;
  organizationId: string;
  name: string;
  vehicleId: string | null;
  truckLive: boolean;
  onPhoneLoad: boolean;
  lastMovingAt: Date | null;
  phoneDeviceId: string | null;
  where: { latitude: number; longitude: number } | null;
}

async function factsFor(organizationId: string, driverId: string, now: Date): Promise<DriverFacts | null> {
  const page = await listDriversPage(organizationId, DriverListQuery.parse({ state: "all", pageSize: 25 }), { id: driverId });
  const d = page.items[0];
  if (!d || d.status !== "active") return null;
  let lastMovingAt: Date | null = null;
  if (d.app.phoneDeviceId) {
    const h = schema.locationHistory;
    const [fix] = await getDb()
      .select({ at: h.recordedAt })
      .from(h)
      .where(and(eq(h.deviceId, d.app.phoneDeviceId), eq(h.organizationId, organizationId), gte(h.speedKph, WORKING_KPH), gte(h.recordedAt, new Date(now.getTime() - 6 * 3600_000))))
      .orderBy(desc(h.recordedAt))
      .limit(1);
    lastMovingAt = fix?.at ?? null;
  }
  const onPhoneLoad = d.phone ? (await feedingLoadIds(d.phone)).length > 0 : false;
  return {
    driverId: d.id,
    organizationId,
    name: d.name,
    vehicleId: d.vehicle?.id ?? null,
    truckLive: Boolean(d.vehicle?.live),
    onPhoneLoad,
    lastMovingAt,
    phoneDeviceId: d.app.phoneDeviceId,
    where: d.where ? { latitude: d.where.latitude, longitude: d.where.longitude } : null
  };
}

// ---------- raising ----------

const SHORT: Record<DriverAlertType, string> = {
  driver_location_off: "Location off while driving",
  driver_no_signal: "No signal while driving",
  driver_low_battery: "Phone battery low while driving"
};

async function raise(f: DriverFacts, type: DriverAlertType, s: DriverAlertSettings, at: Date, details: Record<string, unknown>): Promise<void> {
  const [row] = await getDb()
    .insert(schema.alertEvents)
    .values({
      organizationId: f.organizationId,
      ruleId: null,
      ruleName: SHORT[type],
      type,
      deviceId: null,
      vehicleId: f.vehicleId,
      occurredAt: at,
      latitude: f.where?.latitude ?? null,
      longitude: f.where?.longitude ?? null,
      details: { driverId: f.driverId, driverName: f.name, ...details }
    })
    .returning();
  if (!row) return;
  const fired: FiredEvent[] = [{ row, rule: { id: "", name: SHORT[type], notifyEmail: s.email } }];
  await deliver(f.organizationId, fired);
}

async function remind(f: DriverFacts, type: "driver_location_off" | "driver_no_signal", now: Date): Promise<number> {
  const s = schema.driverAppSessions;
  const rows = await getDb()
    .select({ token: s.pushToken })
    .from(s)
    .where(and(eq(s.driverId, f.driverId), eq(s.organizationId, f.organizationId), isNull(s.revokedAt), isNotNull(s.pushToken)));
  const tokens = [...new Set(rows.map((r) => r.token!).filter(Boolean))];
  if (!tokens.length) return 0;
  const [org] = await getDb().select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, f.organizationId));
  const msg = driverReminder(type, org?.name ?? "Your company");
  const { sent } = await sendPushMessages(
    tokens.map((to) => ({ to, title: msg.title, body: msg.body, data: { type: "location_request", from: org?.name ?? "", message: msg.body, at: now.toISOString(), auto: 1 }, sound: "default" as const, channelId: "alerts" }))
  );
  return sent;
}

/** One driver, one problem that just happened: alert the company and remind the driver if the rule says so. */
export async function considerDriverAlert(organizationId: string, driverId: string, type: DriverAlertType, at: Date, details: Record<string, unknown> = {}, now = new Date()): Promise<{ alerted: boolean; reminded: number }> {
  const s = await getDriverAlertSettings(organizationId);
  const f = await factsFor(organizationId, driverId, now);
  if (!f) return { alerted: false, reminded: 0 };
  const decision = driverAlertDecision(type, s, f, at);
  if (!decision.alert) return { alerted: false, reminded: 0 };
  await raise(f, type, s, at, details);
  const reminded = decision.remindDriver && type !== "driver_low_battery" ? await remind(f, type, now).catch(() => 0) : 0;
  logger.info("driver_alerts.raised", { organizationId, driverId, type, reminded });
  return { alerted: true, reminded };
}

/**
 * After a driver-app report: location just went off or the battery just crossed the company's
 * mark. `targets` are the company driver rows this phone shares with.
 */
export async function driverHealthAlerts(targets: { id: string; organizationId: string }[], prev: PhoneHealthNow | null, next: PhoneHealthNow, now: Date): Promise<void> {
  for (const t of targets) {
    try {
      const s = await getDriverAlertSettings(t.organizationId);
      for (const type of driverHealthChanges(prev, next, s.batteryPct)) {
        await considerDriverAlert(t.organizationId, t.id, type, now, type === "driver_low_battery" ? { batteryPct: next.batteryPct } : {}, now);
      }
    } catch (err) {
      logger.error("driver_alerts.health_failed", { organizationId: t.organizationId }, err);
    }
  }
}

const NO_SIGNAL_LOCK_KEY = 482_133_917;

/**
 * Every minute: phones that stopped checking in for the company's No signal time. Each silence is
 * looked at once (no_signal_checked_at), whether it alerts or not; a new report starts a new one.
 */
export async function runDriverNoSignalCheck(now = new Date()): Promise<number> {
  const db = getDb();
  const st = schema.driverAppStatus;
  const due = await db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ ok: boolean }>(sql`select pg_try_advisory_xact_lock(${NO_SIGNAL_LOCK_KEY}) as ok`);
    if (!lock?.ok) return [];
    // Silent at least the shortest allowed time, at most a day (older silences are not news).
    const rows = await tx
      .select({ driverId: st.driverId, organizationId: st.organizationId, lastReportAt: st.lastReportAt })
      .from(st)
      .innerJoin(schema.drivers, and(eq(schema.drivers.id, st.driverId), eq(schema.drivers.status, "active")))
      .where(
        and(
          eq(st.signedIn, true),
          isNotNull(st.lastReportAt),
          lte(st.lastReportAt, new Date(now.getTime() - DRIVER_ALERT_LIMITS.noSignalMinutes.min * 60_000)),
          gte(st.lastReportAt, new Date(now.getTime() - 24 * 3600_000)),
          or(isNull(st.noSignalCheckedAt), lt(st.noSignalCheckedAt, st.lastReportAt))
        )
      )
      .limit(200);
    const out: typeof rows = [];
    const settingsCache = new Map<string, DriverAlertSettings>();
    for (const r of rows) {
      let s = settingsCache.get(r.organizationId);
      if (!s) {
        s = await getDriverAlertSettings(r.organizationId);
        settingsCache.set(r.organizationId, s);
      }
      if (now.getTime() - r.lastReportAt!.getTime() < s.noSignalMinutes * 60_000) continue;
      out.push(r);
      await tx.update(st).set({ noSignalCheckedAt: now }).where(eq(st.driverId, r.driverId));
    }
    return out;
  });
  let fired = 0;
  for (const r of due) {
    try {
      const silentMin = Math.round((now.getTime() - r.lastReportAt!.getTime()) / 60_000);
      const res = await considerDriverAlert(r.organizationId, r.driverId, "driver_no_signal", r.lastReportAt!, { lastSeenAt: r.lastReportAt!.toISOString(), silentMinutes: silentMin }, now);
      if (res.alerted) fired++;
    } catch (err) {
      logger.error("driver_alerts.no_signal_failed", { driverId: r.driverId }, err);
    }
  }
  return fired;
}

