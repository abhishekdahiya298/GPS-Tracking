import { orderedStops } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, gte, inArray, isNull, ne, or } from "drizzle-orm";
import { logger } from "./logger";
import { meter, type UsageOwner } from "./map-usage";

type Point = { latitude: number; longitude: number };

/**
 * Which route the miles follow. Owner 2026-12-18: miles must match Google / Apple Maps, so the
 * normal driving route ("drive"), through every stop. Geoapify's "truck" mode ran 0–6 % longer
 * than Google on our loads (audit of 32 loads, docs/handover/09). A new value here makes the
 * startup backfill redo older loads once.
 */
export const ROUTE_MODE = "drive";
export const ROUTE_SOURCE = "geoapify-drive-v1";

/**
 * Road distance for a load, by the driving route, through every stop in order (pickup, extra
 * stops, delivery). Uses the Geoapify routing service when RIO_GEOAPIFY_KEY is set; without it,
 * screens fall back to the straight-line estimate ("about"). Called once when a load is made or
 * its stops change.
 */
export async function truckRouteMeters(points: readonly Point[], owner: UsageOwner | null = null, timeoutMs = 8_000): Promise<number | null> {
  const key = process.env.RIO_GEOAPIFY_KEY;
  if (!key || points.length < 2) return null;
  meter(owner, "geoapify", "road_distance");
  const url = `https://api.geoapify.com/v1/routing?${new URLSearchParams({
    waypoints: points.map((p) => `${p.latitude},${p.longitude}`).join("|"),
    mode: ROUTE_MODE,
    format: "json",
    apiKey: key
  })}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`geoapify routing ${res.status}`);
    const body = (await res.json()) as { results?: { distance?: number }[] };
    const m = body.results?.[0]?.distance;
    return typeof m === "number" && m > 0 ? Math.round(m) : null;
  } catch (err) {
    logger.warn("road_distance.failed", { error: err });
    return null;
  }
}

/** Pickup to delivery only (kept for callers with two points). */
export function truckRoadMeters(from: Point, to: Point, owner: UsageOwner | null = null): Promise<number | null> {
  return truckRouteMeters([from, to], owner);
}

/** Saves the load's road distance through all its stops (best effort; the load works without it). */
export async function updateLoadRoadDistance(organizationId: string, loadId: string): Promise<void> {
  const db = getDb();
  const [l] = await db.select().from(schema.loads).where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
  if (!l) return;
  const points = orderedStops({ latitude: l.pickupLat, longitude: l.pickupLon }, l.intermediateStops, { latitude: l.deliveryLat, longitude: l.deliveryLon }).map((p) => ({ latitude: p.latitude, longitude: p.longitude }));
  const m = await truckRouteMeters(points, { organizationId, userId: l.createdBy });
  await db
    .update(schema.loads)
    .set({ routeDistanceM: m, routeDistanceSource: m ? ROUTE_SOURCE : null })
    .where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
}

/**
 * One-time redo (owner 2026-12-18): loads whose miles came from an older way (straight line × 1.3
 * for multi-stop loads, or the truck route) get the current route once. Loads from the last 180
 * days, a few at a time, at startup and then every hour (only loads not done yet are asked). A
 * load whose route can't be found keeps its old miles and is tried again an hour later.
 */
export async function backfillRoadDistance(limit = 500): Promise<number> {
  if (!process.env.RIO_GEOAPIFY_KEY) return 0;
  const db = getDb();
  const rows = await db
    .select({ id: schema.loads.id, organizationId: schema.loads.organizationId })
    .from(schema.loads)
    .where(and(or(isNull(schema.loads.routeDistanceSource), ne(schema.loads.routeDistanceSource, ROUTE_SOURCE)), gte(schema.loads.createdAt, new Date(Date.now() - 180 * 86_400_000))))
    .limit(limit);
  let done = 0;
  for (const r of rows) {
    await redoRoad(r.organizationId, r.id).catch(() => undefined);
    done++;
    await new Promise((res) => setTimeout(res, 250));
  }
  if (done) logger.info("road_distance.backfill", { loads: done });
  return done;
}

/** Like updateLoadRoadDistance, but a failed lookup keeps the miles the load already had. */
async function redoRoad(organizationId: string, loadId: string): Promise<void> {
  const db = getDb();
  const [l] = await db.select().from(schema.loads).where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
  if (!l) return;
  const points = orderedStops({ latitude: l.pickupLat, longitude: l.pickupLon }, l.intermediateStops, { latitude: l.deliveryLat, longitude: l.deliveryLon }).map((p) => ({ latitude: p.latitude, longitude: p.longitude }));
  // Cross-country routes with extra stops can take longer than a screen's request; the redo can wait.
  const m = await truckRouteMeters(points, { organizationId, userId: l.createdBy }, 25_000);
  if (!m) return;
  await db.update(schema.loads).set({ routeDistanceM: m, routeDistanceSource: ROUTE_SOURCE }).where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
}

let backfillTimer: NodeJS.Timeout | null = null;
/** Runs the redo a minute after start, then hourly (nothing to do once every load is current). */
export function startRoadDistanceBackfill(firstMs = 60_000, everyMs = 3600_000): void {
  if (backfillTimer) return;
  const run = () => void backfillRoadDistance().catch((err) => logger.error("road_distance.backfill_failed", {}, err));
  setTimeout(run, firstMs).unref();
  backfillTimer = setInterval(run, everyMs);
  backfillTimer.unref();
}

// ---------- empty miles: road routes between two points ----------

const pending = new Set<string>();
let filling = false;

/**
 * Cached road metres for each pair (key → metres). Pairs not cached yet are routed in the
 * background (a few at a time, once each) so the next view shows road miles; until then the
 * caller shows the estimate. Coordinates only: the cache holds no company data.
 */
export async function cachedRoadMeters(pairs: readonly { key: string; from: Point; to: Point }[], owner: UsageOwner | null = null): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const keys = [...new Set(pairs.map((p) => p.key))];
  if (!keys.length) return out;
  const rows = await getDb().select({ key: schema.roadDistances.pairKey, meters: schema.roadDistances.meters }).from(schema.roadDistances).where(inArray(schema.roadDistances.pairKey, keys));
  for (const r of rows) out.set(r.key, r.meters);
  const missing = pairs.filter((p) => !out.has(p.key) && !pending.has(p.key));
  if (missing.length && process.env.RIO_GEOAPIFY_KEY) {
    for (const p of missing) pending.add(p.key);
    void fillPairs(missing, owner);
  }
  return out;
}

async function fillPairs(pairs: readonly { key: string; from: Point; to: Point }[], owner: UsageOwner | null): Promise<void> {
  while (filling) await new Promise((r) => setTimeout(r, 500));
  filling = true;
  try {
    for (const p of pairs) {
      const m = await truckRouteMeters([p.from, p.to], owner, 25_000);
      if (m) await getDb().insert(schema.roadDistances).values({ pairKey: p.key, meters: m, source: ROUTE_SOURCE }).onConflictDoNothing();
      else pending.delete(p.key); // try again on a later view
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch (err) {
    logger.warn("road_distance.pairs_failed", { error: err });
    for (const p of pairs) pending.delete(p.key);
  } finally {
    filling = false;
  }
}
