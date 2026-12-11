import { getDb, schema } from "@rio-gps/db";
import { LOAD_RADIUS_MAX_M, LOAD_RADIUS_MIN_M } from "@rio-gps/core/loads";
import type { TenantContext } from "@rio-gps/core";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { ConflictError, NotFoundError } from "./errors";
import { logger } from "./logger";
import { notePlaceRef } from "./google-place-refs";
import { isCoordinateText, placeForBook, placeSpot, stopSpot, type SpotPoint } from "./load-places-model";
import { reverseGeocode } from "./reverse-geocode";

/**
 * The company's own places for load stops (address book): offered first while typing a pickup or
 * delivery. Every stop on a new load is remembered; after a visit, the pin moves to where the
 * company's trucks actually stopped (unless a person set it by hand). This is the company's own
 * data, so it is kept for good and costs nothing to look up.
 */
export interface SavedPlace {
  /** Null for a stop only found on older loads (before the address book existed). */
  id?: string | null;
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
  /** "load" (as typed on a load), "visit" (where trucks stopped), "manual" (pinned by a person). */
  source?: string;
}

type Meta = { ipAddress: string | null; userAgent: string | null };

const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Saved places matching `q` (name or address), most recently used first. The address book first,
 * then stops from older loads it doesn't have yet. Answered from our database, so it can run on
 * every keystroke.
 */
export async function savedPlaces(organizationId: string, q: string, limit = 6): Promise<SavedPlace[]> {
  const s = q.trim().replace(/\s+/g, " ").slice(0, 120);
  const l = like(s);
  const rows = await getDb().execute<{ id: string | null; name: string | null; address: string; latitude: number; longitude: number; source: string | null; used_at: Date }>(sql`
    with book as (
      select id, name, address, latitude, longitude, source, last_used_at as used_at
        from saved_places
       where organization_id = ${organizationId} and (${s.length === 0} or address ilike ${l} or name ilike ${l})
       order by last_used_at desc
       limit ${limit}
    ), stops as (
      select pickup_name as name, pickup_address as address, pickup_lat as latitude, pickup_lon as longitude, created_at
        from loads where organization_id = ${organizationId}
      union all
      select delivery_name, delivery_address, delivery_lat, delivery_lon, created_at
        from loads where organization_id = ${organizationId}
    ), old as (
      select distinct on (lower(address), lower(coalesce(name, ''))) null::uuid as id, name, address, latitude, longitude, null::text as source, created_at as used_at
        from stops
       where (${s.length === 0} or address ilike ${l} or name ilike ${l})
         and not exists (select 1 from saved_places p where p.organization_id = ${organizationId} and lower(coalesce(p.name, '')) = lower(coalesce(stops.name, '')) and lower(p.address) = lower(stops.address))
       order by lower(address), lower(coalesce(name, '')), created_at desc
    )
    select * from (select * from book union all select * from old) x order by used_at desc limit ${limit}
  `);
  return [...rows].map((r) => ({ id: r.id, name: r.name, address: r.address, latitude: Number(r.latitude), longitude: Number(r.longitude), source: r.source ?? "load" }));
}

type Stop = { name: string | null; address: string; latitude: number; longitude: number; radiusM: number; /** From Google search: the new place's position must be refreshed or replaced within 30 days. */ googlePlaceId?: string | null };

/**
 * Remembers a load's stops in the address book (new ones as typed; known ones just marked as used:
 * their pin is not changed by a typed address). Best effort: never fails the load.
 */
export async function rememberStops(organizationId: string, stops: Stop[], now = new Date()): Promise<void> {
  try {
    for (const raw of stops) {
      if (!raw.address.trim()) continue;
      // A stop typed as coordinates: look up its street address (cached; "Pin at …" when none), never a numeric name.
      const found = isCoordinateText(raw.address) ? ((await reverseGeocode(raw.latitude, raw.longitude, fetch, 1_500, { organizationId }).catch(() => null))?.address?.label ?? null) : null;
      const st = { ...raw, ...placeForBook(raw, found) };
      const [row] = await getDb().execute<{ id: string; inserted: boolean }>(sql`
        insert into saved_places (organization_id, name, address, latitude, longitude, radius_m, source, last_used_at)
        values (${organizationId}, ${st.name}, ${st.address}, ${st.latitude}, ${st.longitude}, ${st.radiusM}, 'load', ${now.toISOString()}::timestamptz)
        on conflict (organization_id, lower(coalesce(name, '')), lower(address)) do update set last_used_at = excluded.last_used_at
        returning id, (xmax = 0) as inserted
      `);
      if (row?.inserted && st.googlePlaceId) await notePlaceRef(organizationId, row.id, st.googlePlaceId, now);
    }
  } catch (err) {
    logger.warn("places.remember_failed", { organizationId }, err);
  }
}

