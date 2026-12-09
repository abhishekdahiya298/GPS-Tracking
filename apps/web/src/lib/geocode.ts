import { logger } from "./logger";
import { getReadyRedisPublisher } from "./redis";
import { searchTowns, townLabel } from "./towns";
import { meter, type UsageOwner } from "./map-usage";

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
  /** What it is, for the suggestion list: a town, a street address, or a business / landmark. */
  kind?: "town" | "address" | "place";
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

/**
 * A Google Maps link pasted into the address box: the pin's position and the place name are read
 * from the link itself, so any business Google knows can be added without a paid search.
 * Full links ("…/maps/place/Name/@36.2,-115.1,17z/data=…!3d36.24!4d-115.11", "?q=36.2,-115.1").
 */
export function parseMapLink(q: string): GeocodeResult | null {
  let url: URL;
  try {
    url = new URL(q.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)google\.[a-z.]+$/i.test(url.hostname) && url.hostname !== "maps.apple.com") return null;
  const text = decodeURIComponent(url.pathname + url.search);
  // The pin (!3d…!4d…) is the place; "@lat,lng" is only where the map was centred.
  const pin = /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(text) ?? /[?&](?:q|ll|query|destination|daddr)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/.exec(text) ?? /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(text);
  if (!pin) return null;
  const latitude = Number(pin[1]);
  const longitude = Number(pin[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const named = /\/place\/([^/@]+)/.exec(url.pathname);
  const name = named ? decodeURIComponent(named[1]!).replace(/\+/g, " ").trim().slice(0, 120) : null;
  // A dropped pin has its coordinates as the "name".
  return { label: `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, name: name && !/^-?\d/.test(name) ? name : null, latitude, longitude, kind: "place" };
}

/** Short share links (maps.app.goo.gl/…) only say where they lead: follow them, on Google's hosts only. */
async function expandMapLink(q: string, fetchImpl: typeof fetch): Promise<string> {
  let next = q.trim();
  for (let hop = 0; hop < 3; hop++) {
    let url: URL;
    try {
      url = new URL(next);
    } catch {
      return next;
    }
    if (url.protocol !== "https:" || !["maps.app.goo.gl", "goo.gl", "g.co"].includes(url.hostname)) return next;
    const res = await fetchImpl(url, { redirect: "manual", headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(3_000) }).catch(() => null);
    const to = res?.headers.get("location");
    if (!to) return next;
    next = to;
  }
  return next;
}

/** A pasted map link as a stop: the place from the link, with its street address when we can read it. */
async function fromMapLink(q: string, fetchImpl: typeof fetch, owner: UsageOwner | null): Promise<GeocodeResult | null> {
  if (!/^https:\/\//i.test(q.trim())) return null;
  const place = parseMapLink(await expandMapLink(q, fetchImpl));
  if (!place) return null;
  const { reverseGeocode } = await import("./reverse-geocode");
  const found = await reverseGeocode(place.latitude, place.longitude, fetchImpl, 2_500, owner).catch(() => null);
  if (found?.address?.label) return { ...place, label: found.address.label };
  // The street address isn't in yet (the address service answers one spot a second): say the town at least.
  return found?.town ? { ...place, label: `${found.town.name}, ${found.town.region} (${place.label})` } : place;
}

export async function geocode(q: string, fetchImpl: typeof fetch = fetch, owner: UsageOwner | null = null): Promise<GeocodeResult[]> {
  const linked = await fromMapLink(q.slice(0, 2_000), fetchImpl, owner);
  if (linked) return [linked];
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
  meter(owner, "osm", "address_search");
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

/** Full names to codes, so suggestions read "Toronto, ON" like the rest of the app. */
const REGION_CODE: Record<string, string> = {
  Alberta: "AB", "British Columbia": "BC", Manitoba: "MB", "New Brunswick": "NB", "Newfoundland and Labrador": "NL", "Nova Scotia": "NS", Ontario: "ON", "Prince Edward Island": "PE", Quebec: "QC", Québec: "QC", Saskatchewan: "SK", Yukon: "YT", "Northwest Territories": "NT", Nunavut: "NU",
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY"
};

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: { name?: string; housenumber?: string; street?: string; city?: string; town?: string; village?: string; district?: string; county?: string; state?: string; postcode?: string; country?: string; countrycode?: string; osm_key?: string; type?: string };
}

/** One Photon (OpenStreetMap) result as a stop: "6300 Kennedy Rd, Mississauga, ON L5T 2X5, Canada". */
export function fromPhoton(f: PhotonFeature): GeocodeResult | null {
  const p = f.properties ?? {};
  const [lon, lat] = f.geometry?.coordinates ?? [];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (!["US", "CA", "MX"].includes((p.countrycode ?? "").toUpperCase())) return null;
  const city = p.city ?? p.town ?? p.village ?? p.district ?? p.county ?? null;
  const region = [p.state ? (REGION_CODE[p.state] ?? p.state) : null, p.postcode].filter(Boolean).join(" ");
  const isTown = p.type === "city" || p.type === "town" || p.type === "village" || p.osm_key === "place";
  const street = p.street ? [p.housenumber, p.street].filter(Boolean).join(" ") : p.type === "street" ? (p.name ?? null) : null;
  const named = !isTown && p.type !== "street" && p.osm_key !== "highway" && p.name && p.name !== p.street ? p.name : null;
  const label = [street, isTown ? (p.name ?? city) : city, region, p.country].filter(Boolean).join(", ");
  if (!label) return null;
  return { name: named, label, latitude: lat!, longitude: lon!, kind: isTown ? "town" : named ? "place" : "address" };
}

/** Where to look first ("6300 Kennedy Rd" near the driver, not in New York). Rounded to ~10 km. */
export type Near = { latitude: number; longitude: number };

/** Street and business suggestions while typing. Geoapify when its key is set, else OpenStreetMap's Photon. */
async function liveSuggestions(query: string, fetchImpl: typeof fetch, near: Near | null, owner: UsageOwner | null): Promise<GeocodeResult[]> {
  const key = process.env.RIO_GEOAPIFY_KEY;
  if (key) {
    // Geoapify finds nothing for some half-typed street addresses ("6300 kennedy"); Photon does.
    const found = await geoapifySuggestions(query, fetchImpl, near, key, "autocomplete", owner).catch((err: unknown) => {
      logger.warn("geosuggest.geoapify_failed", {}, err);
      return [] as GeocodeResult[];
    });
    if (found.length) return found;
  }
  const photon = await photonSuggestions(query, fetchImpl, near, owner).catch((err: unknown) => {
    logger.warn("geosuggest.photon_failed", {}, err);
    return [] as GeocodeResult[];
  });
  if (photon.length) return photon;
  // Last try for a street number ("6300 kennedy"): a full address search, which knows house
  // numbers that type-ahead indexes miss. Geoapify's when there is a key, else OpenStreetMap's.
  if (/^\d/.test(query)) {
    if (key) {
      const found = await geoapifySuggestions(query, fetchImpl, near, key, "search", owner).catch(() => [] as GeocodeResult[]);
      if (found.length) return found;
    }
    return (await geocode(query, fetchImpl, owner)).map((r) => ({ ...r, kind: r.kind ?? ("address" as const) }));
  }
  return [];
}

async function geoapifySuggestions(query: string, fetchImpl: typeof fetch, near: Near | null, key: string, api: "autocomplete" | "search" = "autocomplete", owner: UsageOwner | null = null): Promise<GeocodeResult[]> {
  meter(owner, "geoapify", api === "search" ? "address_search" : "place_search");
  const url = `https://api.geoapify.com/v1/geocode/${api}?${new URLSearchParams({ text: query, filter: "countrycode:us,ca,mx", format: "json", limit: "6", lang: "en", apiKey: key, ...(near ? { bias: `proximity:${near.longitude},${near.latitude}` } : {}) })}`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`geoapify ${res.status}`);
  const rows = ((await res.json()) as { results?: GeoapifyRow[] }).results ?? [];
  return rows
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon) && (r.formatted || r.address_line1))
    .map((r) => {
      const isTown = r.result_type === "city" || r.result_type === "postcode";
      // A named business or landmark ("Fairmont Royal York"): the name, then its full address.
      // Anything else: the full address ("100 Front Street West, Toronto, ON …").
      const named = Boolean(r.name) && (r.result_type === "amenity" || r.result_type === "building");
      return { name: named ? r.name! : null, label: (named && r.address_line2) || r.formatted || r.address_line1 || "", latitude: r.lat!, longitude: r.lon!, kind: isTown ? ("town" as const) : named ? ("place" as const) : ("address" as const) };
    });
}

/** Photon is built for search-as-you-type on OpenStreetMap data; limited to North America. */
async function photonSuggestions(query: string, fetchImpl: typeof fetch, near: Near | null, owner: UsageOwner | null = null): Promise<GeocodeResult[]> {
  meter(owner, "osm", "place_search");
  const url = `https://photon.komoot.io/api/?${new URLSearchParams({ q: query, limit: "8", lang: "en", bbox: "-170,14,-50,72", ...(near ? { lat: String(near.latitude), lon: String(near.longitude), zoom: "9", location_bias_scale: "0.4" } : {}) })}`;
  const res = await fetchImpl(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(2_500) });
  if (!res.ok) throw new Error(`photon ${res.status}`);
  const feats = ((await res.json()) as { features?: PhotonFeature[] }).features ?? [];
  return feats.map(fromPhoton).filter((r): r is GeocodeResult => r !== null);
}

