import lookup from "@photostructure/tz-lookup";
import { addDays, dateFormatter, DEFAULT_TIME_ZONE, isValidTimeZone, startOfLocalDay, toWallTime, wallTimeToUtc, zoneAbbr, type TimeFormat } from "./timezones.js";

/** A stop: a chosen zone and/or its position (either spelling). */
export type StopPlace = { latitude?: number | null; longitude?: number | null; lat?: number | null; lon?: number | null; timeZone?: string | null };
type Place = StopPlace;

export function stopZone(p: Place | null | undefined, fallback = DEFAULT_TIME_ZONE): string {
  if (!p) return fallback;
  // A saved zone the browser doesn't know would make every date call throw: use the address instead.
  if (p.timeZone && isValidTimeZone(p.timeZone)) return p.timeZone;
  const lat = p.latitude ?? p.lat ?? null;
  const lon = p.longitude ?? p.lon ?? null;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return fallback;
  try {
    return lookup(lat, lon);
  } catch {
    return fallback;
  }
}

/*
 * Stop times (appointments, pickup times, ETAs, arrived/left, delivered) are ALWAYS shown in the
 * stop's own time zone with its abbreviation, and with the date when it isn't today in that zone
 * (2026-12-10: a Swedesboro NJ appointment read "10:30 AM" in the driver app and "7:30 AM" in the
 * owner app, and the driver missed it). The viewer's own clock is only ever an extra line.
 */

const dayFmtCache = new Map<string, Intl.DateTimeFormat>();
function dayParts(zone: string, at: Date): { key: string; year: string; label: string } {
  let f = dayFmtCache.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric", year: "numeric" });
    dayFmtCache.set(zone, f);
  }
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(at)) p[x.type] = x.value;
  return { key: `${p.year}-${p.month}-${p.day}`, year: p.year ?? "", label: `${p.weekday}, ${p.month} ${p.day}` };
}

const asDate = (v: string | number | Date) => (v instanceof Date ? v : new Date(v));
const valid = (d: Date) => Number.isFinite(d.getTime());

export interface StopTimeOptions {
  format?: TimeFormat;
  /** "Today" is decided against this instant (default: now). */
  now?: string | number | Date;
}

/** "10:30 AM EST": the clock at the stop with its zone, never a date (time pickers, same-day lists). */
export function stopHour(p: Place | null | undefined, at: string | number | Date, format: TimeFormat = "12h", fallback?: string): string {
  const d = asDate(at);
  if (!valid(d)) return "";
  const f = dateFormatter(stopZone(p, fallback), format);
  return `${f.time(d)} ${f.abbr(d)}`;
}

/** "Thu, Dec 10" in the stop's zone, "Today" when it is today there, with the year when it isn't this year. */
export function stopDay(p: Place | null | undefined, at: string | number | Date, now: string | number | Date = Date.now(), fallback?: string): string {
  const zone = stopZone(p, fallback);
  const d = dayParts(zone, asDate(at));
  const n = dayParts(zone, asDate(now));
  if (d.key === n.key) return "Today";
  return d.year === n.year ? d.label : `${d.label}, ${d.year}`;
}

/** "Thu, Dec 10 · 10:30 AM EST" or "Today · 10:30 AM EST": appointments and full stop times. */
export function stopWhen(p: Place | null | undefined, at: string | number | Date, o: StopTimeOptions = {}, fallback?: string): string {
  const d = asDate(at);
  if (!valid(d)) return "";
  return `${stopDay(p, d, o.now ?? Date.now(), fallback)} · ${stopHour(p, d, o.format ?? "12h", fallback)}`;
}

/** "10:30 AM EST" today at the stop, else "Thu, Dec 10 · 10:30 AM EST": ETAs and lines with little room. */
export function stopClockText(p: Place | null | undefined, at: string | number | Date, o: StopTimeOptions = {}, fallback?: string): string {
  const d = asDate(at);
  if (!valid(d)) return "";
  const day = stopDay(p, d, o.now ?? Date.now(), fallback);
  const hour = stopHour(p, d, o.format ?? "12h", fallback);
  return day === "Today" ? hour : `${day} · ${hour}`;
}

