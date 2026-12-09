import lookup from "@photostructure/tz-lookup";
import { addDays, dateFormatter, DEFAULT_TIME_ZONE, isValidTimeZone, startOfLocalDay, toWallTime, wallTimeToUtc, zoneAbbr, type TimeFormat } from "./timezones.js";

type Place = { latitude: number | null; longitude: number | null } | { lat: number; lon: number } | { timeZone?: string };

export function stopZone(p: Place | null | undefined, fallback = DEFAULT_TIME_ZONE): string {
  if (!p) return fallback;
  // A saved zone the browser doesn't know would make every date call throw: use the address instead.
  if ("timeZone" in p && p.timeZone && isValidTimeZone(p.timeZone)) return p.timeZone;
  const lat = "latitude" in p ? p.latitude : "lat" in p ? p.lat : null;
  const lon = "longitude" in p ? p.longitude : "lon" in p ? p.lon : null;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return fallback;
  try {
    return lookup(lat, lon);
  } catch {
    return fallback;
  }
}

export function stopTime(p: Place, at: string | Date, format: TimeFormat = "12h", short = false) {
  const f = dateFormatter(stopZone(p), format);
  return (short ? f.time(at) : f.dateTime(at)) + " " + f.abbr(at);
}

/** Preserve a saved occurrence of a repeated hour when editing unrelated fields. */
export function appointmentUtc(wall: string, zone: string, original?: string | null) {
  if (original && toWallTime(original, zone) === wall) return new Date(original);
  return wallTimeToUtc(wall, zone);
}

export function missingHour(p: Place | null, wall: string, fallback: string) {
  if (!wall) return false;
  const zone = stopZone(p, fallback);
  const date = wallTimeToUtc(wall, zone);
  return !Number.isFinite(date.getTime()) || toWallTime(date, zone) !== wall;
}

export function stopAbbr(p: Place | null, wall: string, fallback: string, original?: string | null) {
  const zone = stopZone(p, fallback);
  return zoneAbbr(zone, wall ? appointmentUtc(wall, zone, original) : Date.now());
}

// Iterate real instants so spring skips the missing hour and fall offers both offsets.
export function stopSlots(day: string, zone: string) {
  const end = startOfLocalDay(addDays(day, 1), zone).getTime();
  const slots: Date[] = [];
  for (let ms = startOfLocalDay(day, zone).getTime(); ms < end; ms += 1800000) slots.push(new Date(ms));
  return slots;
}

export function etaStop<T>(load: { pickup: T; delivery: T; intermediateStops?: T[]; stopIndex?: number; eta: { target: "pickup" | "delivery" } | null }) {
  return load.intermediateStops?.[(load.stopIndex ?? 0) - 1] ?? (load.eta?.target === "pickup" ? load.pickup : load.delivery);
}
