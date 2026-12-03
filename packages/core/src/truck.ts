/**
 * Truck profiles and truck-safe routing (HERE Routing API v8, transportMode=truck). Pure, no I/O:
 * builds the request parameters and reads the answer. Used by the server and shown in the apps.
 *
 * HERE units: height, width and length in centimetres; weights in kilograms.
 */

export const HAZMAT = ["explosive", "gas", "flammable", "combustible", "organic", "poison", "radioactive", "corrosive", "poisonousInhalation", "harmfulToWater", "other"] as const;
export type Hazmat = (typeof HAZMAT)[number];

export const HAZMAT_LABEL: Record<Hazmat, string> = {
  explosive: "Explosives",
  gas: "Gas",
  flammable: "Flammable",
  combustible: "Combustible",
  organic: "Organic",
  poison: "Poison",
  radioactive: "Radioactive",
  corrosive: "Corrosive",
  poisonousInhalation: "Poisonous if inhaled",
  harmfulToWater: "Harmful to water",
  other: "Other hazardous goods"
};

export interface TruckProfile {
  heightCm: number;
  widthCm: number;
  lengthCm: number;
  /** Gross weight including trailers and load (kg). */
  grossWeightKg: number;
  axleCount: number;
  trailerCount: number;
  hazmat: Hazmat[];
}

/**
 * A North American tractor with a 53 ft trailer, fully loaded: 13 ft 6 in high, 8 ft 6 in wide,
 * about 72 ft long, 80,000 lb, 5 axles. Used when a vehicle has no profile of its own.
 */
export const DEFAULT_TRUCK: TruckProfile = { heightCm: 411, widthCm: 259, lengthCm: 2195, grossWeightKg: 36_287, axleCount: 5, trailerCount: 1, hazmat: [] };

/** Sensible limits for a road vehicle in Canada and the US (rejects typos like 4,110 cm). */
export const TRUCK_LIMITS = {
  heightCm: [150, 500],
  widthCm: [150, 400],
  lengthCm: [300, 4_000],
  grossWeightKg: [1_000, 100_000],
  axleCount: [2, 14],
  trailerCount: [0, 4]
} as const;

const clamp = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
};

/** A stored profile (JSON) as a full, safe profile; missing parts come from the standard truck. */
export function truckProfileOf(raw: unknown): TruckProfile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const hazmat = Array.isArray(r.hazmat) ? [...new Set(r.hazmat.filter((h): h is Hazmat => (HAZMAT as readonly string[]).includes(String(h))))] : [];
  return {
    heightCm: clamp(r.heightCm, TRUCK_LIMITS.heightCm, DEFAULT_TRUCK.heightCm),
    widthCm: clamp(r.widthCm, TRUCK_LIMITS.widthCm, DEFAULT_TRUCK.widthCm),
    lengthCm: clamp(r.lengthCm, TRUCK_LIMITS.lengthCm, DEFAULT_TRUCK.lengthCm),
    grossWeightKg: clamp(r.grossWeightKg, TRUCK_LIMITS.grossWeightKg, DEFAULT_TRUCK.grossWeightKg),
    axleCount: clamp(r.axleCount, TRUCK_LIMITS.axleCount, DEFAULT_TRUCK.axleCount),
    trailerCount: clamp(r.trailerCount, TRUCK_LIMITS.trailerCount, DEFAULT_TRUCK.trailerCount),
    hazmat
  };
}

/** "13 ft 6 in" / "4.11 m". */
export function formatHeight(cm: number, system: "imperial" | "metric"): string {
  if (system === "metric") return `${(cm / 100).toFixed(2)} m`;
  const inches = Math.round(cm / 2.54);
  return `${Math.floor(inches / 12)} ft ${inches % 12} in`;
}
/** "80,000 lb" / "36,287 kg". */
export function formatWeight(kg: number, system: "imperial" | "metric"): string {
  return system === "metric" ? `${Math.round(kg).toLocaleString("en-US")} kg` : `${(Math.round((kg * 2.20462) / 100) * 100).toLocaleString("en-US")} lb`;
}

type Pt = { latitude: number; longitude: number };

