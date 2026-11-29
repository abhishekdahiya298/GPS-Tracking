import { logger } from "./logger";
import { getReadyRedisPublisher } from "./redis";

/**
 * Address search for load stops, through OpenStreetMap's Nominatim. Nominatim's usage policy
 * allows at most one request per second with an identifying User-Agent, and asks that results
 * be cached; both are done here (a shared per-second slot and a 7-day cache in Redis).
 * Coordinates typed as "lat, lon" are answered directly without a lookup.
 */
export interface GeocodeResult {
  /** Clean postal-style address: "100 Front Street West, Toronto, ON M5J 1E3, Canada". */
  label: string;
  /** A business or landmark name when the result is one (e.g. "Fairmont Royal York"). */
  name?: string | null;
  latitude: number;
  longitude: number;
}

const ENDPOINT = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "RIO GPS load tracking (support@riogps.com)";
const CACHE_SECONDS = 7 * 24 * 3600;

export interface NominatimRow {
  display_name?: string;
  name?: string;
  lat?: string;
  lon?: string;
  address?: Record<string, string>;
}

/**
 * Builds "street, city, ST postcode, country" from Nominatim's address parts, instead of its
 * long display name ("…, Urban agglomeration of Montreal, Montreal (administrative region), …").
 * Falls back to the display name when the parts are missing.
 */
export function cleanAddress(r: NominatimRow): { label: string; name: string | null } {
  const a = r.address ?? {};
  const street = [a.house_number, a.road].filter(Boolean).join(" ");
  const city = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.municipality ?? a.suburb ?? a.county ?? null;
  const iso = a["ISO3166-2-lvl4"];
  const state = iso && /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(iso) ? iso.split("-")[1]! : (a.state ?? null);
  const region = [state, a.postcode].filter(Boolean).join(" ");
  const label = [street, city, region, a.country].filter(Boolean).join(", ");
  const name = r.name && r.name !== a.road && r.name !== city ? r.name : null;
  if (!city && !street) return { label: String(r.display_name ?? ""), name };
  return { label, name };
}

export function parseCoordinates(q: string): GeocodeResult | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q);
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { label: `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, latitude, longitude };
}

/**
 * Waits (up to ~3 s) for the server-wide OpenStreetMap slot: one request a second, as its usage
 * policy requires. Returns false if no slot came free, so the caller can answer "try again"
 * instead of breaking the limit (which gets the server blocked and shows no addresses at all).
 */
export async function waitForSlot(): Promise<boolean> {
  try {
    const redis = await getReadyRedisPublisher();
    for (let i = 0; i < 12; i++) {
      if ((await redis.set("geocode:slot", "1", "PX", 1_100, "NX")) === "OK") return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  } catch {
    // Without Redis there is no shared slot; the per-user limit still bounds the rate.
    return true;
  }
}

export async function geocode(q: string, fetchImpl: typeof fetch = fetch): Promise<GeocodeResult[]> {
  const query = q.trim().replace(/\s+/g, " ").slice(0, 200);
  if (query.length < 3) return [];
  const coords = parseCoordinates(query);
  if (coords) return [coords];

  const cacheKey = `geocode:v2:${query.toLowerCase()}`;
  try {
    const cached = await (await getReadyRedisPublisher()).get(cacheKey);
    if (cached) return JSON.parse(cached) as GeocodeResult[];
  } catch {
    // cache is optional
  }

  await waitForSlot();
  const url = `${ENDPOINT}?${new URLSearchParams({ q: query, format: "jsonv2", limit: "6", countrycodes: "us,ca,mx", addressdetails: "1" })}`;
  let results: GeocodeResult[];
  try {
    const res = await fetchImpl(url, { headers: { "user-agent": USER_AGENT, "accept-language": "en" }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) {
      logger.warn("geocode.http_error", { status: res.status });
      return [];
    }
    const rows = (await res.json()) as NominatimRow[];
    results = rows
      .map((r) => ({ ...cleanAddress(r), latitude: Number(r.lat), longitude: Number(r.lon) }))
      .filter((r) => r.label && Number.isFinite(r.latitude) && Number.isFinite(r.longitude));
  } catch (err) {
    logger.warn("geocode.failed", {}, err);
    return [];
  }
  try {
    await (await getReadyRedisPublisher()).set(cacheKey, JSON.stringify(results), "EX", CACHE_SECONDS);
  } catch {
    // ignore
  }
  return results;
}

interface GeoapifyRow {
  name?: string;
  formatted?: string;
  address_line1?: string;
  address_line2?: string;
  result_type?: string;
  lat?: number;
  lon?: number;
}

/**
 * Suggestions while typing, through Geoapify's autocomplete (made for this; OpenStreetMap's own
 * Nominatim service does not allow type-ahead use). Returns `live: false` when no key is set,
 * and the form then searches only when the user presses Enter.
 */
export async function suggestPlaces(q: string, fetchImpl: typeof fetch = fetch): Promise<{ live: boolean; results: GeocodeResult[] }> {
  const key = process.env.RIO_GEOAPIFY_KEY;
  const query = q.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!key) return { live: false, results: [] };
  if (query.length < 3) return { live: true, results: [] };
  const coords = parseCoordinates(query);
  if (coords) return { live: true, results: [coords] };
  const cacheKey = `geosuggest:v1:${query.toLowerCase()}`;
  try {
    const cached = await (await getReadyRedisPublisher()).get(cacheKey);
    if (cached) return { live: true, results: JSON.parse(cached) as GeocodeResult[] };
  } catch {
    // cache is optional
  }
  try {
    const url = `https://api.geoapify.com/v1/geocode/autocomplete?${new URLSearchParams({ text: query, filter: "countrycode:us,ca,mx", format: "json", limit: "6", lang: "en", apiKey: key })}`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) {
      logger.warn("geosuggest.http_error", { status: res.status });
      return { live: true, results: [] };
    }
    const rows = ((await res.json()) as { results?: GeoapifyRow[] }).results ?? [];
    const results = rows
      .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon) && (r.formatted || r.address_line1))
      .map((r) => {
        const isPlace = r.result_type === "amenity" || r.result_type === "building";
        return { name: isPlace && r.name ? r.name : null, label: (isPlace && r.address_line2) || r.formatted || r.address_line1 || "", latitude: r.lat!, longitude: r.lon! };
      });
    try {
      await (await getReadyRedisPublisher()).set(cacheKey, JSON.stringify(results), "EX", CACHE_SECONDS);
    } catch {
      // ignore
    }
    return { live: true, results };
  } catch (err) {
    logger.warn("geosuggest.failed", {}, err);
    return { live: true, results: [] };
  }
}
