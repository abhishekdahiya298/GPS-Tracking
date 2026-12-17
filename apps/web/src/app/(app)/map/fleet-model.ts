/**
 * Pure, framework-free helpers for the live map (unit-tested). Nothing here
 * changes GPS data: interpolation only produces display coordinates.
 */
import { isFixStale, isSilent, maxFixAgeFor } from "@rio-gps/core/freshness";
import { isVehiclePowerCut, phoneVehicleState, trackerLiveState } from "@rio-gps/core/vehicle-status";
import { addDays, dateFormatter, startOfLocalDay } from "@rio-gps/core/timezones";
import { splitTrips, type TrackPoint } from "@rio-gps/core/trips";
import type { CurrentDeviceLocation, LocationPoint } from "@/lib/locations";
import { deviceDisplayName } from "@/lib/device-name";

/**
 * The same status as every other page (Vehicles, GPS devices, dashboard, console): core
 * vehicleLiveState for trackers, phoneVehicleState for vehicles followed by a driver's phone.
 * moving: travelling. idle: engine on, standing still. stopped: engine off (or no ignition wire).
 * power_cut: a truck whose power to the tracker is gone (standing, or silent after it).
 * parked: an unhooked trailer. offline ("No signal"): a powered vehicle that stopped reporting.
 */
export type MapState = "moving" | "idle" | "stopped" | "power_cut" | "parked" | "offline";
/** The filter chips; "parked" trailers are shown under Stopped. */
export const MAP_STATES: Exclude<MapState, "parked">[] = ["moving", "idle", "stopped", "power_cut", "offline"];
/** Sort order for the list (parked trailers after stopped vehicles). */
export const STATE_ORDER: MapState[] = ["moving", "idle", "stopped", "parked", "power_cut", "offline"];
/** The filter chip a state belongs to. */
export function stateBucket(s: MapState): Exclude<MapState, "parked"> {
  return s === "parked" ? "stopped" : s;
}
export const MOVING_KPH = 5;

export function deviceLabel(d: Pick<CurrentDeviceLocation, "vehicle" | "name" | "model">) {
  return d.vehicle?.name ?? deviceDisplayName(d.name, d.model);
}

type StateInput = Pick<CurrentDeviceLocation, "lastSeenAt" | "location"> & { vehicle?: { type: string } | null; kind?: string; powerV?: number | null };

/** Presentation state, decided from last_seen so it stays right between snapshots. */
export function mapState(d: StateInput, nowMs: number, offlineSeconds: number): MapState {
  if (d.kind === "phone") {
    if (!d.lastSeenAt) return "offline";
    return phoneVehicleState({ lastCheckInAt: d.lastSeenAt, fix: d.location ? { recordedAt: d.location.recordedAt, speedKph: d.location.speedKph } : null }, nowMs);
  }
  // Core trackerLiveState: the same rule as the dashboard tiles and donut (never reported = No signal).
  const s = trackerLiveState(
    {
      towed: d.vehicle?.type === "trailer",
      lastSeenAt: d.lastSeenAt,
      fix: d.location ? { recordedAt: d.location.recordedAt, speedKph: d.location.speedKph, ignition: d.location.ignition } : null,
      powerV: d.powerV ?? null
    },
    nowMs,
    offlineSeconds
  );
  return s === "never_seen" ? "offline" : s;
}

/**
 * True when the tracker is reporting but its newest GPS position no longer describes the vehicle:
 * a driving fix older than about an hour, or a parked fix older than the parked allowance. The map
 * then shows "No GPS" with the fix's age instead of a status.
 */
export function hasStaleFix(d: Pick<CurrentDeviceLocation, "lastSeenAt" | "location">, nowMs: number, offlineSeconds: number): boolean {
  if (!d.location || !d.lastSeenAt || isSilent(d.lastSeenAt, d.location, nowMs, offlineSeconds)) return false;
  return isFixStale(d.location.recordedAt, nowMs, maxFixAgeFor(d.location, offlineSeconds));
}

/** True when the vehicle's own power is cut (not for trailers, whose power comes from the tractor). */
export function isPowerCut(d: Pick<CurrentDeviceLocation, "powerV"> & { vehicle?: { type: string } | null }): boolean {
  return isVehiclePowerCut(d.powerV, d.vehicle?.type === "trailer");
}