/** Query parameters for HERE Routing v8 (without the key). */
export function hereTruckParams(from: Pt, to: Pt, t: TruckProfile): URLSearchParams {
  const p = new URLSearchParams({
    transportMode: "truck",
    origin: `${from.latitude.toFixed(6)},${from.longitude.toFixed(6)}`,
    destination: `${to.latitude.toFixed(6)},${to.longitude.toFixed(6)}`,
    return: "polyline,summary",
    spans: "notices",
    "vehicle[height]": String(t.heightCm),
    "vehicle[width]": String(t.widthCm),
    "vehicle[length]": String(t.lengthCm),
    "vehicle[grossWeight]": String(t.grossWeightKg),
    "vehicle[axleCount]": String(t.axleCount),
    "vehicle[trailerCount]": String(t.trailerCount)
  });
  if (t.hazmat.length) p.set("vehicle[shippedHazardousGoods]", t.hazmat.join(","));
  return p;
}

export interface TruckRoute {
  distanceM: number;
  durationS: number;
  /** [longitude, latitude] pairs, ready for a map line. */
  line: [number, number][];
  /** Plain-language warnings, e.g. a restriction the route could not avoid. */
  warnings: string[];
}

interface HereSection {
  polyline?: string;
  summary?: { length?: number; duration?: number };
  notices?: { code?: string; title?: string; severity?: string }[];
}

const NOTICE_TEXT: Record<string, string> = {
  violatedVehicleRestriction: "Part of this route breaks a truck restriction (height, weight or length). Check it before sending the driver.",
  violatedBlockedRoad: "Part of this route uses a road that is closed.",
  violatedHazardousGoodsRestriction: "Part of this route is closed to these hazardous goods.",
  violatedTunnelRestriction: "Part of this route uses a tunnel closed to this load.",
  violatedTransportMode: "Part of this route is not open to trucks.",
  violatedAvoidTollRoad: "This route uses toll roads."
};

/** Reads HERE's answer: total distance and time, the line, and warnings. Null when there is no route. */
export function readHereRoute(body: unknown): TruckRoute | null {
  const route = (body as { routes?: { sections?: HereSection[] }[] } | null)?.routes?.[0];
  if (!route?.sections?.length) return null;
  let distanceM = 0;
  let durationS = 0;
  const line: [number, number][] = [];
  const warnings = new Set<string>();
  for (const s of route.sections) {
    distanceM += s.summary?.length ?? 0;
    durationS += s.summary?.duration ?? 0;
    if (s.polyline) for (const [lat, lon] of decodeFlexPolyline(s.polyline)) line.push([lon, lat]);
    for (const n of s.notices ?? []) {
      if (n.severity === "info") continue;
      warnings.add(NOTICE_TEXT[n.code ?? ""] ?? (n.title ? `HERE: ${n.title}` : "This route has a restriction to check."));
    }
  }
  return { distanceM: Math.round(distanceM), durationS: Math.round(durationS), line, warnings: [...warnings] };
}

const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const VALUE = new Map([...CHARS].map((c, i) => [c, i]));

/**
 * Decodes HERE's Flexible Polyline (github.com/heremaps/flexible-polyline) into [lat, lon] pairs
 * (a third dimension, if present, is skipped). Throws on a bad string.
 */
export function decodeFlexPolyline(encoded: string): [number, number][] {
  let i = 0;
  const next = (): number => {
    let result = 0;
    let factor = 1;
    for (;;) {
      if (i >= encoded.length) throw new Error("Invalid polyline");
      const v = VALUE.get(encoded[i++]!);
      if (v === undefined) throw new Error("Invalid polyline");
      result += (v & 0x1f) * factor;
      factor *= 32;
      if (!(v & 0x20)) return result;
    }
  };
  const signed = (u: number) => (u % 2 === 1 ? -(u + 1) / 2 : u / 2);
  if (next() !== 1) throw new Error("Unsupported polyline version");
  const header = next();
  const precision = 10 ** (header & 15);
  const thirdDim = (header >> 4) & 7;
  const out: [number, number][] = [];
  let lat = 0;
  let lon = 0;
  while (i < encoded.length) {
    lat += signed(next());
    lon += signed(next());
    if (thirdDim) next();
    out.push([lat / precision, lon / precision]);
  }
  return out;
}
