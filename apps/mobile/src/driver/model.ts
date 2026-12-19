import { formatLoadDistance, LATE_GRACE_MINUTES, LOAD_MANUAL_STAGE_LABEL, LOAD_MANUAL_STAGES, loadDistance, manualStagesFor, type LoadDistance, type LoadManualStage, type LoadStatus } from "@rio-gps/core/loads";
import { loadProgress, progressLine, wholeDistance, type LoadProgressInput } from "@rio-gps/core/load-progress";
import { FCFS_LABEL, fcfsWindowText, stopTime, stopZone } from "@rio-gps/core/stop-time";
import { appointmentStatus, appointmentWords, isAppointmentLate, type AppointmentStatus } from "@rio-gps/core/appointments";
import { addDays } from "@rio-gps/core/timezones";
import { isDateOnly } from "@rio-gps/core/dates";
/**
 * Driver mode, plain TypeScript (unit-tested): what the phone sends and how it is shown.
 * Location is shared all the time while the driver is signed in. There is no duty switch.
 */

export type Permission = "always" | "while_using" | "off";

export interface ReportPoint {
  latitude: number;
  longitude: number;
  speedKph: number | null;
  headingDeg: number | null;
  altitudeM: number | null;
  accuracyM: number | null;
  recordedAt: string;
}

/** What the phone allows: background ("Always") is what keeps the map up to date. */
export function permissionFrom(foreground: boolean, background: boolean): Permission {
  if (background) return "always";
  return foreground ? "while_using" : "off";
}

interface PhoneLocation {
  timestamp: number;
  coords: { latitude: number; longitude: number; speed: number | null; heading: number | null; altitude: number | null; accuracy: number | null };
}

const clamp = (v: number | null | undefined, lo: number, hi: number): number | null => (v == null || !Number.isFinite(v) || v < lo ? null : Math.min(v, hi));

/** Phone fixes → report points (speed from m/s to km/h; phones say -1 for "unknown"). */
export function toPoints(locations: PhoneLocation[]): ReportPoint[] {
  return locations
    .filter((l) => Number.isFinite(l.coords.latitude) && Number.isFinite(l.coords.longitude) && Math.abs(l.coords.latitude) <= 90 && Math.abs(l.coords.longitude) <= 180)
    .map((l) => ({
      latitude: l.coords.latitude,
      longitude: l.coords.longitude,
      speedKph: l.coords.speed != null && l.coords.speed >= 0 ? Math.min(Math.round(l.coords.speed * 3.6 * 10) / 10, 400) : null,
      headingDeg: clamp(l.coords.heading, 0, 360),
      altitudeM: l.coords.altitude == null || !Number.isFinite(l.coords.altitude) ? null : Math.max(-1000, Math.min(l.coords.altitude, 10000)),
      accuracyM: clamp(l.coords.accuracy, 0, 100000),
      recordedAt: new Date(l.timestamp).toISOString()
    }));
}