/** The words on a vehicle's status pill (power cut is a status of its own now). */
export function stateWords(_d: unknown, state: MapState, words: Record<MapState, string>): string {
  return words[state];
}

/** Driving while the tracker gets no truck power: its wire or fuse is off (core isDrivingOnOwnBattery). */
export function noTruckPower(d: StateInput, state: MapState): boolean {
  return state === "moving" && isPowerCut(d as Pick<CurrentDeviceLocation, "powerV"> & { vehicle?: { type: string } | null });
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
/** Eight-point compass direction for a heading in degrees (0 = north). */
export function compass(deg: number | null | undefined): string | null {
  if (deg === null || deg === undefined || !Number.isFinite(deg)) return null;
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
}

const rad = (d: number) => (d * Math.PI) / 180;

/** Initial bearing a→b in degrees (0 = north). */
export function bearing(a: [number, number], b: [number, number]): number {
  const [lon1, lat1] = [rad(a[0]), rad(a[1])];
  const [lon2, lat2] = [rad(b[0]), rad(b[1])];
  const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

export function haversineKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Display position between two fixes at progress t (0..1), eased. */
export function lerpLngLat(from: [number, number], to: [number, number], t: number): [number, number] {
  const k = ease(Math.max(0, Math.min(1, t)));
  return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
}

/** Only animate plausible short moves; teleport otherwise (e.g. after a long gap). */
export function shouldAnimate(from: [number, number], to: [number, number]) {
  const km = haversineKm({ longitude: from[0], latitude: from[1] }, { longitude: to[0], latitude: to[1] });
  return km > 0.002 && km < 5;
}

/** Index of the last point recorded at or before t (points sorted by time). */
export function indexAtTime(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  if (hi < 0 || t <= times[0]!) return 0;
  if (t >= times[hi]!) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid]! <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface TrackStats {
  km: number;
  maxKph: number;
  /** cumulative km at each index (for "distance so far") */
  cumKm: Float64Array;
}

/** Distance and max speed of a track; drops implausible jumps (> 250 km/h) like the trip reports. */
export function trackStats(pts: LocationPoint[]): TrackStats {
  const cum = new Float64Array(pts.length);
  let km = 0;
  let max = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const d = haversineKm(a, b);
    const h = (Date.parse(b.recordedAt) - Date.parse(a.recordedAt)) / 3_600_000;
    if (h > 0 && d / h <= 250) km += d;
    cum[i] = km;
    max = Math.max(max, b.speedKph ?? 0);
  }
  if (pts[0]) max = Math.max(max, pts[0].speedKph ?? 0);
  return { km, maxKph: max, cumKm: cum };
}

/** Quick history ranges: the last 24 hours, or local calendar days in `timeZone` (DST-safe). */
export function quickRange(kind: "24h" | "today" | "yesterday" | "7d", timeZone: string, now = new Date()): { from: Date; to: Date | null } {
  if (kind === "24h") return { from: new Date(now.getTime() - 24 * 3_600_000), to: null };
  const today = dateFormatter(timeZone).dayKey(now);
  const start = startOfLocalDay(today, timeZone);
  if (kind === "today") return { from: start, to: null };
  if (kind === "yesterday") return { from: startOfLocalDay(addDays(today, -1), timeZone), to: start };
  return { from: startOfLocalDay(addDays(today, -6), timeZone), to: null };
}

/** One CSV cell: quoted when needed, and never starting a spreadsheet formula. */
export function csvSafe(v: string | number | null | undefined): string {
  let s = v === null || v === undefined ? "" : String(v);
  // Plain numbers (a negative longitude) are data, not formulas.
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** North America fallback when there's nothing to fit. */
export const FALLBACK_VIEW = { center: [-98.6, 39.8] as [number, number], zoom: 3.2 };

/**
 * The 3D pin for a vehicle, the same artwork as the phone app (public/map/pin-*.png):
 * a trailer pin for trailers, a truck pin for everything else, and for a moving vehicle one of
 * eight heading arrows (0 = north, 2 = east …), so the map and the app always look alike.
 */
/** How vehicles are drawn: 3D pin, round or square badge, or top-down (turns with the heading). */
export type IconStyle = "photo" | "pin" | "circle" | "square" | "top";
export type IconColor = "status" | "type";
export interface IconPrefs { style: IconStyle; color: IconColor }
export const DEFAULT_ICON_PREFS: IconPrefs = { style: "photo", color: "status" };

/** Backend vehicle type → the picture on the icon (same rule as the phone app). */
export function iconKind(type: string | null | undefined): string {
  switch (type) {
    case "truck":
    case "semi":
    case "box_truck":
    case "tanker":
    case "dump_truck":
    case "mixer":
    case "garbage_truck":
      return "truck";
    case "trailer":
    case "van":
    case "pickup":
    case "car":
    case "bus":
    case "equipment":
      return type;
    case "school_bus":
      return "bus";
    case "excavator":
    case "tractor":
      return "equipment";
    case "motorcycle":
      return "car";
    default:
      return "asset";
  }
}

/** Map icon name, e.g. "pin-status-truck-idle" or "top-trailer-moving" (files in /fleet-art/map/icons). */
export function iconName(type: string | null | undefined, state: MapState, prefs: IconPrefs = DEFAULT_ICON_PREFS): string {
  if (prefs.style === "top") {
    // "Tractor only" is the cab alone, as in the phone app.
    if (type === "semi") return `top-tractor-${state}`;
    const k = iconKind(type);
    return `top-${k === "truck" || k === "bus" || k === "equipment" ? "truck" : k === "trailer" ? "trailer" : "car"}-${state}`;
  }
  if (prefs.style === "photo") return `photo-${photoKind(type)}-${state}`;
  return `${prefs.style}-${prefs.color}-${iconKind(type)}-${state}`;
}

/** Types with their own photo pin (the vehicle's 3D picture in a ring of its status colour). */
const PHOTO_KINDS = ["truck", "semi", "trailer", "car", "van", "pickup", "box_truck", "tanker", "dump_truck", "mixer", "garbage_truck", "bus", "school_bus"];
export function photoKind(type: string | null | undefined): string {
  if (type && PHOTO_KINDS.includes(type)) return type;
  return type === "motorcycle" ? "car" : "truck";
}

const KINDS = ["truck", "trailer", "van", "pickup", "car", "bus", "equipment", "asset"];
const STATES: MapState[] = ["moving", "idle", "stopped", "parked", "offline"];
/** Every icon one style draws, for loading onto the map. */
export function iconNames(prefs: IconPrefs): string[] {
  if (prefs.style === "top") return ["truck", "trailer", "car", "tractor"].flatMap((k) => STATES.map((s) => `top-${k}-${s}`));
  if (prefs.style === "photo") return PHOTO_KINDS.flatMap((k) => STATES.map((s) => `photo-${k}-${s}`));
  return KINDS.flatMap((k) => STATES.map((s) => `${prefs.style}-${prefs.color}-${k}-${s}`));
}

/** Pack off-screen vehicles from nearest first, keeping the accepted rows in map order. */
export function edgeRows<T extends { p: { y: number } }>(nearest: T[], top: number, bottom: number) {
  const height = 32;
  const step = height + 6;
  const capacity = Math.max(0, Math.floor((bottom - top + 6) / step));
  const rows = nearest.slice(0, capacity).sort((a, b) => a.p.y - b.p.y);
  let next = top;
  return rows.map((row, i) => {
    const last = bottom - height - (rows.length - i - 1) * step;
    const y = Math.min(last, Math.max(next, row.p.y - height / 2));
    next = y + step;
    return { ...row, y };
  });
}

/** One row of the trip timeline (and one coloured stretch of the 24-hour bar). */
export interface TimelineEvent {
  kind: "trip" | "idle" | "stop";
  /** Index of the first / last GPS point of this stretch in the track. */
  from: number;
  to: number;
  startMs: number;
  endMs: number;
  distanceM: number;
  maxSpeedKph: number;
  /** Engine-on time without moving inside this stretch (seconds). */
  idleS: number;
  /** Where the stretch ends (a trip) or happens (a stop or idle). */
  lat: number;
  lon: number;
  /** 1, 2, 3… for trips. */
  n?: number;
}

/**
 * Trips, idling and stops from a recorded track, in time order, with the same trip rules
 * as reports (core trip engine). Nothing is invented: a stop is the time between two
 * engine-on runs, a data gap longer than 20 min inside a stop stays part of that stop.
 */
export function timeline(track: LocationPoint[]): TimelineEvent[] {
  if (track.length < 2) return [];
  const pts: TrackPoint[] = track.map((p) => ({ t: Date.parse(p.recordedAt), lat: p.latitude, lon: p.longitude, speedKph: p.speedKph, ignition: p.ignition }));
  const index = new Map<number, number>();
  pts.forEach((p, i) => index.set(p.t, i));
  const runs = splitTrips(pts);
  const out: TimelineEvent[] = [];
  let n = 0;
  let cursor = 0;
  const stop = (from: number, to: number) => {
    if (to <= from) return;
    const a = pts[from]!;
    out.push({ kind: "stop", from, to, startMs: a.t, endMs: pts[to]!.t, distanceM: 0, maxSpeedKph: 0, idleS: 0, lat: a.lat, lon: a.lon });
  };
  for (const r of runs) {
    const from = index.get(r.trip.start.t) ?? cursor;
    const to = index.get(r.trip.end.t) ?? from;
    stop(cursor, from);
    out.push({
      kind: r.moved ? "trip" : "idle",
      from,
      to,
      startMs: r.trip.start.t,
      endMs: r.trip.end.t,
      distanceM: r.trip.distanceM,
      maxSpeedKph: r.trip.maxSpeedKph,
      idleS: r.moved ? r.trip.idleS : r.trip.durationS,
      lat: r.moved ? r.trip.end.lat : r.trip.start.lat,
      lon: r.moved ? r.trip.end.lon : r.trip.start.lon,
      ...(r.moved ? { n: ++n } : {})
    });
    cursor = to;
  }
  stop(cursor, pts.length - 1);
  return out;
}

/** Our own vehicle pictures: loaded by the fleet layer, never stubbed out as a missing map image. */
export function isFleetIcon(id: string): boolean {
  return /^(photo|top|pin|circle|square)-/.test(id);
}

/**
 * Smooth gliding. A driving tracker records a point every ~15 s (400 m / 60 s / 15°) and uploads
 * them in batches every 30 s, so points arrive in bursts. Instead of jumping to the newest point,
 * the marker drives through each point at the pace it was recorded (linear, constant speed), so it
 * keeps moving between uploads, about one upload behind real time.
 */
export const GLIDE_MIN_MS = 900;
/** One segment never takes longer than this (a long gap between points is not replayed slowly). */
export const GLIDE_MAX_MS = 60_000;
/** When the queued replay is longer than this, it is compressed to GLIDE_CATCHUP_MS to catch up. */
export const GLIDE_MAX_LAG_MS = 90_000;
export const GLIDE_CATCHUP_MS = 20_000;

/** Duration to glide to a point recorded `gapMs` after the previous one. */
export function glideMs(gapMs: number | null | undefined, driving: boolean): number {
  if (!driving || gapMs === null || gapMs === undefined || !Number.isFinite(gapMs) || gapMs <= 0) return GLIDE_MIN_MS;
  return Math.max(GLIDE_MIN_MS, Math.min(GLIDE_MAX_MS, gapMs));
}

/** Shrinks queued segment durations when the backlog is too long (e.g. after a tab was hidden). */
export function catchUp(durations: number[]): number[] {
  const total = durations.reduce((a, b) => a + b, 0);
  if (total <= GLIDE_MAX_LAG_MS) return durations;
  const k = GLIDE_CATCHUP_MS / total;
  return durations.map((d) => Math.max(120, d * k));
}

/** Ease across the shortest arc, including turns through north. */
export function turnHeading(from: number, to: number, progress: number) {
  const t = Math.min(1, Math.max(0, progress));
  const delta = ((to - from + 540) % 360) - 180;
  return (from + delta * t * t * (3 - 2 * t) + 360) % 360;
}

/** Linear position between two points (constant speed while gliding). */
export function lineLngLat(from: [number, number], to: [number, number], t: number): [number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
}

/** A phone can be assigned to a truck for trip recording. It is still a phone on the map. */
export function isVehicleTracker(device: { kind: string; vehicle: unknown }) {
  return device.kind === "tracker" && device.vehicle != null;
}

/** Prefer the reported heading. For older fixes, use the route and ignore jitter at stops. */
export function replayHeading(points: ReadonlyArray<{ longitude: number; latitude: number; headingDeg: number | null }>, index: number) {
  const point = points[index];
  if (!point) return 0;
  if (point.headingDeg != null && Number.isFinite(point.headingDeg)) return point.headingDeg;
  const at: [number, number] = [point.longitude, point.latitude];
  for (const step of [1, -1]) {
    for (let i = index + step; i >= 0 && i < points.length; i += step) {
      const next = points[i]!;
      if (Math.abs(next.longitude - at[0]) + Math.abs(next.latitude - at[1]) < 0.00008) continue;
      const other: [number, number] = [next.longitude, next.latitude];
      return step === 1 ? bearing(at, other) : bearing(other, at);
    }
  }
  return 0;
}

/** A vehicle of the company with no GPS tracker on it: listed under "No tracker yet", never on the map. */
export interface UntrackedVehicle {
  id: string;
  name: string;
  licensePlate: string | null;
  type: string;
  /** No tracker, but a driver's phone follows it (it shows on the Drivers tab). */
  onPhone: boolean;
}

/**
 * The company's active vehicles that have no tracker, by name ("Truck 2" before "Truck 10").
 * A vehicle whose tracker already reports live is never listed here, even if the page's vehicle
 * list is a moment older than the live data.
 */
export function untrackedVehicles(vehicles: readonly (Omit<UntrackedVehicle, "onPhone"> & { status: string; trackers: number; onPhone?: boolean })[], liveVehicleIds: ReadonlySet<string>): UntrackedVehicle[] {
  return vehicles
    .filter((v) => v.status === "active" && v.trackers === 0 && !liveVehicleIds.has(v.id))
    .map(({ id, name, licensePlate, type, onPhone }) => ({ id, name, licensePlate, type, onPhone: Boolean(onPhone) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/**
 * Which of them the list shows: only under "All" (they have no status, so no status chip counts or
 * shows them), narrowed by the group and by the search (name or plate).
 */
export function shownUntracked(list: readonly UntrackedVehicle[], o: { filter: string; search: string; group: ReadonlySet<string> | null }): UntrackedVehicle[] {
  if (o.filter !== "all") return [];
  const q = o.search.trim().toLowerCase();
  return list.filter((v) => (!o.group || o.group.has(v.id)) && (!q || v.name.toLowerCase().includes(q) || (v.licensePlate ?? "").toLowerCase().includes(q)));
}

/**
 * "43 vehicles · 31 without a tracker (9 on a driver's phone)"; null when every vehicle has a tracker
 * (the chips already say it all). The total matches the Vehicles page's "All vehicles".
 */
export function fleetCountLine(tracked: number, untracked: number, onPhone = 0): string | null {
  if (untracked <= 0) return null;
  const total = tracked + untracked;
  const phone = onPhone > 0 ? ` (${onPhone} on a driver's phone)` : "";
  return `${total} vehicle${total === 1 ? "" : "s"} · ${untracked} without a tracker${phone}`;
}

/**
 * What a person is offered on a vehicle with no tracker:
 * - "assign": put one of the company's trackers on it (the same dialog as Vehicles and GPS devices);
 * - "plan": the plan has no trackers, and this person can see plans;
 * - null: they cannot manage vehicles, so they only read the line.
 */
export type TrackerOffer = "assign" | "plan" | null;
export function trackerOffer(o: { canManageVehicles: boolean; canAssignTrackers: boolean; trackersLocked: boolean; canSeePlans: boolean }): TrackerOffer {
  if (!o.canManageVehicles) return null;
  if (o.trackersLocked) return o.canSeePlans ? "plan" : null;
  return o.canAssignTrackers ? "assign" : null;
}
