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

/** The address search (Enter / "Search addresses"): a pasted link, a pasted stop with a name, US street numbers. */
export async function geocode(q: string, fetchImpl: typeof fetch = fetch, owner: UsageOwner | null = null): Promise<GeocodeResult[]> {
  const linked = await fromMapLink(q.slice(0, 2_000), fetchImpl, owner);
  if (linked) return [linked];
  const stop = splitStopText(q);
  const [main, census, named] = await Promise.all([
    osmGeocode(stop.address, fetchImpl, owner),
    usCensusLookup(stop.address, fetchImpl),
    stop.name ? osmGeocode(`${stop.name} ${stop.place}`.trim(), fetchImpl, owner).then((r) => r.map((x) => ({ ...x, kind: "place" as const }))) : Promise.resolve([] as GeocodeResult[])
  ]);
  return rankStopResults(stop, main, census, named).slice(0, 8);
}

async function osmGeocode(q: string, fetchImpl: typeof fetch, owner: UsageOwner | null): Promise<GeocodeResult[]> {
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
  const stop = splitStopText(q);
  // Plain typing ("toronto", "6300 kennedy"): the usual type-ahead, unchanged.
  if (!stop.name && !stop.us) return basicSuggest(q, fetchImpl, waitMs, nearIn, owner);
  const street = stop.number ? stop.address.replace(stop.number, "").trim() : null;
  const [main, census, named, streetOnly] = await Promise.all([
    basicSuggest(stop.address, fetchImpl, waitMs, nearIn, owner),
    usCensusLookup(stop.address, fetchImpl),
    // Sites are found by name ("Amazon ABE8"); the full search knows businesses better than type-ahead.
    stop.name ? osmGeocode(`${stop.name} ${stop.place}`.trim(), fetchImpl, owner).then((r) => r.map((x) => ({ ...x, kind: "place" as const }))) : Promise.resolve([] as GeocodeResult[]),
    // The street itself, for when nobody knows that house number.
    street ? basicSuggest(street, fetchImpl, waitMs, nearIn, owner).then((r) => r.results.filter((x) => x.kind !== "town")) : Promise.resolve([] as GeocodeResult[])
  ]);
  return { live: main.live, results: rankStopResults(stop, [...main.results, ...streetOnly], census, named).slice(0, 8) };
}

async function basicSuggest(q: string, fetchImpl: typeof fetch, waitMs: number, nearIn: Near | null, owner: UsageOwner | null): Promise<{ live: boolean; results: GeocodeResult[] }> {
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

// ---------- stops pasted from a rate confirmation ----------

const US_STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR".split(" "));
/** Words that put a number in a road's name ("Highway 7", "County Road 42"), not a house number. */
const ROAD_WORD = /(?:^|\s)(?:highway|hwy|route|rte|rr|road|rd|street|st|avenue|ave|county road|cr|interstate|i|us|sr|unit|suite|ste|apt|exit|lot|dock|door|building|bldg|po box|box)\.?$/i;

const STREET_TYPE = /^(?:st|street|rd|road|ave|av|avenue|blvd|boulevard|dr|drive|ln|lane|ct|court|pl|place|pkwy|parkway|hwy|highway|way|cir|circle|ter|terrace|trl|trail|crk|creek|pike|tpke|turnpike|expy|expressway|fwy|freeway)\.?$/i;

export interface StopText {
  /** Company or site in front of the street ("TEB3", "ABE8 Amazon"), or null. */
  name: string | null;
  /** From the house number on ("2651 Oldmans Crk Rd, Swedesboro, NJ, 08085"). */
  address: string;
  /** Town, state and ZIP part, to search the name near ("Swedesboro, NJ, 08085"). */
  place: string;
  /** House number, when there is one. */
  number: string | null;
  /** A US street address the Census address service can place exactly. */
  us: boolean;
}

/**
 * A stop as dispatchers paste it from a rate confirmation: "TEB3 2651 Oldmans Crk Rd Swedesboro,
 * NJ, 08085", often on several lines. The name in front stops address services finding anything,
 * so it is split off (and kept as the stop's name).
 */
export function splitStopText(q: string): StopText {
  const text = q.replace(/[\r\n\t]+/g, ", ").replace(/\s+/g, " ").replace(/\s*,\s*(,\s*)+/g, ", ").replace(/^[\s,]+|[\s,]+$/g, "").slice(0, 300);
  const re = /(?:^|[\s,])(\d{1,6}[A-Za-z]?)\s+(?=[A-Za-z])/g;
  let name: string | null = null;
  let address = text;
  let number: string | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const at = m.index + (m[0].length - m[0].trimStart().length);
    const before = text.slice(0, at).replace(/[\s,]+$/, "");
    if (ROAD_WORD.test(before)) continue;
    number = m[1]!;
    if (at > 0 && /[A-Za-z]/.test(before)) {
      name = before.slice(0, 120);
      address = text.slice(at);
    }
    break;
  }
  const comma = address.indexOf(",");
  const zip = /\b\d{5}(?:-\d{4})?\b/.exec(address.slice(number ? number.length : 0));
  const state = [...address.matchAll(/\b([A-Z]{2})\b/g)].map((x) => x[1]!).find((c) => US_STATES.has(c));
  // The town: after the street type in the first part ("…Rowland St City of Industry"), then what follows the comma.
  const street = comma > 0 ? address.slice(0, comma) : address;
  const words = street.split(" ");
  let cut = -1;
  words.forEach((w, i) => {
    if (i > 0 && STREET_TYPE.test(w)) cut = i;
  });
  const town = cut >= 0 ? words.slice(cut + 1).join(" ") : "";
  const place = [town, comma > 0 ? address.slice(comma + 1).trim() : ""].filter(Boolean).join(", ");
  const us = !!number && !!(zip || state) && !/\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/i.test(address);
  // Keep the name only when the rest really is an address (a town, state or ZIP after the street).
  if (name && !(comma > 0 || zip || state)) return { name: null, address: text, place: "", number, us: false };
  return { name, address, place, number, us };
}