/** Points waiting for signal: oldest first, no repeats, at most `max` (the newest are kept). */
export function mergeQueue(queue: ReportPoint[], add: ReportPoint[], max = 500): ReportPoint[] {
  const seen = new Set<string>();
  const all = [...queue, ...add]
    .filter((p) => {
      const k = `${p.recordedAt}|${p.latitude}|${p.longitude}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
  return all.slice(Math.max(0, all.length - max));
}

/** "Good morning" by the phone's clock. */
export function greeting(d = new Date()): string {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** A stop as /api/driver-app/loads sends it (bugs-matrix F-3: the zone is part of the type). */
export interface DriverStop {
  name: string | null;
  address: string;
  lat: number;
  lon: number;
  appointmentAt: string | null;
  timeZone?: string | null;
  /** No appointment (first come, first served): appointmentAt is when the place opens, windowEndAt when it closes (servers since 3.1). */
  fcfs?: boolean;
  windowEndAt?: string | null;
}

type Timed = { appointmentAt?: string | null; fcfs?: boolean; windowEndAt?: string | null };
/** The time a stop is late against: its appointment, or the end of the open hours of an FCFS stop (null = never late). */
export const stopDeadlineAt = (s: Timed): string | null => (s.fcfs ? s.windowEndAt ?? null : s.appointmentAt ?? null);
/**
 * What the stop expects, for the driver: "Appointment Fri, Dec 11 · 7:00 AM EST", or for a stop
 * with no appointment "No appointment (FCFS) · Fri, Dec 11 · open 7:00 AM – 3:00 PM EST". Null with no time.
 */
export function stopExpectsText(stop: { lat?: number | null; lon?: number | null; timeZone?: string | null } & Timed, now = Date.now(), prefix = "Appointment"): string | null {
  // The stop's own zone: the one chosen for it, else from where it is (a request may carry only the zone).
  const where = { lat: stop.lat ?? null, lon: stop.lon ?? null, ...(stop.timeZone ? { timeZone: stop.timeZone } : {}) };
  if (stop.fcfs) return stop.appointmentAt ? `${FCFS_LABEL} · ${fcfsWindowText(where, stop.appointmentAt, stop.windowEndAt, { now })}` : FCFS_LABEL;
  return stop.appointmentAt ? `${prefix} ${stopTime(where, stop.appointmentAt, "12h", false, now)}` : null;
}

export interface DriverLoad {
  canAddFuelReceipt?: boolean;
  id: string;
  reference: string;
  status: string;
  notes: string | null;
  intermediateStops?: import("@rio-gps/core/loads").IntermediateStop[];
  stopIndex?: number;
  /**
   * The stops. `timeZone`: the zone chosen for the stop (servers since 2026-12-10 send it; null =
   * from the address). stopClock and every stop time read it, so keep it when copying a stop.
   */
  pickup: DriverStop;
  delivery: DriverStop;
  deliveredAt: string | null;
  /** The company the load came from (older servers leave it out); broker: a loads-only company. */
  from?: { id: string; name: string; phone?: string | null; broker?: boolean };
  /** own: from a company the driver works for; outside: accepted from someone else (they see this load only). */
  kind?: "own" | "outside";
  /** The phone tracks this load (not a truck's tracker). */
  byPhone?: boolean;
  /** The truck that carries it (older servers leave it out). */
  vehicleId?: string | null;
  /** That truck as the load's company names it (older servers leave it out). */
  vehicle?: { id: string; name: string } | null;
  /** The driver stopped sharing for this load. */
  paused?: boolean;
  /** The number to give at the shipper (older servers leave it out). */
  pickupNumber?: string | null;
  deliveryNumber?: string | null;
  /** Pickup → delivery (older servers leave it out). */
  distance?: LoadDistance;
  /** The sending company's units. */
  units?: "imperial" | "metric";
  /** Road distance pickup → delivery (two-stop loads with a route; older servers leave it out). */
  routeDistanceM?: number | null;
  /** Where the load was last seen (truck tracker or phone) and how fast (older servers leave it out). */
  lastPosition?: { latitude: number; longitude: number; speedKph: number | null; at: string } | null;
  /** Arrival estimate at the stop it's heading to (older servers leave it out). */
  eta?: { target: "pickup" | "delivery"; at: string; distanceM: number; lateByMinutes: number | null; late: boolean } | null;
  /** Tracking, but no position for a while. */
  stale?: boolean;
  /** Required paperwork sent / asked for ("Docs 1/2"). */
  docs?: { done: number; total: number };
  /** Late for the next stop, also with a stale position (servers since 2026-12-10). */
  late?: boolean;
  /** Waiting its turn: the driver is on another load (servers since 2026-12-10). */
  startsLater?: boolean;
}

/** "412 mi" / "about 663 km" for a load, in its company's units; null when unknown. */
export function loadMiles(l: { distance?: LoadDistance; units?: "imperial" | "metric" }): string | null {
  return formatLoadDistance(l.distance, l.units ?? "imperial");
}

/**
 * Miles (or km) still to go from the phone's last fix to the delivery: straight line × road factor,
 * "about". Before pickup the way goes through the pickup first, then every extra stop.
 */
export function milesLeft(l: Pick<DriverLoad, "intermediateStops" | "stopIndex"> & { status?: string; pickup?: { lat: number; lon: number }; delivery: { lat: number; lon: number }; units?: "imperial" | "metric" }, at: { latitude: number; longitude: number } | null): string | null {
  if (!at) return null;
  const beforePickup = l.pickup && (l.status === "invited" || l.status === "tracking" || l.status === "at_pickup");
  const middle = beforePickup ? [{ latitude: l.pickup!.lat, longitude: l.pickup!.lon }, ...(l.intermediateStops ?? [])] : (l.intermediateStops?.slice(Math.max(0, (l.stopIndex ?? 0) - 1)) ?? []);
  const d = loadDistance(null, at, { latitude: l.delivery.lat, longitude: l.delivery.lon }, middle);
  return formatLoadDistance(d, l.units ?? "imperial");
}

/** Under way: picked up, or at one of its stops. In this order on Today. */
const UNDER_WAY = ["in_transit", "at_pickup", "at_delivery"] as const;
/** Accepted but not started yet ("Up next"). */
const NOT_STARTED = ["tracking", "invited"] as const;

/** What Today prefers: the truck the driver is on and the company that assigned it. */
export interface DriverContext {
  vehicleId?: string | null;
  companyId?: string | null;
}

const pickupMs = (l: DriverLoad) => (l.pickup?.appointmentAt ? Date.parse(l.pickup.appointmentAt) : Number.POSITIVE_INFINITY);
/** 0 = on the driver's truck, 1 = from the truck's (or sign-in's) company, 2 = anyone else. */
const closeness = (l: DriverLoad, ctx: DriverContext) => (ctx.vehicleId && l.vehicleId === ctx.vehicleId ? 0 : ctx.companyId && l.from?.id === ctx.companyId ? 1 : 2);

/** The same load listed twice (same id) shows once; different loads on the same route all stay. */
export function uniqueLoads(loads: DriverLoad[]): DriverLoad[] {
  const seen = new Set<string>();
  return loads.filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)));
}

/**
 * Today (D4): "Your load now" and "Up next".
 * - Now: a load under way, on the driver's own truck first, then from that truck's company, then
 *   any other; in transit before at pickup before at delivery; then the soonest pickup. With none
 *   under way, the next load to start (same preference, soonest pickup).
 * - Up next: only loads that haven't started (never one at a stop), soonest pickup first.
 */
export function todayLoads(loads: DriverLoad[], ctx: DriverContext = {}): { now: DriverLoad | null; upNext: DriverLoad[] } {
  const open = uniqueLoads(loads.filter((l) => l.status !== "delivered"));
  const byPickup = (a: DriverLoad, b: DriverLoad) => pickupMs(a) - pickupMs(b);
  const underWay = open
    .filter((l) => (UNDER_WAY as readonly string[]).includes(l.status))
    .sort((a, b) => closeness(a, ctx) - closeness(b, ctx) || UNDER_WAY.indexOf(a.status as (typeof UNDER_WAY)[number]) - UNDER_WAY.indexOf(b.status as (typeof UNDER_WAY)[number]) || byPickup(a, b));
  const waiting = open.filter((l) => (NOT_STARTED as readonly string[]).includes(l.status)).sort(byPickup);
  const now = underWay[0] ?? [...waiting].sort((a, b) => closeness(a, ctx) - closeness(b, ctx) || byPickup(a, b))[0] ?? null;
  return { now, upNext: waiting.filter((l) => l.id !== now?.id) };
}

/** The load the driver is working on now (see todayLoads). */
export function currentLoad(loads: DriverLoad[], ctx: DriverContext = {}): DriverLoad | null {
  return todayLoads(loads, ctx).now;
}

/** A company name short enough for a card: legal endings dropped, then cut at 24 characters. */
export function shortCompany(name: string, max = 24): string {
  const s = name.trim().replace(/[,\s]+(inc|ltd|llc|corp|corporation|co|limited|incorporated)\.?$/i, "").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** How often the phone shares: "load" while the driver has a load, "idle" between loads (saves battery). */
export type TrackingPace = "load" | "idle";
export const trackingPace = (loads: DriverLoad[] | null): TrackingPace => (loads && !currentLoad(loads) ? "idle" : "load");

/**
 * Location settings for a pace. On a load: a fix every 50 m or every minute. Between loads: every
 * 500 m or 5 minutes at city-block accuracy. Android can also report on time alone, so between
 * loads a parked phone still checks in every 5 minutes; an iPhone only reports when it moves.
 */
export function paceSettings(pace: TrackingPace, android: boolean) {
  if (pace === "load") return { precise: true, distanceM: 50, everyMs: 60_000, batchMs: 60_000, batchM: 200 };
  return { precise: false, distanceM: android ? 0 : 500, everyMs: 300_000, batchMs: 300_000, batchM: 1_000 };
}

/** Plain words for a load's stage, and which stop comes next. */
export function loadStage(status: string): { label: string; tone: "brand" | "warning" | "success" | "neutral"; next: "pickup" | "delivery" | null } {
  // One colour rule for every list (U1): green = on the way, blue = at a stop, amber = waiting, grey = done.
  switch (status) {
    case "invited":
      return { label: "To pickup", tone: "warning", next: "pickup" };
    case "tracking":
      return { label: "To pickup", tone: "success", next: "pickup" };
    case "at_pickup":
      return { label: "At pickup", tone: "brand", next: "pickup" };
    case "in_transit":
      return { label: "In transit", tone: "success", next: "delivery" };
    case "at_delivery":
      return { label: "At delivery", tone: "brand", next: "delivery" };
    case "delivered":
      return { label: "Delivered", tone: "neutral", next: null };
    default:
      return { label: status, tone: "neutral", next: null };
  }
}

/** Short place name: the stop's name, or the start of its address. */
export const placeName = (s: { name: string | null; address: string }): string => s.name?.trim() || s.address.split(",")[0]!.trim();

/** "2 min ago", "1 h ago" for last update lines. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "not yet";
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/** The invite token from a link: riogps://driver?t=…, https://app.riogps.com/driver-app?t=…, or the bare token. */
export function inviteToken(input: string): string | null {
  const s = input.trim();
  const m = /[?&]t=([A-Za-z0-9_-]{16,128})/.exec(s);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{16,128}$/.test(s) ? s : null;
}

/** "3 h 20 min" from minutes. */
export function hoursMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** A rough strength for the bar under the password: length plus character mix. */
export function pwStrength(p: string): { score: number; label: string; color: string } {
  let n = 0;
  if (p.length >= 8) n++;
  if (p.length >= 12) n++;
  if (/[a-z]/.test(p) && /[A-Z0-9]/.test(p)) n++;
  if (/[^A-Za-z0-9]/.test(p) || /\d.*\d/.test(p)) n++;
  const score = p.length < 8 ? 1 : Math.max(1, n);
  return score <= 1 ? { score, label: "Too short", color: "#9c1818" } : score === 2 ? { score, label: "OK", color: "#b45309" } : score === 3 ? { score, label: "Good", color: "#0f5c2c" } : { score, label: "Strong", color: "#0f5c2c" };
}


/** The strength bar for what is in the password field now: nothing when it's empty. */
export function passwordMeter(p: string | null | undefined): ReturnType<typeof pwStrength> | null {
  return p ? pwStrength(p) : null;
}

/** The point to show for "you" on the Map: the phone's own fix, else the newest position a load has of this phone. */
export function myPosition(phone: { latitude: number; longitude: number } | null, loads: DriverLoad[]): { latitude: number; longitude: number } | null {
  if (phone) return { latitude: phone.latitude, longitude: phone.longitude };
  const byPhone = loads.filter((l) => l.byPhone && l.lastPosition && l.status !== "delivered").sort((a, b) => Date.parse(b.lastPosition!.at) - Date.parse(a.lastPosition!.at))[0];
  return byPhone?.lastPosition ? { latitude: byPhone.lastPosition.latitude, longitude: byPhone.lastPosition.longitude } : null;
}

/** The phone's own fix counts as "where you are" for this long (the same "not heard from" time as the Drivers list). */
export const PHONE_FIX_FRESH_MS = 30 * 60_000;

export interface DriveMarker {
  latitude: number;
  longitude: number;
  /** "Truck 101" for the truck's tracker, "You" for the phone. */
  label: string;
  kind: "truck" | "you";
}

/**
 * What the driver's Map (D10) draws. A load that follows the truck's tracker: the truck's last
 * position is the main marker ("Truck 101"), and the phone's "You" dot is added only when the
 * phone's own fix is known and fresh (never a stale phone position over a newer truck one). A
 * load on the phone, or no load: "You" from the phone (myPosition). `fit` = every marker plus the
 * next stop, for the camera.
 */
export function driveMarkers(
  load: Pick<DriverLoad, "byPhone" | "lastPosition" | "vehicle" | "vehicleId" | "paused"> | null,
  phone: { latitude: number; longitude: number; at: number | null } | null,
  loads: DriverLoad[],
  stop: { lat: number; lon: number } | null,
  now = Date.now(),
  myTruck: { id: string; name: string } | null = null
): { main: DriveMarker | null; you: DriveMarker | null; fit: { latitude: number; longitude: number }[] } {
  const truck = load && load.byPhone === false && load.lastPosition ? load.lastPosition : null;
  let main: DriveMarker | null = null;
  let you: DriveMarker | null = null;
  if (load && truck) {
    main = { latitude: truck.latitude, longitude: truck.longitude, label: loadTruckName(load, myTruck) ?? "Your truck", kind: "truck" };
    const fresh = phone && phone.at !== null && now - phone.at <= PHONE_FIX_FRESH_MS;
    if (fresh) you = { latitude: phone.latitude, longitude: phone.longitude, label: "You", kind: "you" };
  } else {
    const me = myPosition(phone, loads);
    if (me) main = { ...me, label: "You", kind: "you" };
  }
  const fit = [main, you].filter((m): m is DriveMarker => m !== null).map((m) => ({ latitude: m.latitude, longitude: m.longitude }));
  if (stop) fit.push({ latitude: stop.lat, longitude: stop.lon });
  return { main, you, fit };
}

/** A map region that holds every point with some room around it (react-native-maps). */
export function regionFor(points: { latitude: number; longitude: number }[], minDelta = 0.05): { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number } | null {
  if (!points.length) return null;
  const lats = points.map((p) => p.latitude);
  const lons = points.map((p) => p.longitude);
  const [s, n, w, e] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  return { latitude: (s + n) / 2, longitude: (w + e) / 2, latitudeDelta: Math.max(minDelta, (n - s) * 1.6), longitudeDelta: Math.max(minDelta, (e - w) * 1.6) };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const endOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/**
 * An expiry date as people write it: "2027-05-31", "05/2027", "5/27", "May 2027". A month alone
 * means its last day. Returns YYYY-MM-DD, or null when it can't be read.
 */
export function parseExpiry(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    // The server's rule (packages/core dates): a real calendar date, or nothing.
    const iso = `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
    return isDateOnly(iso) ? iso : null;
  }
  m = /^(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$/.exec(s);
  if (m && +m[1]! >= 1 && +m[1]! <= 12) return endOfMonth(m[2]!.length === 2 ? 2000 + +m[2]! : +m[2]!, +m[1]!);
  m = /^([a-z]{3})[a-z]*\.?\s+(\d{4})$/.exec(s);
  if (m && MONTHS.includes(m[1]!)) return endOfMonth(+m[2]!, MONTHS.indexOf(m[1]!) + 1);
  return null;
}

/** A document's expiry in plain words, with a tone for its colour. */
export function expiryLabel(expiresOn: string | null, now = new Date()): { label: string; tone: "good" | "warn" | "bad" | "neutral" } {
  if (!expiresOn) return { label: "No expiry date", tone: "neutral" };
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - today) / 86_400_000);
  if (days < 0) return { label: "Expired", tone: "bad" };
  if (days <= 30) return { label: `Expires in ${days} day${days === 1 ? "" : "s"}`, tone: "warn" };
  const d = new Date(`${expiresOn}T12:00:00Z`);
  return { label: `Valid · until ${d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}`, tone: "good" };
}