// ---------- learning where trucks actually stop ----------

/**
 * For loads whose stops were visited in the last `days`: works out where the truck actually
 * stopped (its stopped positions between arriving and leaving), records the visit, and moves the
 * saved place's pin to the middle of all its visits. Idempotent (one visit per load and stop).
 * Returns the number of new visits.
 */
export async function learnPlaceVisits(now = new Date(), days = 3): Promise<number> {
  const db = getDb();
  const since = new Date(now.getTime() - days * 86_400_000);
  const due = await db.execute<{ load_id: string; stop: "pickup" | "delivery"; arrived_at: Date; left_at: Date }>(sql`
    select l.id as load_id, s.stop, a.at as arrived_at, min(d.at) as left_at
      from loads l
      cross join (values ('pickup'), ('delivery')) s(stop)
      join load_events a on a.load_id = l.id
        and (jsonb_array_length(l.intermediate_stops) = 0 or (a.detail->>'stopIndex')::int = case s.stop when 'pickup' then 0 else jsonb_array_length(l.intermediate_stops) + 1 end)
        and a.type = case s.stop when 'pickup' then 'arrived_pickup' else 'arrived_delivery' end
      join load_events d on d.load_id = l.id and d.at >= a.at
        and ((s.stop = 'pickup' and d.type = 'departed_pickup') or (s.stop = 'delivery' and d.type in ('departed_delivery', 'delivered')))
     where d.at >= ${since.toISOString()}::timestamptz
       and not exists (select 1 from saved_place_visits v where v.load_id = l.id and v.stop = s.stop)
     group by l.id, s.stop, a.at
     limit 200
  `);
  let added = 0;
  for (const r of due) {
    try {
      if (await learnOne(r.load_id, r.stop, new Date(r.arrived_at), new Date(r.left_at))) added++;
    } catch (err) {
      logger.warn("places.learn_failed", { loadId: r.load_id, stop: r.stop }, err);
    }
  }
  return added;
}