/**
 * The same instant on the viewer's clock, as a second line: "7:30 AM PST your time" (with the
 * day when it differs from the stop's day). Null when the viewer's clock reads the same as the
 * stop's (same offset), or the viewer's zone is unknown. Never shown instead of the stop time.
 */
export function viewerTime(p: Place | null | undefined, at: string | number | Date, viewerZone: string | null | undefined, format: TimeFormat = "12h"): string | null {
  const d = asDate(at);
  if (!viewerZone || !isValidTimeZone(viewerZone) || !valid(d)) return null;
  const stop = stopZone(p, viewerZone);
  const sf = dateFormatter(stop, "24h");
  const vf = dateFormatter(viewerZone, "24h");
  if (sf.iso(d) === vf.iso(d)) return null;
  const v = dateFormatter(viewerZone, format);
  const sameDay = sf.dayKey(d) === vf.dayKey(d);
  return `${sameDay ? "" : `${dayParts(viewerZone, d).label} · `}${v.time(d)} ${v.abbr(d)} your time`;
}

/** The words for a stop with no appointment; the same on the website, both apps and the packet. */
export const FCFS_LABEL = "No appointment (FCFS)";
export const FCFS_TAG = "FCFS · no appointment";

/**
 * The open hours of a "no appointment (FCFS)" stop, in the stop's own zone:
 * "Fri, Dec 11 · open 7:00 AM – 3:00 PM EST", "Today · opens 7:00 AM EST" (no closing time),
 * "Fri, Dec 11 · 7:00 AM EST – Sat, Dec 12 · 2:00 AM EST" (closes another day), or just
 * "No appointment (FCFS)" when no time was given.
 */
export function fcfsWindowText(p: Place | null | undefined, openAt: string | number | Date | null | undefined, closeAt: string | number | Date | null | undefined, o: StopTimeOptions = {}, fallback?: string): string {
  if (openAt == null || !valid(asDate(openAt))) return FCFS_LABEL;
  const format = o.format ?? "12h";
  const now = o.now ?? Date.now();
  const open = asDate(openAt);
  const day = stopDay(p, open, now, fallback);
  if (closeAt == null || !valid(asDate(closeAt))) return `${day} · opens ${stopHour(p, open, format, fallback)}`;
  const close = asDate(closeAt);
  const zone = stopZone(p, fallback);
  if (dayParts(zone, open).key !== dayParts(zone, close).key) return `${day} · ${stopHour(p, open, format, fallback)} – ${stopDay(p, close, now, fallback)} · ${stopHour(p, close, format, fallback)}`;
  const f = dateFormatter(zone, format);
  return `${day} · open ${f.time(open)} – ${f.time(close)} ${f.abbr(close)}`;
}

/**
 * A stop time, always in the stop's zone with its abbreviation.
 * - full (default): "Thu, Dec 10 · 10:30 AM EST" / "Today · 10:30 AM EST"
 * - short: "10:30 AM EST" when it is today at the stop, else the full form (never a bare clock
 *   for another day).
 */
export function stopTime(p: Place, at: string | Date, format: TimeFormat = "12h", short = false, now: string | number | Date = Date.now()) {
  return short ? stopClockText(p, at, { format, now }) : stopWhen(p, at, { format, now });
}

/**
 * A stop time for documents read later (the load packet PDF, emails kept on file): always the full
 * date with the year, never "Today" (bugs-edge E-05), in the stop's zone with its abbreviation:
 * "Thu, Dec 10, 2026 · 10:30 AM EST".
 */
export function stopDocTime(p: Place | null | undefined, at: string | number | Date, format: TimeFormat = "12h", fallback?: string): string {
  const d = asDate(at);
  if (!valid(d)) return "";
  const day = dayParts(stopZone(p, fallback), d);
  return `${day.label}, ${day.year} · ${stopHour(p, d, format, fallback)}`;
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
