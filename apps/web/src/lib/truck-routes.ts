import { DEFAULT_TRUCK, HAZMAT, hereTruckParams, readHereRoute, TRUCK_LIMITS, truckProfileOf, type TruckProfile, type TruckRoute } from "@rio-gps/core/truck";
import type { TenantContext } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, lt } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { AppError, NotFoundError } from "./errors";
import { logger } from "./logger";
import { meter } from "./map-usage";
import { assertUnderCap, orgMapAccess } from "./org-map-settings";

/**
 * Truck-safe routes for loads (HERE Routing v8, transportMode=truck): avoids low bridges, weight
 * limits, truck bans and roads closed to the load's hazardous goods. The key stays on the server.
 * HERE allows keeping results for 30 days, so saved routes are deleted after that.
 */
type Meta = { ipAddress: string | null; userAgent: string | null };
const KEEP_DAYS = 30;
const isId = (id: string) => z.string().uuid().safeParse(id).success;

export interface LoadTruckRouteDto extends TruckRoute {
  profile: TruckProfile;
  /** Where the profile came from: the load's vehicle, the company default, or the standard rig. */
  profileFrom: "vehicle" | "company" | "standard";
  createdAt: string;
}

async function loadFor(organizationId: string, loadId: string) {
  if (!isId(loadId)) throw new NotFoundError("Load not found");
  const [l] = await getDb()
    .select()
    .from(schema.loads)
    .where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)))
    .limit(1);
  if (!l) throw new NotFoundError("Load not found");
  return l;
}

/** The truck the route is planned for: the load's vehicle, else the company default, else a standard 53 ft rig. */
export async function truckForLoad(organizationId: string, vehicleId: string | null): Promise<{ profile: TruckProfile; from: LoadTruckRouteDto["profileFrom"] }> {
  if (vehicleId) {
    const [v] = await getDb()
      .select({ p: schema.vehicles.truckProfile })
      .from(schema.vehicles)
      .where(and(eq(schema.vehicles.id, vehicleId), eq(schema.vehicles.organizationId, organizationId)))
      .limit(1);
    if (v?.p) return { profile: truckProfileOf(v.p), from: "vehicle" };
  }
  const [o] = await getDb().select({ p: schema.organizationMapSettings.defaultTruck }).from(schema.organizationMapSettings).where(eq(schema.organizationMapSettings.organizationId, organizationId)).limit(1);
  if (o?.p) return { profile: truckProfileOf(o.p), from: "company" };
  return { profile: DEFAULT_TRUCK, from: "standard" };
}

function toDto(row: typeof schema.loadTruckRoutes.$inferSelect, from: LoadTruckRouteDto["profileFrom"]): LoadTruckRouteDto {
  return {
    distanceM: row.distanceM,
    durationS: row.durationS,
    line: row.line as [number, number][],
    warnings: (row.warnings as string[]) ?? [],
    profile: truckProfileOf(row.profile),
    profileFrom: from,
    createdAt: row.createdAt.toISOString()
  };
}

/** The saved truck route for a load, if one was planned in the last 30 days. */
export async function getTruckRoute(organizationId: string, loadId: string): Promise<LoadTruckRouteDto | null> {
  const l = await loadFor(organizationId, loadId);
  if (l.intermediateStops.length) return null;
  const [row] = await getDb().select().from(schema.loadTruckRoutes).where(eq(schema.loadTruckRoutes.loadId, l.id)).limit(1);
  if (!row || row.createdAt.getTime() < Date.now() - KEEP_DAYS * 86_400_000) return null;
  const { from } = await truckForLoad(organizationId, l.vehicleId);
  return toDto(row, from);
}

class AddonLockedError extends AppError {
  constructor(message: string) {
    super("FEATURE_LOCKED", 403, message);
  }
}

class TruckRouteError extends AppError {
  constructor(message: string) {
    super("VALIDATION_ERROR", 422, message);
  }
}

/** Calls HERE. Exported for tests (fetchImpl). */
export async function fetchHereTruckRoute(from: { latitude: number; longitude: number }, to: { latitude: number; longitude: number }, profile: TruckProfile, fetchImpl: typeof fetch = fetch): Promise<TruckRoute | null> {
  const key = process.env.RIO_HERE_KEY;
  if (!key) throw new TruckRouteError("Truck routes aren't set up on this server yet.");
  const params = hereTruckParams(from, to, profile);
  params.set("apikey", key);
  const res = await fetchImpl(`https://router.hereapi.com/v8/routes?${params}`, { signal: AbortSignal.timeout(15_000) });
  if (res.status === 429) throw new TruckRouteError("The truck route service is busy. Try again in a minute.");
  if (!res.ok) {
    logger.warn("truck_route.http_error", { status: res.status });
    throw new TruckRouteError("The truck route service didn't answer. Try again shortly.");
  }
  return readHereRoute(await res.json());
}

/**
 * Plans (or returns the saved) truck-safe route pickup → delivery for a load. A new route is made
 * when there is none, the stops or the truck changed, or `fresh` is asked for.
 */