const SUFFIX: Record<string, string> = { ln: "LN", lane: "LN", st: "ST", street: "ST", rd: "RD", road: "RD", ave: "AVE", av: "AVE", avenue: "AVE", blvd: "BLVD", boulevard: "BLVD", dr: "DR", drive: "DR", ct: "CT", court: "CT", pl: "PL", place: "PL", pkwy: "PKWY", parkway: "PKWY", hwy: "HWY", highway: "HWY", way: "WAY", cir: "CIR", circle: "CIR", ter: "TER", terrace: "TER", trl: "TRL", trail: "TRL", crk: "CRK", creek: "CRK" };
/** The street type the dispatcher typed (Ln, St…), to notice when the address service matched another street. */
function typedSuffix(address: string): string | null {
  const street = address.split(",")[0] ?? "";
  const words = street.toLowerCase().replace(/\./g, "").split(/\s+/).reverse();
  for (const w of words) if (SUFFIX[w] && SUFFIX[w] !== "CRK") return SUFFIX[w]!;
  return null;
}

const title = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw|Po)\b/g, (c) => c.toUpperCase());

/**
 * US Census Bureau address service (free, no key): knows house-number ranges on every US street,
 * so "2651 Oldmans Crk Rd" lands on the right spot where OpenStreetMap has no such number.
 */
