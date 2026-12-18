import { orderedStops } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { logger } from "./logger";
import { meter, type UsageOwner } from "./map-usage";

type Point = { latitude: number; longitude: number };

/**
 * Road distance for a load, as a truck drives it, through every stop in order (pickup, extra
 * stops, delivery). Uses the Geoapify routing service when RIO_GEOAPIFY_KEY is set; without it,
 * screens fall back to the straight-line estimate ("about"). Called once when a load is made or
 * its stops change.
 */
export async function truckRouteMeters(points: readonly Point[], owner: UsageOwner | null = null): Promise<number | null> {
  const key = process.env.RIO_GEOAPIFY_KEY;
  if (!key || points.length < 2) return null;
  meter(owner, "geoapify", "road_distance");
  const url = `https://api.geoapify.com/v1/routing?${new URLSearchParams({
    waypoints: points.map((p) => `${p.latitude},${p.longitude}`).join("|"),
    mode: "truck",
    format: "json",
    apiKey: key
  })}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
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
  await db.update(schema.loads).set({ routeDistanceM: m }).where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
}

/**
 * One-time fill (owner 2026-12-18): multi-stop loads made before the road route went through all
 * stops have none, so they showed straight line × 1.3. Loads from the last 180 days, a few at a
 * time; each load is asked once (a failure leaves it on the estimate).
 */
export async function backfillMultiStopRoadDistance(limit = 300): Promise<number> {
  if (!process.env.RIO_GEOAPIFY_KEY) return 0;
  const db = getDb();
  const rows = await db
    .select({ id: schema.loads.id, organizationId: schema.loads.organizationId })
    .from(schema.loads)
    .where(and(isNull(schema.loads.routeDistanceM), sql`jsonb_array_length(${schema.loads.intermediateStops}) > 0`, gte(schema.loads.createdAt, new Date(Date.now() - 180 * 86_400_000))))
    .limit(limit);
  let done = 0;
  for (const r of rows) {
    await updateLoadRoadDistance(r.organizationId, r.id).catch(() => undefined);
    done++;
    await new Promise((res) => setTimeout(res, 300));
  }
  if (done) logger.info("road_distance.backfill", { loads: done });
  return done;
}