/** Translate the dispatch route to the driver's lat/lon navigation format. */
export function driverStop(load: DriverLoad) {
  const stage = loadStage(load.status);
  const mid = load.intermediateStops?.[(load.stopIndex ?? 0) - 1];
  if (stage.next && mid) return { ...mid, lat: mid.latitude, lon: mid.longitude };
  return stage.next ? { ...load[stage.next], kind: stage.next } : null;
}

export function canFinish(load: DriverLoad) {
  const count = load.intermediateStops?.length ?? 0;
  return (!count || (load.stopIndex ?? 0) > count) && (load.status === "in_transit" || load.status === "at_delivery");
}

/**
 * "Still sharing?" reminder. A phone that stops sending mid-drive was most likely closed (an
 * iPhone never restarts a swiped-away app). While driving, fixes arrive every minute, so after a
 * fix at highway speed the phone schedules a local reminder and every newer batch pushes it
 * back. If the app is closed, the phone itself shows it and one tap starts sharing again.
 * Parked phones get no location updates at all, so the reminder is armed only at highway
 * speed: slowing down to park sends slower fixes first, which cancel it.
 */
export const STILL_SHARING_KPH = 30;
export const STILL_SHARING_AFTER_MS = 20 * 60_000;

/** Seconds until the reminder, or null to cancel it (newest point below highway speed, or none). */
export function stillSharingDelaySeconds(points: ReportPoint[]): number | null {
  const newest = points.reduce<ReportPoint | null>((a, p) => (!a || p.recordedAt > a.recordedAt ? p : a), null);
  if (!newest || (newest.speedKph ?? 0) < STILL_SHARING_KPH) return null;
  return STILL_SHARING_AFTER_MS / 1000;
}