async function learnOne(loadId: string, stop: "pickup" | "delivery", from: Date, to: Date): Promise<boolean> {
  const db = getDb();
  const [l] = await db.select().from(schema.loads).where(eq(schema.loads.id, loadId)).limit(1);
  if (!l) return false;
  const planned = stop === "pickup" ? { name: l.pickupName, address: l.pickupAddress, latitude: l.pickupLat, longitude: l.pickupLon, radiusM: l.pickupRadiusM } : { name: l.deliveryName, address: l.deliveryAddress, latitude: l.deliveryLat, longitude: l.deliveryLon, radiusM: l.deliveryRadiusM };
  // Positions during the visit: the truck's tracker (vehicle mode) or the driver's phone.
  const pts =
    l.trackingMode === "vehicle" && l.vehicleId
      ? await db.execute<{ latitude: number; longitude: number; speed_kph: number | null }>(
          sql`select latitude, longitude, speed_kph from location_history where vehicle_id = ${l.vehicleId} and organization_id = ${l.organizationId} and recorded_at between ${from.toISOString()}::timestamptz and ${to.toISOString()}::timestamptz order by recorded_at limit 5000`
        )
      : await db.execute<{ latitude: number; longitude: number; speed_kph: number | null }>(
          sql`select latitude, longitude, speed_kph from load_pings where load_id = ${loadId} and recorded_at between ${from.toISOString()}::timestamptz and ${to.toISOString()}::timestamptz order by recorded_at limit 5000`
        );
  const spot = stopSpot(
    [...pts].map((p): SpotPoint => ({ latitude: Number(p.latitude), longitude: Number(p.longitude), speedKph: p.speed_kph === null ? null : Number(p.speed_kph) })),
    planned
  );
  if (!spot) return false;
  await rememberStops(l.organizationId, [planned], to);
  return db.transaction(async (tx) => {
    const [place] = await tx.execute<{ id: string; source: string }>(
      sql`select id, source from saved_places where organization_id = ${l.organizationId} and lower(coalesce(name, '')) = lower(${planned.name?.trim() ?? ""}) and lower(address) = lower(${planned.address.trim()}) for update`
    );
    if (!place) return false;
    const inserted = await tx
      .insert(schema.savedPlaceVisits)
      .values({ organizationId: l.organizationId, placeId: place.id, loadId, stop, latitude: spot.latitude, longitude: spot.longitude, points: spot.points, at: to })
      .onConflictDoNothing()
      .returning({ id: schema.savedPlaceVisits.id });
    if (!inserted.length) return false;
    // A pin a person set stays where they put it.
    if (place.source !== "manual") {
      const visits = await tx.select({ latitude: schema.savedPlaceVisits.latitude, longitude: schema.savedPlaceVisits.longitude }).from(schema.savedPlaceVisits).where(eq(schema.savedPlaceVisits.placeId, place.id));
      const pin = placeSpot(visits);
      if (pin) await tx.update(schema.savedPlaces).set({ latitude: pin.latitude, longitude: pin.longitude, source: "visit", updatedAt: new Date() }).where(eq(schema.savedPlaces.id, place.id));
    }
    return true;
  });
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Every 30 minutes: learn from finished visits. */
export function startPlacesScheduler(intervalMs = 30 * 60_000) {
  if (timer) return;
  const run = () =>
    learnPlaceVisits()
      .then((n) => n && logger.info("places.learned", { visits: n }))
      .catch((err) => logger.warn("places.learn_run_failed", {}, err));
  timer = setInterval(run, intervalMs);
  timer.unref?.();
}

// ---------- the address book page ----------

export interface PlaceRow extends SavedPlace {
  id: string;
  radiusM: number;
  notes: string | null;
  visits: number;
  lastUsedAt: string;
}

export async function listPlaces(organizationId: string, q = "", limit = 200): Promise<PlaceRow[]> {
  const s = q.trim().slice(0, 120);
  const l = like(s);
  const rows = await getDb().execute<{ id: string; name: string | null; address: string; latitude: number; longitude: number; radius_m: number; source: string; notes: string | null; visits: number; last_used_at: Date }>(sql`
    select p.id, p.name, p.address, p.latitude, p.longitude, p.radius_m, p.source, p.notes, p.last_used_at,
           (select count(*)::int from saved_place_visits v where v.place_id = p.id) as visits
      from saved_places p
     where p.organization_id = ${organizationId} and (${s.length === 0} or p.address ilike ${l} or p.name ilike ${l})
     order by p.last_used_at desc
     limit ${limit}
  `);
  return [...rows].map((r) => ({ id: r.id, name: r.name, address: r.address, latitude: Number(r.latitude), longitude: Number(r.longitude), radiusM: r.radius_m, source: r.source, notes: r.notes, visits: r.visits, lastUsedAt: new Date(r.last_used_at).toISOString() }));
}

export const PlaceInputSchema = z.object({
  name: z.string().trim().max(120).nullish().transform((v) => v || null),
  address: z.string().trim().min(3, "Enter the address").max(300),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  radiusM: z.coerce.number().int().min(LOAD_RADIUS_MIN_M).max(LOAD_RADIUS_MAX_M).default(500),
  notes: z.string().trim().max(500).nullish().transform((v) => v || null)
});
export type PlaceInput = z.infer<typeof PlaceInputSchema>;

function isUnique(err: unknown) {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

/** A place added or pinned by a person: learning never moves its pin. */
export async function createPlace(ctx: TenantContext, input: PlaceInput, meta: Meta): Promise<{ id: string }> {
  try {
    const [row] = await getDb()
      .insert(schema.savedPlaces)
      .values({ organizationId: ctx.organizationId, ...input, source: "manual", updatedBy: ctx.userId })
      .returning({ id: schema.savedPlaces.id });
    await writeAudit({ action: "place.created", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "place", targetId: row!.id, metadata: { name: input.name, address: input.address }, ...meta });
    return { id: row!.id };
  } catch (err) {
    if (isUnique(err)) throw new ConflictError("You already have a place with this name and address");
    throw err;
  }
}

const isId = (id: string) => z.string().uuid().safeParse(id).success;

export async function updatePlace(ctx: TenantContext, id: string, input: PlaceInput, meta: Meta): Promise<void> {
  if (!isId(id)) throw new NotFoundError("Place not found");
  try {
    const rows = await getDb()
      .update(schema.savedPlaces)
      .set({ ...input, source: "manual", updatedBy: ctx.userId, updatedAt: new Date() })
      .where(and(eq(schema.savedPlaces.id, id), eq(schema.savedPlaces.organizationId, ctx.organizationId)))
      .returning({ id: schema.savedPlaces.id });
    if (!rows.length) throw new NotFoundError("Place not found");
  } catch (err) {
    if (isUnique(err)) throw new ConflictError("You already have a place with this name and address");
    throw err;
  }
  await writeAudit({ action: "place.updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "place", targetId: id, metadata: { name: input.name, address: input.address }, ...meta });
}

export async function deletePlace(ctx: TenantContext, id: string, meta: Meta): Promise<void> {
  if (!isId(id)) throw new NotFoundError("Place not found");
  const rows = await getDb()
    .delete(schema.savedPlaces)
    .where(and(eq(schema.savedPlaces.id, id), eq(schema.savedPlaces.organizationId, ctx.organizationId)))
    .returning({ id: schema.savedPlaces.id });
  if (!rows.length) throw new NotFoundError("Place not found");
  await writeAudit({ action: "place.deleted", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "place", targetId: id, metadata: null, ...meta });
}
