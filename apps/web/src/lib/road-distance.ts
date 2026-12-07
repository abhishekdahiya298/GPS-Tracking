import { getDb, schema } from "@rio-gps/db";
import { and, eq } from "drizzle-orm";
import { logger } from "./logger";
import { meter, type UsageOwner } from "./map-usage";

/**
 * Road distance for a load, pickup to delivery, as a truck drives it. Uses the Geoapify
 * routing service when RIO_GEOAPIFY_KEY is set; without it, screens fall back to the
 * straight-line estimate ("about"). Called once when a load is made or its stops change.
 */
export async function truckRoadMeters(from: { latitude: number; longitude: number }, to: { latitude: number; longitude: number }, owner: UsageOwner | null = null): Promise<number | null> {
  const key = process.env.RIO_GEOAPIFY_KEY;
  if (!key) return null;
  meter(owner, "geoapify", "road_distance");
  const url = `https://api.geoapify.com/v1/routing?${new URLSearchParams({
    waypoints: `${from.latitude},${from.longitude}|${to.latitude},${to.longitude}`,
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

/** Saves the load's road distance (best effort; the load works without it). */
export async function updateLoadRoadDistance(organizationId: string, loadId: string): Promise<void> {
  const db = getDb();
  const [l] = await db.select().from(schema.loads).where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
  if (!l || l.intermediateStops.length) return;
  const m = await truckRoadMeters({ latitude: l.pickupLat, longitude: l.pickupLon }, { latitude: l.deliveryLat, longitude: l.deliveryLon }, { organizationId, userId: l.createdBy });
  await db.update(schema.loads).set({ routeDistanceM: m }).where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
}