/** The reason after "1 upload didn't go through": ": <reason>." with a full stop, or just "." when unknown. */
export function failReason(reason: string | null | undefined): string {
  const r = (reason ?? "").trim().replace(/[.!?]+$/, "");
  if (!r || /didn.t go through/i.test(r)) return ".";
  return `: ${r}.`;
}

/**
 * The line under the truck's name on Today (D3B): its year/make/model (or type), and the company
 * that assigned it when that isn't the company this sign-in shows ("· Bravo Haul").
 */
export function vehicleLine(vehicle: { description?: string | null; company?: { id: string; name: string } } | null, typeName: string | null, homeCompanyId: string): string {
  if (!vehicle) return "Your company can assign a vehicle to you.";
  const what = vehicle.description || typeName || "Vehicle details pending";
  return vehicle.company && vehicle.company.id !== homeCompanyId ? `${what} · ${vehicle.company.name}` : what;
}

/** Notifications that change the driver's company or truck: ask for them again at once instead of within a minute. */
export function refreshesToday(type: unknown): boolean {
  return type === "vehicle_assigned";
}

/* ---------- Today (D4) and Loads (D9) cards ---------- */

type Place = { name: string | null; address: string; lat: number; lon: number; timeZone?: string | null };
const place = (p: Place) => ({ lat: p.lat, lon: p.lon, ...(p.timeZone ? { timeZone: p.timeZone } : {}) });