export async function usCensusLookup(address: string, fetchImpl: typeof fetch = fetch): Promise<(GeocodeResult & { suffix: string | null })[]> {
  const stop = splitStopText(address);
  if (!stop.us) return [];
  const one = stop.address.slice(0, 200);
  const key = `geocensus:v1:${one.toLowerCase()}`;
  try {
    const hit = await (await getReadyRedisPublisher()).get(key);
    if (hit) return JSON.parse(hit) as (GeocodeResult & { suffix: string | null })[];
  } catch {
    // cache is optional
  }
  let found: (GeocodeResult & { suffix: string | null })[] = [];
  try {
    const url = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${new URLSearchParams({ address: one, benchmark: "Public_AR_Current", format: "json" })}`;
    const res = await fetchImpl(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(3_500) });
    if (!res.ok) return [];
    type Match = { matchedAddress?: string; coordinates?: { x?: number; y?: number }; addressComponents?: { suffixType?: string; zip?: string; state?: string; city?: string } };
    const matches = ((await res.json()) as { result?: { addressMatches?: Match[] } }).result?.addressMatches ?? [];
    found = matches
      .filter((m) => Number.isFinite(m.coordinates?.x) && Number.isFinite(m.coordinates?.y) && m.matchedAddress)
      .slice(0, 3)
      .map((m) => {
        // "2651 OLDMANS CREEK RD, SWEDESBORO, NJ, 08085" -> "2651 Oldmans Creek Rd, Swedesboro, NJ 08085"
        const parts = m.matchedAddress!.split(",").map((x) => x.trim());
        const zip = parts.length >= 4 ? parts.pop()! : "";
        const st = parts.length >= 3 ? parts.pop()! : "";
        const label = `${parts.map(title).join(", ")}, ${st}${zip ? ` ${zip}` : ""}, United States`;
        return { label, latitude: m.coordinates!.y!, longitude: m.coordinates!.x!, kind: "address" as const, suffix: m.addressComponents?.suffixType?.toUpperCase() || null };
      });
  } catch (err) {
    logger.warn("geocode.census_failed", {}, err);
    return [];
  }
  try {
    await (await getReadyRedisPublisher()).set(key, JSON.stringify(found), "EX", found.length ? CACHE_SECONDS : 3_600);
  } catch {
    // ignore
  }
  return found;
}

/**
 * One list for a pasted stop: the exact street number first (Census when its street matches what
 * was typed, or an OpenStreetMap address with that number), then the street, then places with the
 * pasted name nearby. The pasted name becomes the stop's name on address results.
 */
export function rankStopResults(stop: StopText, main: GeocodeResult[], census: (GeocodeResult & { suffix?: string | null })[], named: GeocodeResult[]): GeocodeResult[] {
  const typed = typedSuffix(stop.address);
  const houseOf = (r: GeocodeResult) => /^(\d{1,6}[A-Za-z]?)\s/.exec(r.label)?.[1] ?? null;
  const sameStreet = (c: { suffix?: string | null }) => !typed || !c.suffix || c.suffix === typed;
  const withName = (r: GeocodeResult): GeocodeResult => (stop.name && r.kind !== "place" && r.kind !== "town" && !r.name ? { ...r, name: stop.name } : r);
  const plain = (r: GeocodeResult & { suffix?: string | null }): GeocodeResult => {
    const { suffix: _s, ...rest } = r;
    void _s;
    return rest;
  };
  const exactCensus = census.filter(sameStreet).map(plain);
  // Same house number on another street type ("309 Cedar St" for "309 Cedar Ln") is a different place: left out.
  const otherStreet = (r: GeocodeResult) => !!typed && !!houseOf(r) && !!typedSuffix(r.label) && typedSuffix(r.label) !== typed;
  const kept = main.filter((r) => !otherStreet(r));
  const exactOsm = kept.filter((r) => stop.number && houseOf(r) === stop.number);
  const otherOsm = kept.filter((r) => !exactOsm.includes(r) && !(stop.number && houseOf(r) && houseOf(r) !== stop.number && exactCensus.length));
  // A Census answer on another street ("309 Cedar St" for "309 Cedar Ln") is a different place: left out.
  const otherCensus: GeocodeResult[] = [];
  const out: GeocodeResult[] = [];
  const near = (a: GeocodeResult, b: GeocodeResult) => Math.abs(a.latitude - b.latitude) < 0.0008 && Math.abs(a.longitude - b.longitude) < 0.0008;
  // The same street in several pieces shows once.
  const dup = (o: GeocodeResult, r: GeocodeResult) => near(o, r) || (!houseOf(r) && o.label === r.label);
  const nameMatches = named.filter((r) => r.name);
  for (const r of [...exactCensus, ...exactOsm].map(withName)) if (!out.some((o) => dup(o, r))) out.push(r);
  // A site found by its own name ("Amazon Fulfillment Center ABE8") beats the bare street.
  for (const r of nameMatches) if (!out.some((o) => dup(o, r))) out.push(r);
  for (const r of [...otherOsm, ...otherCensus].map(withName)) if (!out.some((o) => dup(o, r))) out.push(r);
  for (const r of named) if (!out.some((o) => dup(o, r))) out.push(r);
  return out;
}
