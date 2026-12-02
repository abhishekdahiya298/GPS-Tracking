import { getDb, schema } from "@rio-gps/db";
import { and, eq, gt, sql } from "drizzle-orm";
import { isEmailEnabled, platformOpsEmail, sendEmail } from "./email";
import { logger } from "./logger";
import { getReadyRedisPublisher } from "./redis";

/**
 * Watches for every tracker going quiet at once: the sign that the GPS server, its ports or the
 * webhook into RIO is down (one tracker going quiet is a vehicle problem; all of them is ours).
 * Every 5 minutes it looks at real customers' trackers that reported in the last day. When none of
 * them has sent anything for 20 minutes, platform admins get one email; when positions come back,
 * one more. Phones (driver app) and demo companies don't count: they don't go through the GPS
 * server, so they would hide an outage.
 */
export const SILENCE_MINUTES = 20;
/** Fewer trackers than this reporting in a day: too few to tell an outage from quiet trucks. */
export const MIN_TRACKERS = 2;
const STATE_KEY = "ops:trackers:silent-since";

export interface Snapshot {
  /** Trackers that sent a position in the last 24 h. */
  activeTrackers: number;
  /** Newest position received from any of them. */
  lastAt: Date | null;
}

export type Transition = { kind: "down"; since: Date } | { kind: "up"; downSince: Date } | null;

/** Pure: what changed, given the stored "silent since" (null = reporting) and a fresh snapshot. */
export function silenceTransition(silentSince: Date | null, s: Snapshot, now: Date): Transition {
  const silent = s.activeTrackers >= MIN_TRACKERS && s.lastAt !== null && now.getTime() - s.lastAt.getTime() >= SILENCE_MINUTES * 60_000;
  if (silent && !silentSince) return { kind: "down", since: s.lastAt! };
  if (!silent && silentSince) return { kind: "up", downSince: silentSince };
  return null;
}

export async function trackerSnapshot(now = new Date()): Promise<Snapshot> {
  const db = getDb();
  const [row] = await db
    .select({ n: sql<number>`count(*)::int`, last: sql<string | null>`max(${schema.currentLocations.receivedAt})` })
    .from(schema.currentLocations)
    .innerJoin(schema.gpsDevices, eq(schema.gpsDevices.id, schema.currentLocations.deviceId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.gpsDevices.organizationId))
    .where(
      and(
        eq(schema.gpsDevices.kind, "tracker"),
        eq(schema.gpsDevices.status, "active"),
        eq(schema.organizations.isDemo, false),
        eq(schema.organizations.status, "active"),
        gt(schema.currentLocations.receivedAt, new Date(now.getTime() - 86_400_000))
      )
    );
  return { activeTrackers: row?.n ?? 0, lastAt: row?.last ? new Date(row.last) : null };
}

/** One check: compare with the stored state, email on a change, store the new state. */
export async function checkTrackerSilence(now = new Date()): Promise<Transition> {
  const redis = await getReadyRedisPublisher();
  const stored = await redis.get(STATE_KEY);
  const silentSince = stored ? new Date(stored) : null;
  const t = silenceTransition(silentSince, await trackerSnapshot(now), now);
  if (!t) return null;
  if (t.kind === "down") {
    await redis.set(STATE_KEY, t.since.toISOString());
    logger.error("trackers.all_silent", { since: t.since.toISOString() });
  } else {
    await redis.del(STATE_KEY);
    logger.info("trackers.reporting_again", { downSince: t.downSince.toISOString() });
  }
  await notifyAdmins(t, now);
  return t;
}

async function notifyAdmins(t: NonNullable<Transition>, now: Date) {
  if (!isEmailEnabled()) return;
  const admins = await getDb().select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.isSuperAdmin, true));
  for (const a of admins) {
    try {
      await sendEmail(platformOpsEmail(a.email, t, now));
    } catch (err) {
      logger.error("trackers.notify_failed", {}, err);
    }
  }
}

const g = globalThis as unknown as { __rioTrackerWatch?: NodeJS.Timeout };

export function startTrackerWatch(intervalMs = 5 * 60_000) {
  if (g.__rioTrackerWatch) return;
  const tick = () => void checkTrackerSilence().catch((err) => logger.error("trackers.watch_failed", {}, err));
  setTimeout(tick, 60_000).unref?.();
  g.__rioTrackerWatch = setInterval(tick, intervalMs);
  g.__rioTrackerWatch.unref?.();
  logger.info("trackers.watch_started", { intervalMinutes: intervalMs / 60_000, silenceMinutes: SILENCE_MINUTES });
}
