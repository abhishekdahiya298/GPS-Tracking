import { loadDistance, type LoadStatus } from "./loads.js";
import { addDays, dateFormatter, startOfLocalDay } from "./timezones.js";

/**
 * Driver miles (owner, 2026-12-17). Map distance only, never GPS:
 * - Loaded miles: each load's own length, pickup → stops → delivery (the road route when a
 *   routing service gave one, else the straight line × ROAD_FACTOR, marked "about").
 * - Empty miles: from the delivery of one load to the pickup of the same driver's next load.
 * - Team loads count full miles for each driver.
 * - Loads that never ran (sent and not accepted, cancelled, declined) count nothing, and the
 *   empty leg goes from the last load that did run.
 * Pure, so web and the phone app show the same numbers.
 */

export interface MilesPoint {
  latitude: number;
  longitude: number;
  /** "City, ST" for the statement (owner 2026-12-18: show where each leg starts and ends). */
  place?: string | null;
  /** The full address, for a tooltip and the export. */
  address?: string | null;
}

export interface MilesLoad {
  id: string;
  reference: string;
  status: LoadStatus;
  pickup: MilesPoint;
  delivery: MilesPoint;
  /** Stops between pickup and delivery, in order. */
  middle?: readonly MilesPoint[];
  routeDistanceM?: number | null;
  /** When the load starts: pickup appointment, else accepted, else made (ISO). Orders the loads. */
  startAt: string;
}

export interface MilesLeg {
  kind: "loaded" | "empty";
  /** The load this leg belongs to (an empty leg belongs to the load it drives to). */
  loadId: string;
  reference: string;
  /** Empty leg only: the load it starts from. */
  fromReference?: string;
  fromLoadId?: string;
  meters: number;
  /** True when it's straight line × ROAD_FACTOR, not a road route. */
  estimated: boolean;
  at: string;
  /** Where the leg starts and ends ("City, ST"; full address beside it). Absent in periods closed before 2026-12-18. */
  from?: string | null;
  to?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  /** Loaded leg: stops between pickup and delivery. */
  stops?: number;
}

export interface DriverMiles {
  loadedM: number;
  emptyM: number;
  totalM: number;
  loads: number;
  /** Empty share of all miles, 0–100 (0 with no miles). */
  emptyPct: number;
  /** True when any leg is an estimate ("about"). */
  estimated: boolean;
  legs: MilesLeg[];
}

/** Loads that ran (or are running): they count miles. */
export const MILES_STATUSES: readonly LoadStatus[] = ["tracking", "at_pickup", "in_transit", "at_delivery", "delivered"];

export function countsMiles(status: LoadStatus): boolean {
  return MILES_STATUSES.includes(status);
}

/**
 * One driver's miles for loads starting in [from, to). Pass the driver's loads from before `from`
 * too: the first empty leg in the range starts at the delivery of the last load before it.
 */
/** Road metres between two points (a cached road route), or null to use the estimate. */
export type RoadBetween = (from: MilesPoint, to: MilesPoint) => number | null | undefined;

export function driverMiles(loads: readonly MilesLoad[], range: { from: string; to: string }, roadBetween?: RoadBetween): DriverMiles {
  const from = Date.parse(range.from);
  const to = Date.parse(range.to);
  const ran = loads
    .filter((l) => countsMiles(l.status))
    .slice()
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt) || a.id.localeCompare(b.id));
  const legs: MilesLeg[] = [];
  let loadedM = 0;
  let emptyM = 0;
  let count = 0;
  let estimated = false;
  for (let i = 0; i < ran.length; i++) {
    const l = ran[i]!;
    const at = Date.parse(l.startAt);
    if (!(at >= from && at < to)) continue;
    const prev = ran[i - 1];
    if (prev) {
      const road = roadBetween?.(prev.delivery, l.pickup);
      const e = road && road > 0 ? { meters: road, estimated: false } : loadDistance(null, prev.delivery, l.pickup);
      legs.push({
        kind: "empty",
        loadId: l.id,
        reference: l.reference,
        fromReference: prev.reference,
        fromLoadId: prev.id,
        meters: e.meters,
        estimated: e.estimated,
        at: l.startAt,
        ...places(prev.delivery, l.pickup)
      });
      emptyM += e.meters;
      estimated ||= e.estimated;
    }
    const d = loadDistance(l.routeDistanceM, l.pickup, l.delivery, l.middle ?? []);
    legs.push({ kind: "loaded", loadId: l.id, reference: l.reference, meters: d.meters, estimated: d.estimated, at: l.startAt, ...places(l.pickup, l.delivery), stops: l.middle?.length ?? 0 });
    loadedM += d.meters;
    estimated ||= d.estimated;
    count++;
  }
  const totalM = loadedM + emptyM;
  return { loadedM, emptyM, totalM, loads: count, emptyPct: totalM > 0 ? Math.round((emptyM / totalM) * 100) : 0, estimated, legs };
}

