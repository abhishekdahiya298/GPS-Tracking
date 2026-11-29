import { sql } from "drizzle-orm";
import { getDb } from "@rio-gps/db";

/** A stop this company used on an earlier load: offered first while typing a new pickup or delivery. */
export interface SavedPlace {
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
}

/**
 * The company's own pickup and delivery places from past loads that match `q` (name or address),
 * most recently used first. Answered from our database, so it can run on every keystroke.
 */
export async function savedPlaces(organizationId: string, q: string, limit = 6): Promise<SavedPlace[]> {
  const s = q.trim().replace(/\s+/g, " ").slice(0, 120);
  const like = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await getDb().execute<{ name: string | null; address: string; latitude: number; longitude: number }>(sql`
    with stops as (
      select pickup_name as name, pickup_address as address, pickup_lat as latitude, pickup_lon as longitude, created_at
        from loads where organization_id = ${organizationId}
      union all
      select delivery_name, delivery_address, delivery_lat, delivery_lon, created_at
        from loads where organization_id = ${organizationId}
    ), hits as (
      select distinct on (lower(address), lower(coalesce(name, ''))) name, address, latitude, longitude, created_at
        from stops
       where ${s.length === 0} or address ilike ${like} or name ilike ${like}
       order by lower(address), lower(coalesce(name, '')), created_at desc
    )
    select name, address, latitude, longitude from hits order by created_at desc limit ${limit}
  `);
  return [...rows].map((r) => ({ name: r.name, address: r.address, latitude: Number(r.latitude), longitude: Number(r.longitude) }));
}