/** A load as the shared progress bar reads it (@rio-gps/core/load-progress). */
export function progressInput(l: DriverLoad): LoadProgressInput {
  return {
    status: l.status as LoadStatus,
    pickup: { latitude: l.pickup.lat, longitude: l.pickup.lon },
    delivery: { latitude: l.delivery.lat, longitude: l.delivery.lon },
    intermediateStops: l.intermediateStops ?? null,
    stopIndex: l.stopIndex ?? null,
    routeDistanceM: l.routeDistanceM ?? null,
    distance: l.distance ?? null,
    eta: l.eta ?? null,
    lastPosition: l.lastPosition ?? null
  };
}

/** "Stop 2 of 4 · 228 of 541 km done · 313 km left" in the load's company units; null without a distance. */
export function progressText(l: DriverLoad): string | null {
  const system = l.units ?? "imperial";
  const p = loadProgress(progressInput(l));
  const line = progressLine(p, system, l.status as LoadStatus);
  if (!line || l.status === "delivered" || !(p.totalM > 0)) return line;
  return `${line} · ${wholeDistance(p.leftM, system)} left`;
}

/** "333 mi left" on the Today card's timeline; null when there is no route yet or the load is done. */
export function leftText(l: DriverLoad): string | null {
  if (l.status === "delivered") return null;
  const p = loadProgress(progressInput(l));
  if (!(p.totalM > 0)) return null;
  return `${wholeDistance(p.leftM, l.units ?? "imperial")} left`;
}

/**
 * A stop's appointment split for the timeline: "8:00 AM" big, "EST" small, the day above it when
 * it is not today ("Fri, Dec 4"). A no-appointment (FCFS) window stays whole in `clock`.
 */
export function timeParts(when: string | null): { day: string | null; clock: string; zone: string | null } | null {
  if (!when) return null;
  const at = when.lastIndexOf(" · ");
  const day = at >= 0 ? when.slice(0, at) : null;
  const rest = at >= 0 ? when.slice(at + 3) : when;
  const m = /^(\d{1,2}(?::\d{2})?\s?(?:AM|PM)?)\s+([A-Z]{2,5}|GMT[+-]\d{1,2}(?::\d{2})?)$/.exec(rest);
  if (!m) return { day: null, clock: when, zone: null };
  return { day: day === "Today" ? null : day, clock: m[1]!, zone: m[2]! };
}

/** The town of an address: "1046 Gardiners Rd, Kingston, ON K7P 1R7" → "Kingston". */
export function cityOf(address: string): string {
  const parts = address.split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length && /^(canada|usa|us|united states( of america)?)$/i.test(parts[parts.length - 1]!)) parts.pop();
  if (parts.length >= 3) return parts[parts.length - 2]!;
  return parts[0] ?? address.trim();
}

/** "Toronto → Montréal": the towns of the first pickup and the final delivery. */
export const routeTitle = (l: Pick<DriverLoad, "pickup" | "delivery">): string => `${cityOf(l.pickup.address)} → ${cityOf(l.delivery.address)}`;

/** A position this recent says the truck is moving now; older, it says nothing about now. */
export const LIVE_SPEED_MAX_AGE_MIN = 10;
/** Moving from this speed up, as on the map (trips: 5 km/h). */
const MOVING_KPH = 5;

export type LoadPillMeaning = "moving" | "in_transit" | "to_pickup" | "at_pickup" | "at_delivery" | "starts_later" | "late" | "delivered" | "no_signal" | "location_off";

/**
 * The status pill of a driver's load card. Done first, then what needs the driver (sharing
 * paused, no position, late), then moving with its speed, then where the load is.
 * `current` = the load on the road now; other open loads that haven't started say "Starts later".
 */
export function loadPill(l: DriverLoad, current: boolean, now = Date.now()): { meaning: LoadPillMeaning; label: string; detail: string | null } {
  if (l.status === "delivered") return { meaning: "delivered", label: "Delivered", detail: null };
  if ((l.status === "invited" || l.status === "tracking") && !current) return { meaning: "starts_later", label: "Starts later", detail: null };
  if (l.paused) return { meaning: "location_off", label: "Sharing paused", detail: null };
  if (l.stale) return l.byPhone ? { meaning: "location_off", label: "No location", detail: null } : { meaning: "no_signal", label: "No signal", detail: null };
  if (l.eta?.late || isAppointmentLate(driverAppointment(l, now)) || (!l.eta && minutesPastAppointment(l, nextStopOf(l), now) !== null)) return { meaning: "late", label: "Late", detail: null };
  if (l.status === "at_pickup") return { meaning: "at_pickup", label: "At pickup", detail: null };
  if (l.status === "at_delivery") return { meaning: "at_delivery", label: "At delivery", detail: null };
  const pos = l.lastPosition;
  const fresh = pos && now - Date.parse(pos.at) <= LIVE_SPEED_MAX_AGE_MIN * 60_000;
  if (fresh && pos.speedKph !== null && pos.speedKph >= MOVING_KPH) {
    const imperial = (l.units ?? "imperial") === "imperial";
    return { meaning: "moving", label: "Moving", detail: imperial ? `${Math.round(pos.speedKph / 1.609344)} mph` : `${Math.round(pos.speedKph)} km/h` };
  }
  if (l.status === "tracking" || l.status === "invited") return { meaning: "to_pickup", label: "To pickup", detail: null };
  return { meaning: "in_transit", label: "In transit", detail: null };
}

/** The stop the load is heading to, with its kind and appointment (for "late" without an ETA). */
function nextStopOf(l: DriverLoad): { kind: "pickup" | "delivery"; appointmentAt: string | null } | null {
  const s = driverStop(l);
  // "Late" is against the stop's deadline (an FCFS stop: when the place closes).
  return s ? { kind: s.kind, appointmentAt: stopDeadlineAt(s) } : null;
}

/** "25 min" / "1 h 20 min" late, rounded to 5 minutes. */
function lateWords(min: number): string {
  const m = Math.max(5, Math.round(min / 5) * 5);
  return `About ${hoursMinutes(m)} late`;
}