function places(a: MilesPoint, b: MilesPoint) {
  return a.place !== undefined || b.place !== undefined ? { from: a.place ?? null, to: b.place ?? null, fromAddress: a.address ?? null, toAddress: b.address ?? null } : {};
}

/** Key for a cached road route between two points (about 11 m precision). */
export function roadPairKey(a: MilesPoint, b: MilesPoint): string {
  const r = (n: number) => n.toFixed(4);
  return `${r(a.latitude)},${r(a.longitude)}>${r(b.latitude)},${r(b.longitude)}`;
}

/** Whole miles or km for a distance in metres. */
export function milesValue(meters: number, system: "imperial" | "metric"): number {
  return Math.round(system === "imperial" ? meters / 1609.344 : meters / 1000);
}

// ---- Office changes and closed periods (owner, 2026-12-17) ----

export type MileChangeAction = "set" | "remove" | "restore";

/** One row of the change log. The newest row for a (loadId, kind) decides. */
export interface MileChange {
  id: string;
  /** Order of changes; the highest decides. */
  seq: number;
  loadId: string | null;
  loadReference: string;
  kind: "loaded" | "empty";
  /** Empty legs: the load the empty miles start from. */
  fromLoadId?: string | null;
  fromLoadReference?: string | null;
  action: MileChangeAction;
  /** "set" only. */
  meters: number | null;
  /** The map distance when the change was made. */
  originalMeters: number;
  reason: string;
  by: string | null;
  at: string;
}

export interface MilesPeriod {
  id: string;
  from: string;
  to: string;
  closedAt: string;
  closedBy: string | null;
  /** Set when reopened: the period no longer locks anything. */
  reopenedAt: string | null;
}

export interface ChangedLeg extends MilesLeg {
  /** The map distance (before any office change). */
  mapMeters: number;
  /** The office took this leg out of the miles. */
  removed: boolean;
  /** The newest change that is in force (not a restore). */
  change: (Pick<MileChange, "action" | "reason" | "by" | "at"> & { meters: number | null }) | null;
  /** A "set" made when the map distance was different (the load's stops changed since). */
  mapChangedSince: boolean;
  /** Inside a closed period: no changes until it is reopened. */
  locked: boolean;
}

export interface ChangedMiles extends Omit<DriverMiles, "legs"> {
  legs: ChangedLeg[];
  /** Changes whose leg is no longer in the driver's miles (a load was cancelled, another came between). */
  staleChanges: MileChange[];
}

const legKey = (loadId: string | null | undefined, kind: string, fromLoadId?: string | null) => `${loadId ?? "-"}|${kind}|${kind === "empty" ? fromLoadId ?? "-" : ""}`;

/** True when `at` falls in a closed period that has not been reopened. */
export function legLocked(at: string, periods: readonly MilesPeriod[]): boolean {
  const t = Date.parse(at);
  return periods.some((p) => !p.reopenedAt && t >= Date.parse(p.from) && t < Date.parse(p.to));
}

/**
 * Applies the office's changes to a driver's miles: the newest change per leg wins ("set" →
 * its miles, "remove" → nothing, "restore" → back to map distance). A removed loaded leg does not
 * count as a load. Totals are recomputed; every leg keeps its map distance for the statement.
 */