export async function planTruckRoute(ctx: TenantContext, loadId: string, opts: { fresh?: boolean } = {}, meta: Meta = { ipAddress: null, userAgent: null }, fetchImpl: typeof fetch = fetch): Promise<LoadTruckRouteDto> {
  const l = await loadFor(ctx.organizationId, loadId);
  if (l.intermediateStops.length) throw new TruckRouteError("Truck routing is available for two-stop loads only.");
  const access = await orgMapAccess(ctx.organizationId);
  if (!access.truckRouting) throw new AddonLockedError(access.truckRoutingReason === "no_key" ? "Truck routes aren't set up on this server yet." : "Truck routes aren't switched on for your company. Ask RIO to add them.");
  const { profile, from } = await truckForLoad(ctx.organizationId, l.vehicleId);
  const db = getDb();
  const [old] = await db.select().from(schema.loadTruckRoutes).where(eq(schema.loadTruckRoutes.loadId, l.id)).limit(1);
  const same =
    old &&
    !opts.fresh &&
    old.createdAt.getTime() > Date.now() - KEEP_DAYS * 86_400_000 &&
    old.fromLat === l.pickupLat &&
    old.fromLon === l.pickupLon &&
    old.toLat === l.deliveryLat &&
    old.toLon === l.deliveryLon &&
    JSON.stringify(truckProfileOf(old.profile)) === JSON.stringify(profile);
  if (same) return toDto(old, from);

  await assertUnderCap(ctx.organizationId, access.settings, "here", "truck_route", "truck routes");
  meter({ organizationId: ctx.organizationId, userId: ctx.userId }, "here", "truck_route");
  const route = await fetchHereTruckRoute({ latitude: l.pickupLat, longitude: l.pickupLon }, { latitude: l.deliveryLat, longitude: l.deliveryLon }, profile, fetchImpl);
  if (!route || route.line.length < 2) throw new TruckRouteError("No truck route was found between these stops. Check the pickup and delivery pins.");
  const values = {
    organizationId: ctx.organizationId,
    provider: "here",
    profile,
    distanceM: route.distanceM,
    durationS: route.durationS,
    line: route.line,
    warnings: route.warnings,
    fromLat: l.pickupLat,
    fromLon: l.pickupLon,
    toLat: l.deliveryLat,
    toLon: l.deliveryLon,
    createdBy: ctx.userId,
    createdAt: new Date()
  };
  const [row] = await db
    .insert(schema.loadTruckRoutes)
    .values({ loadId: l.id, ...values })
    .onConflictDoUpdate({ target: schema.loadTruckRoutes.loadId, set: values })
    .returning();
  // The load's miles stay on the driving route through every stop (lib/road-distance.ts, owner
  // 2026-12-18: miles as Google Maps). The truck-safe route shows its own distance in its panel.
  await writeAudit({ action: "load.truck_route_planned", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: l.id, metadata: { distanceM: route.distanceM, warnings: route.warnings.length }, ...meta });
  return toDto(row!, from);
}

/** Deletes routes older than 30 days (HERE's storage limit). */
export async function purgeOldTruckRoutes(now = new Date()): Promise<number> {
  const rows = await getDb()
    .delete(schema.loadTruckRoutes)
    .where(lt(schema.loadTruckRoutes.createdAt, new Date(now.getTime() - KEEP_DAYS * 86_400_000)))
    .returning({ id: schema.loadTruckRoutes.loadId });
  return rows.length;
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startTruckRouteScheduler(intervalMs = 6 * 3600_000) {
  if (timer) return;
  timer = setInterval(() => void purgeOldTruckRoutes().catch((err) => logger.warn("truck_route.purge_failed", {}, err)), intervalMs);
  timer.unref?.();
}

// ---------- truck profiles ----------

const n = (k: keyof typeof TRUCK_LIMITS) =>
  z.coerce
    .number()
    .int()
    .min(TRUCK_LIMITS[k][0])
    .max(TRUCK_LIMITS[k][1]);
export const TruckProfileSchema = z.object({
  heightCm: n("heightCm"),
  widthCm: n("widthCm"),
  lengthCm: n("lengthCm"),
  grossWeightKg: n("grossWeightKg"),
  axleCount: n("axleCount"),
  trailerCount: n("trailerCount"),
  hazmat: z.array(z.enum(HAZMAT)).max(HAZMAT.length).default([])
});

export async function getVehicleTruckProfile(organizationId: string, vehicleId: string): Promise<{ profile: TruckProfile; custom: boolean }> {
  if (!isId(vehicleId)) throw new NotFoundError("Vehicle not found");
  const [v] = await getDb()
    .select({ p: schema.vehicles.truckProfile })
    .from(schema.vehicles)
    .where(and(eq(schema.vehicles.id, vehicleId), eq(schema.vehicles.organizationId, organizationId)))
    .limit(1);
  if (!v) throw new NotFoundError("Vehicle not found");
  return { profile: truckProfileOf(v.p), custom: v.p !== null };
}

/** Saves (or with null, clears back to the standard rig) a vehicle's truck profile. */
export async function setVehicleTruckProfile(ctx: TenantContext, vehicleId: string, profile: TruckProfile | null, meta: Meta): Promise<void> {
  if (!isId(vehicleId)) throw new NotFoundError("Vehicle not found");
  const rows = await getDb()
    .update(schema.vehicles)
    .set({ truckProfile: profile ? truckProfileOf(profile) : null, updatedAt: new Date() })
    .where(and(eq(schema.vehicles.id, vehicleId), eq(schema.vehicles.organizationId, ctx.organizationId)))
    .returning({ id: schema.vehicles.id });
  if (!rows.length) throw new NotFoundError("Vehicle not found");
  await writeAudit({ action: "vehicle.truck_profile_updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "vehicle", targetId: vehicleId, metadata: profile ? { ...profile } : { cleared: true }, ...meta });
}