/** A time at a stop in its own zone (ETAs, delivered): "1:30 PM EST" today there, "Fri, Dec 11 · 7:00 AM EST" on another day. */
export function stopClock(p: Place, iso: string, now = Date.now()): string {
  return stopTime(place(p), iso, "12h", true, now);
}

/** An appointment at a stop, always with its day and zone: "Today · 10:30 AM EST", "Fri, Dec 11 · 7:00 AM EST". */
export function apptClock(p: Place, iso: string, now = Date.now()): string {
  return stopTime(place(p), iso, "12h", false, now);
}

/** The next stop's appointment as core sees it (on time, late, missed), worked out on the phone. */
export function driverAppointment(l: DriverLoad, now = Date.now()): AppointmentStatus | null {
  const pl = (p: Place & Timed) => ({ ...place(p), appointmentAt: stopDeadlineAt(p) });
  const middle = l.intermediateStops?.map((x) => (x.fcfs ? { ...x, appointmentAt: x.windowEndAt ?? null } : x));
  return appointmentStatus({ status: l.status as LoadStatus, stopIndex: l.stopIndex, pickup: pl(l.pickup), delivery: pl(l.delivery), intermediateStops: middle, eta: l.eta }, now);
}

/** "Missed 10:30 AM EST appt · 1 h 12 min ago" when the next stop's appointment passed unreached; else null. */
export function missedWords(l: DriverLoad, now = Date.now()): string | null {
  const a = driverAppointment(l, now);
  if (a?.state !== "missed") return null;
  const pl = (p: Place) => place(p);
  return appointmentWords({ pickup: pl(l.pickup), delivery: pl(l.delivery), intermediateStops: l.intermediateStops }, a, { now });
}

/** Arrived at this stop already (the load is at it, or past it). */
function arrivedAt(l: DriverLoad, kind: "pickup" | "delivery"): boolean {
  // Heading to a stop in the middle: arrived only while the load is at a stop.
  if (l.intermediateStops?.[(l.stopIndex ?? 0) - 1]) return l.status === "at_pickup" || l.status === "at_delivery" || l.status === "delivered";
  return kind === "pickup" ? l.status !== "invited" && l.status !== "tracking" : l.status === "at_delivery" || l.status === "delivered";
}

/**
 * Minutes late against the stop's appointment when the appointment has passed and the driver
 * isn't there yet (no ETA needed); null otherwise.
 */
export function minutesPastAppointment(l: DriverLoad, stop: { kind: "pickup" | "delivery"; appointmentAt: string | null } | null, now = Date.now()): number | null {
  if (!stop?.appointmentAt || l.status === "delivered" || arrivedAt(l, stop.kind)) return null;
  const by = Math.round((now - Date.parse(stop.appointmentAt)) / 60_000);
  return by > LATE_GRACE_MINUTES ? by : null;
}

/**
 * "ETA 1:05 PM" and whether that's on time ("On time" / "About 25 min late"). Without an
 * estimate, a passed appointment the driver hasn't reached still says late (eta null). Null when
 * there's nothing to say.
 */
export function etaWords(l: DriverLoad, stop: (Place & Timed & { kind?: "pickup" | "delivery" }) | null, now = Date.now()): { eta: string | null; verdict: string | null; late: boolean } | null {
  if (!stop) return null;
  // Passed and not reached: "Missed 10:30 AM EST appt · 1 h 12 min ago", whatever the ETA says.
  const missed = missedWords(l, now);
  if (!l.eta) {
    const past = stop.kind ? minutesPastAppointment(l, { kind: stop.kind, appointmentAt: stopDeadlineAt(stop) }, now) : null;
    return past === null ? null : { eta: null, verdict: missed ?? lateWords(past), late: true };
  }
  if (missed) return { eta: `ETA ${stopClock(stop, l.eta.at, now)}`, verdict: missed, late: true };
  const eta = `ETA ${stopClock(stop, l.eta.at, now)}`;
  const by = l.eta.lateByMinutes;
  if (by === null) return { eta, verdict: null, late: false };
  return l.eta.late || by > LATE_GRACE_MINUTES ? { eta, verdict: lateWords(by), late: true } : { eta, verdict: "On time", late: false };
}

/** One line for the next stop: "Appointment 4:00 AM EST · ETA 5:10 AM EST · About 1 h 10 min late". */
export function arrivalLine(l: DriverLoad, stop: (Place & Timed & { kind?: "pickup" | "delivery" }) | null, now = Date.now()): { text: string; verdict: string | null; late: boolean } | null {
  if (!stop) return null;
  const appt = stopExpectsText(stop, now);
  const e = etaWords(l, stop, now);
  const text = [appt, e?.eta].filter(Boolean).join(" · ");
  if (!text && !e?.verdict) return null;
  return { text, verdict: e?.verdict ?? null, late: e?.late ?? false };
}

/** "Delivered 2:14 PM" and on time or late against the delivery appointment. */
export function deliveredWords(l: DriverLoad): { when: string; verdict: string | null; late: boolean } {
  if (!l.deliveredAt) return { when: "Delivered", verdict: null, late: false };
  const when = `Delivered ${stopClock(l.delivery, l.deliveredAt, Date.parse(l.deliveredAt))}`;
  const due = stopDeadlineAt(l.delivery);
  if (!due) return { when, verdict: null, late: false };
  const by = Math.round((Date.parse(l.deliveredAt) - Date.parse(due)) / 60_000);
  return by > LATE_GRACE_MINUTES ? { when, verdict: lateWords(by), late: true } : { when, verdict: "On time", late: false };
}

/** "Stop 2 of 4" for the stop the load is heading to (two-stop loads: null). */
export function stopOfText(l: DriverLoad): string | null {
  const p = loadProgress(progressInput(l));
  return p.stopCount > 2 ? `Stop ${p.stopNumber} of ${p.stopCount}` : null;
}