/**
 * Suggestions while typing, like a map app: towns from our own list at once (no outside service),
 * then streets and businesses from the address service. Street numbers first when the text starts
 * with one ("6300 kennedy"), towns first otherwise. Cached 7 days per text.
 */
export async function suggestPlaces(q: string, fetchImpl: typeof fetch = fetch, waitMs = 1_800, nearIn: Near | null = null, owner: UsageOwner | null = null): Promise<{ live: boolean; results: GeocodeResult[] }> {
  const linked = await fromMapLink(q.slice(0, 2_000), fetchImpl, owner);
  if (linked) return { live: true, results: [linked] };
  const near = nearIn && Number.isFinite(nearIn.latitude) && Number.isFinite(nearIn.longitude) ? { latitude: Math.round(nearIn.latitude * 10) / 10, longitude: Math.round(nearIn.longitude * 10) / 10 } : null;
  const query = q.trim().replace(/\s+/g, " ").slice(0, 200);
  if (query.length < 2) return { live: true, results: [] };
  const coords = parseCoordinates(query);
  if (coords) return { live: true, results: [{ ...coords, kind: "address" }] };
  const streetFirst = /^\d/.test(query);
  const towns: GeocodeResult[] = streetFirst ? [] : searchTowns(query, 3).map((t) => ({ name: null, label: townLabel(t), latitude: t.latitude, longitude: t.longitude, kind: "town" as const }));
  if (query.length < 3) return { live: true, results: towns };
  const cacheKey = `geosuggest:v5:${process.env.RIO_GEOAPIFY_KEY ? "g" : "p"}:${near ? `${near.latitude},${near.longitude}` : "-"}:${query.toLowerCase()}`;
  let live: GeocodeResult[] | null = null;
  try {
    const cached = await (await getReadyRedisPublisher()).get(cacheKey);
    if (cached) live = JSON.parse(cached) as GeocodeResult[];
  } catch {
    // cache is optional
  }
  if (!live) {
    const lookup = liveSuggestions(query, fetchImpl, near, owner).then(
      async (found) => {
        try {
          // Nothing found is remembered only briefly (the service may have been having a moment).
          await (await getReadyRedisPublisher()).set(cacheKey, JSON.stringify(found), "EX", found.length ? CACHE_SECONDS : 600);
        } catch {
          // ignore
        }
        return found;
      },
      (err: unknown) => {
        logger.warn("geosuggest.failed", {}, err);
        return [] as GeocodeResult[];
      }
    );
    // Towns must not wait on a slow service: after a moment answer with them; the lookup carries
    // on and fills the cache, so the next letter typed gets streets too.
    let timer: ReturnType<typeof setTimeout> | undefined;
    live = await Promise.race([lookup, new Promise<GeocodeResult[]>((r) => (timer = setTimeout(() => r([]), waitMs)))]);
    clearTimeout(timer);
  }
  // The same town from both lists shows once (ours, with its province code).
  const same = (a: GeocodeResult, b: GeocodeResult) => Math.abs(a.latitude - b.latitude) < 0.05 && Math.abs(a.longitude - b.longitude) < 0.05;
  const others = live.filter((r) => !(r.kind === "town" && towns.some((t) => same(t, r))));
  return { live: true, results: [...towns, ...others].slice(0, 8) };
}
