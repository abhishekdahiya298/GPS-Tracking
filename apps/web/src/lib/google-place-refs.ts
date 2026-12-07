import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { googlePlaceDetails } from "./google-maps";
import { logger } from "./logger";

/**
 * Google lets us keep a place id for good, but its latitude/longitude for at most 30 days
 * (Places Service Terms B.14.3). Stops and saved places picked from Google search are noted here;
 * a daily job then, for each one older than 29 days:
 *  - a load stop the truck visited → takes the truck's own stop spot (our data) and is forgotten;
 *  - a saved place a person pinned or trucks visited → already our data, forgotten;
 *  - otherwise → refreshed by place id (Place Details), and checked again in 29 days. If Google
 *    can't answer, the position is replaced with our own arrival point when we have one.
 */
const MAX_AGE_DAYS = 29;

/** Records (string), forgets (null) or leaves (undefined) the Google origin of a load's stops. */
export async function noteGoogleStops(organizationId: string, loadId: string, stops: { pickup?: string | null; delivery?: string | null }, now = new Date()): Promise<void> {
  for (const stop of ["pickup", "delivery"] as const) {
    const placeId = stops[stop];
    if (placeId === undefined) continue;
    if (placeId === null) await getDb().execute(sql`delete from google_place_refs where entity = 'load' and entity_id = ${loadId} and stop = ${stop}`);
    else await upsertRef(organizationId, "load", loadId, stop, placeId, now);
  }
}

type Point = { latitude: number; longitude: number; googlePlaceId?: string | null };

/** Keep the original refresh deadline when dispatch moves a stop to another slot. */
export async function noteIntermediatePlaces(org: string, id: string, before: Point[], after: Point[]) {
  const db = getDb();
  const refs = await db.execute<{ stop: string; place_id: string; fetched_at: Date }>(sql`delete from google_place_refs where organization_id = ${org} and entity = 'load' and entity_id = ${id} and stop like 'via:%' returning stop, place_id, fetched_at`);
  for (const [i, s] of after.entries()) {
    const old = refs.find(r => {
      const p = before[Number(r.stop.slice(4))];
      return p && p.latitude === s.latitude && p.longitude === s.longitude;
    });
    const place = s.googlePlaceId ?? old?.place_id;
    if (place) await upsertRef(org, "load", id, "via:" + i, place, old ? new Date(old.fetched_at) : new Date());
  }
}

export async function notePlaceRef(organizationId: string, placeId: string, googlePlaceId: string, now = new Date()): Promise<void> {
  await upsertRef(organizationId, "place", placeId, "place", googlePlaceId, now);
}

async function upsertRef(organizationId: string, entity: "load" | "place", entityId: string, stop: string, placeId: string, now: Date) {
  await getDb().execute(sql`
    insert into google_place_refs (organization_id, entity, entity_id, stop, place_id, fetched_at)
    values (${organizationId}, ${entity}, ${entityId}, ${stop}, ${placeId}, ${now.toISOString()}::timestamptz)
    on conflict (entity, entity_id, stop) do update set place_id = excluded.place_id, fetched_at = excluded.fetched_at
  `);
}

type Ref = { id: string; organization_id: string; entity: "load" | "place"; entity_id: string; stop: string; place_id: string };

/** The daily job. Returns how many were replaced with our data, refreshed, and failed. */
export async function scrubGooglePositions(now = new Date(), fetchImpl: typeof fetch = fetch, limit = 500): Promise<{ replaced: number; refreshed: number; failed: number }> {
  const db = getDb();
  const due = await db.execute<Ref>(sql`select id, organization_id, entity, entity_id, stop, place_id from google_place_refs where fetched_at < ${new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000).toISOString()}::timestamptz order by fetched_at limit ${limit}`);
  const out = { replaced: 0, refreshed: 0, failed: 0 };
  for (const r of due) {
    try {
      if (await replaceWithOurs(r)) {
        await db.execute(sql`delete from google_place_refs where id = ${r.id}`);
        out.replaced++;
        continue;
      }
      const d = await googlePlaceDetails(r.place_id, null, { organizationId: r.organization_id }, fetchImpl);
      if (d) {
        await setPosition(r, d.latitude, d.longitude);
        await db.execute(sql`update google_place_refs set fetched_at = ${now.toISOString()}::timestamptz where id = ${r.id}`);
        out.refreshed++;
      } else if (await replaceWithArrival(r)) {
        await db.execute(sql`delete from google_place_refs where id = ${r.id}`);
        out.replaced++;
      } else out.failed++;
    } catch (err) {
      out.failed++;
      logger.warn("google_refs.scrub_failed", { entity: r.entity }, err);
    }
  }
  return out;
}

