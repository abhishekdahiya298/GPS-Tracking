// Server code only (the list is ~1.2 MB): never import this from a client component.
import data from "./data/na-towns.json";

/**
 * Our own list of US, Canadian and Mexican towns (GeoNames, about 26,700 places with 1,000+
 * people). It answers two questions without any outside service, so it works when the address
 * service is off, busy or not set up (e.g. local development):
 *  - "where is this?" for a position: the town it is in, or the nearest one ("8 km W of …");
 *  - "which towns start with …?" while typing a pickup or delivery.
 */
export interface Town {
  name: string;
  /** State / province code: "ON", "NY", "NL" (Nuevo León). */
  region: string;
  country: "US" | "CA" | "MX";
  latitude: number;
  longitude: number;
  population: number;
}

export interface NearTown {
  name: string;
  region: string;
  country: Town["country"];
  /** Straight-line distance from the town's centre, km (one decimal). */
  km: number;
  /** Compass direction from the town to the position: "N", "NE"… */
  dir: string;
  /** The position is inside the town (close to its centre for its size). */
  inside: boolean;
}

interface Row extends Town {
  key: string;
}

let rows: Row[] | null = null;
let grid: Map<string, Row[]> | null = null;

/** Lower case, no accents, single spaces: "Montréal" → "montreal". */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const cell = (lat: number, lon: number) => `${Math.floor(lat)},${Math.floor(lon)}`;

function load(): Row[] {
  if (rows) return rows;
  const out: Row[] = [];
  const g = new Map<string, Row[]>();
  for (const line of (data as { rows: string }).rows.split("\n")) {
    const [name, region, country, la, lo, pop] = line.split("\t");
    if (!name || !region || !country) continue;
    const r: Row = { name, region, country: country as Town["country"], latitude: Number(la), longitude: Number(lo), population: Number(pop) || 0, key: fold(name) };
    out.push(r);
    const k = cell(r.latitude, r.longitude);
    const list = g.get(k);
    if (list) list.push(r);
    else g.set(k, [r]);
  }
  rows = out;
  grid = g;
  return out;
}

function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

const DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
function compass(fromLat: number, fromLon: number, toLat: number, toLon: number): string {
  const rad = Math.PI / 180;
  const y = Math.sin((toLon - fromLon) * rad) * Math.cos(toLat * rad);
  const x = Math.cos(fromLat * rad) * Math.sin(toLat * rad) - Math.sin(fromLat * rad) * Math.cos(toLat * rad) * Math.cos((toLon - fromLon) * rad);
  const deg = (Math.atan2(y, x) / rad + 360) % 360;
  return DIRS[Math.round(deg / 45) % 8]!;
}

/** How far from the centre still counts as "in" a town: bigger towns reach further. */
export const townRadiusKm = (population: number) => 2 + 3 * Math.log10(Math.max(1, population / 1000));

/** Farthest a town is named for a position (open highway in the prairies or the desert). */
const MAX_KM = 80;

/**
 * The town a position is in (the biggest one whose area holds it, so the middle of Toronto is
 * "Toronto" and not a suburb), else the nearest town within 80 km. Null outside North America.
 */
export function nearestTown(lat: number, lon: number): NearTown | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  load();
  let inside: { r: Row; d: number } | null = null;
  let nearest: { r: Row; d: number } | null = null;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      for (const r of grid!.get(cell(lat + a, lon + b)) ?? []) {
        const d = km(lat, lon, r.latitude, r.longitude);
        if (d <= townRadiusKm(r.population) && (!inside || r.population > inside.r.population)) inside = { r, d };
        if (!nearest || d < nearest.d) nearest = { r, d };
      }
    }
  const pick = inside ?? (nearest && nearest.d <= MAX_KM ? nearest : null);
  if (!pick) return null;
  const { r, d } = pick;
  return { name: r.name, region: r.region, country: r.country, km: Math.round(d * 10) / 10, dir: compass(r.latitude, r.longitude, lat, lon), inside: Boolean(inside) };
}

/**
 * Towns whose name starts with what was typed (accents and case ignored), biggest first.
 * "london on" or "london, ontario" narrows to that state / province code.
 */
export function searchTowns(q: string, limit = 4): Town[] {
  const words = fold(q);
  if (words.length < 2) return [];
  const all = load();
  // A trailing two-to-five letter word may be the state or province: "springfield il".
  const m = /^(.*\S)\s+([a-z]{2,5})$/.exec(words);
  const tries: { name: string; region: string | null }[] = [{ name: words, region: null }];
  if (m) tries.unshift({ name: m[1]!, region: m[2]!.toUpperCase() });
  for (const t of tries) {
    const out: Town[] = [];
    for (const r of all) {
      if (!r.key.startsWith(t.name)) continue;
      if (t.region && r.region !== t.region) continue;
      out.push({ name: r.name, region: r.region, country: r.country, latitude: r.latitude, longitude: r.longitude, population: r.population });
      if (out.length >= limit) break;
    }
    if (out.length) return out;
  }
  return [];
}

const COUNTRY: Record<Town["country"], string> = { US: "USA", CA: "Canada", MX: "Mexico" };
/** "London, ON, Canada" */
export const townLabel = (t: Pick<Town, "name" | "region" | "country">) => `${t.name}, ${t.region}, ${COUNTRY[t.country]}`;