export function applyMileChanges(m: DriverMiles, changes: readonly MileChange[], periods: readonly MilesPeriod[] = []): ChangedMiles {
  const newest = new Map<string, MileChange>();
  for (const c of [...changes].sort((a, b) => a.seq - b.seq)) newest.set(legKey(c.loadId, c.kind, c.fromLoadId), c);
  const seen = new Set<string>();
  let loadedM = 0;
  let emptyM = 0;
  let loads = 0;
  const legs: ChangedLeg[] = m.legs.map((l) => {
    const key = legKey(l.loadId, l.kind, l.fromLoadId);
    seen.add(key);
    const c = newest.get(key);
    const live = c && c.action !== "restore" ? c : null;
    const removed = live?.action === "remove";
    const meters = removed ? 0 : live?.action === "set" && live.meters !== null ? Math.max(0, Math.round(live.meters)) : l.meters;
    if (l.kind === "loaded") {
      loadedM += meters;
      if (!removed) loads++;
    } else emptyM += meters;
    return {
      ...l,
      mapMeters: l.meters,
      meters,
      removed,
      change: live ? { action: live.action, reason: live.reason, by: live.by, at: live.at, meters: live.meters } : null,
      mapChangedSince: live?.action === "set" && live.originalMeters !== l.meters,
      locked: legLocked(l.at, periods)
    };
  });
  const totalM = loadedM + emptyM;
  const staleChanges = [...newest.values()].filter((c) => c.action !== "restore" && !seen.has(legKey(c.loadId, c.kind, c.fromLoadId)));
  return { ...m, loadedM, emptyM, totalM, loads, emptyPct: totalM > 0 ? Math.round((emptyM / totalM) * 100) : 0, legs, staleChanges };
}

/** "Change", "Remove" or "Put back" is allowed only when the leg is not locked. */
export function canChangeLeg(leg: Pick<ChangedLeg, "locked">): boolean {
  return !leg.locked;
}

/** Whole company units a person typed (e.g. "40" mi) → metres, or null when it is not a sensible distance. */
export function typedDistanceMeters(text: string, system: "imperial" | "metric"): number | null {
  const v = Number(text.trim().replace(/,/g, ""));
  if (!Number.isFinite(v) || v < 0 || v > 10_000) return null;
  return Math.round(v * (system === "imperial" ? 1609.344 : 1000));
}

/**
 * Totals as a statement shows them: the sum of each leg rounded to whole miles or km, so the
 * total always equals the legs a person adds up (a pay statement must not be off by one).
 */
export function statementTotals(legs: readonly Pick<ChangedLeg, "kind" | "meters" | "removed">[], system: "imperial" | "metric"): { loaded: number; empty: number; total: number; loads: number } {
  let loaded = 0;
  let empty = 0;
  let loads = 0;
  for (const l of legs) {
    const v = milesValue(l.meters, system);
    if (l.kind === "loaded") {
      loaded += v;
      if (!l.removed) loads++;
    } else empty += v;
  }
  return { loaded, empty, total: loaded + empty, loads };
}

/** The driver app's periods, in the company's time zone (the same days the office closes). */
export type MilesRangeKind = "week" | "month" | "last_month";

export function milesRangeInZone(kind: MilesRangeKind, now: Date, timeZone: string): { from: string; to: string } {
  const today = dateFormatter(timeZone).dayKey(now.getTime());
  const day = (d: string) => startOfLocalDay(d, timeZone).toISOString();
  const firstOfMonth = `${today.slice(0, 8)}01`;
  if (kind === "month") return { from: day(firstOfMonth), to: day(addDays(today, 1)) };
  if (kind === "last_month") {
    const lastPrev = addDays(firstOfMonth, -1);
    return { from: day(`${lastPrev.slice(0, 8)}01`), to: day(firstOfMonth) };
  }
  // Monday to today.
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return { from: day(addDays(today, -((weekday + 6) % 7))), to: day(addDays(today, 1)) };
}

const COUNTRY = /^(united states( of america)?|usa|us|canada|ca|mexico|méxico)$/i;
/**
 * "City, ST" from an address, for the miles statement: "18175 Rowland Street, Industry, CA 91748,
 * United States of America" → "Industry, CA"; "75 Pinebush Rd, Cambridge, ON N1R 8J8" →
 * "Cambridge, ON". Falls back to the address as given.
 */