async function setPosition(r: Ref, lat: number, lon: number) {
  const db = getDb();
  if (r.entity === "place") await db.execute(sql`update saved_places set latitude = ${lat}, longitude = ${lon}, updated_at = now() where id = ${r.entity_id}`);
  else if (r.stop.startsWith("via:")) {
    const index = r.stop.slice(4);
    await db.execute(sql`update loads set intermediate_stops =
      jsonb_set(jsonb_set(intermediate_stops, array[${index}::text,'latitude'], to_jsonb(${lat}::float8)),
        array[${index}::text,'longitude'], to_jsonb(${lon}::float8))
      where id = ${r.entity_id} and organization_id = ${r.organization_id}
        and exists (select 1 from google_place_refs where id = ${r.id} and place_id = ${r.place_id})`);
  }
  else if (r.stop === "pickup") await db.execute(sql`update loads set pickup_lat = ${lat}, pickup_lon = ${lon} where id = ${r.entity_id}`);
  else await db.execute(sql`update loads set delivery_lat = ${lat}, delivery_lon = ${lon} where id = ${r.entity_id}`);
}

/** Our own data for the same spot: where the truck stopped (load), or a pinned/visited place. */
async function replaceWithOurs(r: Ref): Promise<boolean> {
  const db = getDb();
  if (r.entity === "place") {
    const [p] = await db.execute<{ source: string }>(sql`select source from saved_places where id = ${r.entity_id}`);
    // Gone, pinned by a person, or moved to where trucks stop: nothing of Google's is left.
    return !p || p.source !== "load";
  }
  const [v] = await db.execute<{ latitude: number; longitude: number }>(sql`select latitude, longitude from saved_place_visits where load_id = ${r.entity_id} and stop = ${r.stop} limit 1`);
  if (!v) {
    const [l] = await db.execute<{ id: string }>(sql`select id from loads where id = ${r.entity_id}`);
    return !l;
  }
  await setPosition(r, Number(v.latitude), Number(v.longitude));
  return true;
}

/** Last resort: the position the load recorded on arrival (our data). */
async function replaceWithArrival(r: Ref): Promise<boolean> {
  if (r.entity !== "load") return false;
  const [e] = await getDb().execute<{ latitude: number | null; longitude: number | null }>(
    sql`select latitude, longitude from load_events where load_id = ${r.entity_id} and type in ('arrived_pickup','arrived_delivery')
      and coalesce((detail->>'stopIndex')::int, case type when 'arrived_pickup' then 0 else 1 end) =
        ${r.stop.startsWith("via:") ? Number(r.stop.slice(4)) + 1 : r.stop === "pickup" ? 0 : sql`(select jsonb_array_length(intermediate_stops)+1 from loads where id = ${r.entity_id})`}
      and latitude is not null order by at limit 1`
  );
  if (!e || e.latitude === null || e.longitude === null) return false;
  await setPosition(r, Number(e.latitude), Number(e.longitude));
  return true;
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startGoogleRefsScheduler(intervalMs = 12 * 3600_000) {
  if (timer) return;
  const run = () =>
    scrubGooglePositions()
      .then((r) => (r.replaced || r.refreshed || r.failed) && logger.info("google_refs.scrubbed", r))
      .catch((err) => logger.warn("google_refs.run_failed", {}, err));
  timer = setInterval(run, intervalMs);
  timer.unref?.();
}