/**
 * Up next (D4), two lines: "395 km · Sobeys DC Vaughan" and the pickup appointment in the pickup's
 * own zone with its day, "Appointment Fri, Dec 11 · 7:00 AM EST" (never a bare clock).
 */
export function upNextLine(l: DriverLoad, now = Date.now()): string {
  const first = l.pickup;
  const where = [loadMiles(l), placeName(first)].filter(Boolean).join(" · ");
  const expects = stopExpectsText(first, now);
  return expects ? `${where}\n${expects}` : where;
}

/** The first line under a load's reference: "Maple Leaf Foods · from Dhillon Transport". */
export function fromLine(l: DriverLoad): string {
  const shipper = l.pickup.name?.trim() || null;
  const from = l.from ? `from ${shortCompany(l.from.name)}` : null;
  return [shipper, from].filter(Boolean).join(" · ");
}

/**
 * Loads the driver finished, newest first, by day: "Yesterday · Wed, Dec 9". The day is the
 * delivery stop's day in its own zone, the same zone as the delivered time on the row, so a Halifax
 * delivery seen from Vancouver sits under the day its time says.
 */
export function doneByDay(loads: DriverLoad[], now = new Date()): { title: string; loads: DriverLoad[] }[] {
  const done = loads.filter((l) => l.status === "delivered").sort((a, b) => Date.parse(b.deliveredAt ?? "") - Date.parse(a.deliveredAt ?? ""));
  const groups: { key: string; title: string; loads: DriverLoad[] }[] = [];
  for (const l of done) {
    const d = l.deliveredAt ? new Date(l.deliveredAt) : null;
    const zone = stopZone(place(l.delivery));
    const dayKey = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
    const k = d ? dayKey(d) : "unknown";
    let g = groups.find((x) => x.key === k);
    if (!g) {
      const today = dayKey(now);
      const day = d ? d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: zone }) : "Earlier";
      g = { key: k, title: k === today ? `Today · ${day}` : k === addDays(today, -1) ? `Yesterday · ${day}` : day, loads: [] };
      groups.push(g);
    }
    g.loads.push(l);
  }
  return groups.map(({ title, loads: list }) => ({ title, loads: list }));
}

/**
 * The truck on a load card: the load's own truck. Older servers don't send it: then the driver's
 * truck only when the load is on that very truck, never another company's.
 */
export function loadTruckName(l: Pick<DriverLoad, "vehicle" | "vehicleId">, mine: { id: string; name: string } | null): string | null {
  if (l.vehicle) return l.vehicle.name;
  return mine && l.vehicleId && l.vehicleId === mine.id ? mine.name : null;
}

/**
 * What startTracking does with the background location task. On Android, Expo keeps the task
 * registered after the app process is killed (swiped away, force-stopped, battery saver), but the
 * foreground service is gone, so nothing is shared and the "Sharing location" notice is missing.
 * The first start in each app run therefore restarts a registered task on Android.
 */
export function sharingStartAction(registered: boolean, restartedThisRun: boolean, os: string): "start" | "restart" | "keep" {
  if (!registered) return "start";
  if (os === "android" && !restartedThisRun) return "restart";
  return "keep";
}

/** What each status means for the driver, under its name in "Change status". */
const STAGE_NOTE: Record<LoadManualStage, string> = {
  tracking: "On the way to the pickup",
  at_pickup: "Arrived at the pickup",
  in_transit: "Picked up and on the road",
  at_delivery: "Arrived at the delivery"
};

/**
 * "Change status" on the driver's load: the four statuses a driver may set by hand, forward or
 * back, with the one the load is in marked. Empty before the driver accepted and after the load
 * ended: then there is nothing to change (the same rule as the server, core manualStagesFor).
 */
export function stageChoices(status: string): { current: LoadManualStage | null; options: { value: LoadManualStage; label: string; note: string }[] } {
  if (!manualStagesFor(status as LoadStatus).length) return { current: null, options: [] };
  return {
    current: LOAD_MANUAL_STAGES.find((s) => s === status) ?? null,
    options: LOAD_MANUAL_STAGES.map((value) => ({ value, label: LOAD_MANUAL_STAGE_LABEL[value], note: STAGE_NOTE[value] }))
  };
}

/** Said on the load after the change went through: "Status changed to In transit. Acme Freight can see it." */
export const stageChangedText = (stage: LoadManualStage, company: string | null | undefined): string =>
  `Status changed to ${LOAD_MANUAL_STAGE_LABEL[stage]}. ${company?.trim() ? shortCompany(company.trim()) : "Dispatch"} can see it.`;

/* ---------- Documents on a load: paperwork and fuel receipts ---------- */

/** Adding paperwork or a fuel receipt closes this long after delivery (the server's rule, PAPERWORK_OPEN_DAYS). */
export const PAPERWORK_OPEN_MS = 24 * 3_600_000;

type DocLoad = Pick<DriverLoad, "status" | "deliveredAt" | "canAddFuelReceipt" | "kind">;

/** Delivered more than a day ago: the load's files can be opened, nothing new can be added. */
const closedForAdding = (l: Pick<DriverLoad, "status" | "deliveredAt">, now: number): boolean =>
  l.status === "delivered" && !!l.deliveredAt && now - Date.parse(l.deliveredAt) >= PAPERWORK_OPEN_MS;

/** The driver can add shipment paperwork (BOL, POD, photos): once the load has started, until a day after delivery. */
export function paperworkOpen(l: Pick<DriverLoad, "status" | "deliveredAt">, now = Date.now()): boolean {
  return l.status !== "invited" && !closedForAdding(l, now);
}

/** Fuel receipts belong to the carrier the driver works for: its own loads only, never a broker's or an outside company's. */
export const fuelAllowed = (l: Pick<DriverLoad, "canAddFuelReceipt" | "kind">): boolean => Boolean(l.canAddFuelReceipt) && l.kind === "own";