export function cityOf(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length && COUNTRY.test(parts[parts.length - 1]!)) parts.pop();
  if (parts.length < 2) return parts[0] ?? null;
  const last = parts[parts.length - 1]!;
  const region = last.match(/^([A-Za-z]{2})\b/);
  if (region && /^[A-Za-z]{2}(\s|$)/.test(last)) return `${parts[parts.length - 2]}, ${region[1]!.toUpperCase()}`;
  // No state code: the last part is the city ("…, Toronto").
  return /\d/.test(last) && parts.length >= 2 ? parts[parts.length - 2]! : last;
}

/**
 * Loaded vs empty as whole percents that add up to 100 (the split bar on the website and in the
 * apps). Nothing driven: both 0.
 */
export function milesSplit(loaded: number, empty: number): { loadedPct: number; emptyPct: number } {
  const l = Math.max(0, loaded);
  const e = Math.max(0, empty);
  if (l + e <= 0) return { loadedPct: 0, emptyPct: 0 };
  const emptyPct = Math.round((e / (l + e)) * 100);
  return { loadedPct: 100 - emptyPct, emptyPct };
}

/** A driver's trips by day, newest day first, the day's trips in driving order (My miles timeline). */
export function legsByDay<T extends { at: string }>(legs: readonly T[], dayOf: (iso: string) => string): { day: string; legs: T[] }[] {
  const out: { day: string; legs: T[] }[] = [];
  for (const leg of [...legs].sort((a, b) => a.at.localeCompare(b.at))) {
    const day = dayOf(leg.at);
    const last = out[out.length - 1];
    if (last && last.day === day) last.legs.push(leg);
    else out.push({ day, legs: [leg] });
  }
  return out.reverse();
}

/** The period buttons on every Miles page (website and app). */
export const MILES_PRESETS = ["week", "last_week", "month", "last_month", "30d"] as const;
export type MilesPreset = (typeof MILES_PRESETS)[number];
export const MILES_PRESET_LABEL: Readonly<Record<MilesPreset, string>> = { week: "This week", last_week: "Last week", month: "This month", last_month: "Last month", "30d": "Last 30 days" };

const lastOfMonth = (day: string) => addDays(`${addDays(`${day.slice(0, 8)}28`, 4).slice(0, 8)}01`, -1);
const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));

/** First and last day ("YYYY-MM-DD", both counted) of a preset; weeks run Monday to Sunday, never past today. */
export function milesPresetDays(p: MilesPreset, today: string): [string, string] {
  const first = `${today.slice(0, 8)}01`;
  if (p === "week") return [mondayOf(today), today];
  if (p === "last_week") {
    const mon = addDays(mondayOf(today), -7);
    return [mon, addDays(mon, 6)];
  }
  if (p === "month") return [first, today];
  if (p === "30d") return [addDays(today, -29), today];
  const lastPrev = addDays(first, -1);
  return [`${lastPrev.slice(0, 8)}01`, lastPrev];
}

/** The preset these days are, if any (so the right button lights up). */
export function milesPresetOf(days: readonly [string, string], today: string, presets: readonly MilesPreset[] = MILES_PRESETS): MilesPreset | null {
  return presets.find((p) => milesPresetDays(p, today).join() === days.join()) ?? null;
}

/**
 * The period before (-1) or after (+1) these days, for the ‹ › arrows: a whole calendar month
 * moves by months, a Monday-to-Sunday week by weeks, anything else by its own length. Never past
 * today (null when there is nothing after).
 */
export function shiftMilesPeriod(days: readonly [string, string], dir: -1 | 1, today: string): [string, string] | null {
  const [from, to] = days;
  let next: [string, string];
  if (from.endsWith("-01") && (to === lastOfMonth(from) || (to === today && from.slice(0, 7) === today.slice(0, 7)))) {
    const start = dir < 0 ? `${addDays(from, -1).slice(0, 8)}01` : addDays(lastOfMonth(from), 1);
    next = [start, lastOfMonth(start)];
  } else if (from === mondayOf(from) && (to === addDays(from, 6) || to === today)) {
    const start = addDays(from, dir * 7);
    next = [start, addDays(start, 6)];
  } else {
    const len = Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;
    next = [addDays(from, dir * len), addDays(to, dir * len)];
  }
  if (next[0] > today) return null;
  return [next[0], next[1] > today ? today : next[1]];
}
