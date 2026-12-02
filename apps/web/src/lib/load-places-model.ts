/**
 * Pure helpers for the company's saved places (address book). No I/O: unit-tested.
 */

export interface SpotPoint {
  latitude: number;
  longitude: number;
  speedKph: number | null;
}

/** Slower than this counts as stopped (parked at the dock, waiting at the gate). */
export const STOPPED_KPH = 5;
/** A visit needs at least this many stopped positions inside the stop's area. */
export const MIN_SPOT_POINTS = 3;
/** A learned spot further than this from the planned stop is ignored (wrong pin, other place). */
export const MAX_SPOT_SHIFT_M = 2_000;

export function metersBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * Where the truck actually stopped during a visit: the middle (median) of its stopped positions
 * inside the stop's area. The median ignores a few stray fixes. Null when there is too little to go
 * on, or the result is far from the planned stop.
 */
export function stopSpot(points: SpotPoint[], stop: { latitude: number; longitude: number; radiusM: number }): { latitude: number; longitude: number; points: number } | null {
  const area = Math.max(stop.radiusM, 100) * 1.5;
  const stopped = points.filter((p) => (p.speedKph ?? 0) <= STOPPED_KPH && metersBetween(p, stop) <= area);
  if (stopped.length < MIN_SPOT_POINTS) return null;
  const spot = { latitude: median(stopped.map((p) => p.latitude)), longitude: median(stopped.map((p) => p.longitude)) };
  if (metersBetween(spot, stop) > MAX_SPOT_SHIFT_M) return null;
  return { ...spot, points: stopped.length };
}

/** A place's pin from all its visits: the median spot, so one odd visit doesn't move it. */
export function placeSpot(visits: { latitude: number; longitude: number }[]): { latitude: number; longitude: number } | null {
  if (!visits.length) return null;
  return { latitude: median(visits.map((v) => v.latitude)), longitude: median(visits.map((v) => v.longitude)) };
}