/**
 * "Add fuel receipt" shows on a load from before the pickup until a day after delivery (drivers
 * fuel before they load and after they unload), the same window the server accepts.
 */
export function canAddFuel(l: DocLoad, now = Date.now()): boolean {
  return fuelAllowed(l) && !closedForAdding(l, now);
}

/**
 * The load a fuel receipt added from Today goes to: the load the driver is on, else another open
 * load of their carrier (soonest first), else the one delivered last, within a day. Null when the
 * driver has no carrier load to put it on.
 */
export function fuelLoad(loads: DriverLoad[] | null | undefined, ctx: DriverContext = {}, now = Date.now()): DriverLoad | null {
  const all = uniqueLoads(loads ?? []);
  const today = todayLoads(all, ctx);
  const open = [today.now, ...today.upNext, ...all.filter((l) => l.status !== "delivered")].filter((l): l is DriverLoad => !!l);
  const hit = open.find((l) => canAddFuel(l, now));
  if (hit) return hit;
  const done = all.filter((l) => l.status === "delivered" && canAddFuel(l, now)).sort((a, b) => Date.parse(b.deliveredAt ?? "") - Date.parse(a.deliveredAt ?? ""));
  return done[0] ?? null;
}

/** The truck the driver was given by a company they work for (Today's "Assigned vehicle"). */
export interface FuelTruck { id: string; name: string; company?: { id: string; name: string } | null }

/**
 * Where "Add fuel receipt" on a load sends the receipt. The carrier's own load: onto the load
 * (fuel receipts list). A broker's or another company's load the driver hauls with a carrier's
 * truck: to that truck's receipts at the carrier, preset to Fuel and naming the load, so the
 * carrier that pays for fuel gets it and the broker never sees it. No truck and not the
 * carrier's load: no button. Closed a day after delivery, like the load's paperwork.
 */
export type FuelTarget =
  | { to: "load" }
  | { to: "truck"; vehicleId: string; vehicleName: string; company: string | null; title: string; note: string };

export function fuelTarget(l: DocLoad & Pick<DriverLoad, "reference">, truck: FuelTruck | null | undefined, now = Date.now()): FuelTarget | null {
  if (canAddFuel(l, now)) return { to: "load" };
  if (!truck || closedForAdding(l, now) || l.status === "cancelled" || l.status === "declined") return null;
  return { to: "truck", vehicleId: truck.id, vehicleName: truck.name, company: truck.company?.name ?? null, title: `Fuel · load ${l.reference}`, note: `Fuel for load ${l.reference}.` };
}

export type DriverDocAction = "paperwork" | "fuel" | "documents" | "fuel_list";

/**
 * The document buttons on the driver's load, in order: "Add BOL / POD" and "Add fuel receipt"
 * while adding is open; a day after delivery "View documents" and "Fuel receipts" (read only).
 * A request not accepted yet has none; a broker's load never has the fuel ones.
 */
export function driverDocActions(l: DocLoad & Partial<Pick<DriverLoad, "reference">>, now = Date.now(), truck?: FuelTruck | null): DriverDocAction[] {
  const out: DriverDocAction[] = [];
  if (paperworkOpen(l, now)) out.push("paperwork");
  else if (l.status === "delivered") out.push("documents");
  if (canAddFuel(l, now) || fuelTarget({ ...l, reference: l.reference ?? "" }, truck, now)) out.push("fuel");
  else if (fuelAllowed(l)) out.push("fuel_list");
  return out;
}

/* ---------- Pickup and delivery, told apart (cards and the load screen) ---------- */

export interface StopEnd {
  /** The town: "Toronto". */
  place: string;
  /** "Fri, Dec 11 · 5:25 AM EST" in the stop's own zone, the open hours of an FCFS stop, or null with no time. */
  when: string | null;
}

/** The appointment of one stop for a card, always with the stop's zone. */
function stopEndWhen(s: DriverStop, now: number): string | null {
  const where = place({ name: s.name, address: s.address, lat: s.lat, lon: s.lon, timeZone: s.timeZone });
  if (s.fcfs) return s.appointmentAt ? fcfsWindowText(where, s.appointmentAt, s.windowEndAt, { now }) : FCFS_LABEL;
  return s.appointmentAt ? stopTime(where, s.appointmentAt, "12h", false, now) : null;
}

/** The first pickup and the final delivery of a load: town and appointment, for the green and red markers. */
export function stopEnds(l: Pick<DriverLoad, "pickup" | "delivery">, now = Date.now()): { pickup: StopEnd; delivery: StopEnd } {
  return {
    pickup: { place: cityOf(l.pickup.address), when: stopEndWhen(l.pickup, now) },
    delivery: { place: cityOf(l.delivery.address), when: stopEndWhen(l.delivery, now) }
  };
}

/** The Done tab's filters (owner, 2026-12-20): every delivered load, by when and a search. */
export type DoneWhen = "week" | "month" | "all";
export const DONE_WHEN: { value: DoneWhen; label: string }[] = [
  { value: "week", label: "7 days" },
  { value: "month", label: "30 days" },
  { value: "all", label: "All" }
];
export function filterDone(loads: readonly DriverLoad[], when: DoneWhen, q = "", now = Date.now()): DriverLoad[] {
  const since = when === "week" ? now - 7 * 86_400_000 : when === "month" ? now - 30 * 86_400_000 : -Infinity;
  const s = q.trim().toLowerCase();
  const seen = new Set<string>();
  return loads.filter((l) => {
    if (l.status !== "delivered" || seen.has(l.id)) return false;
    seen.add(l.id);
    const at = l.deliveredAt ? Date.parse(l.deliveredAt) : NaN;
    if (Number.isFinite(at) && at < since) return false;
    if (!s) return true;
    return [l.reference, l.from?.name, l.pickup?.name, l.pickup?.address, l.delivery?.name, l.delivery?.address].some((v) => typeof v === "string" && v.toLowerCase().includes(s));
  });
}
