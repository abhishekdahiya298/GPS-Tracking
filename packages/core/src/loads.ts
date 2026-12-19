/**
 * Broker loads: pure rules for a load's automatic status and its arrival estimate.
 * No I/O here; the web app stores the result and records the events.
 *
 * A load moves forward only:
 *   invited → tracking → at_pickup → in_transit → at_delivery → delivered
 * cancelled and declined are end states set by people, never by positions.
 * Leaving the delivery location counts as delivered (the truck has unloaded and gone),
 * and the broker can also mark a load delivered by hand at any time.
 */
import { haversineMeters, type LonLat } from "./geo.js";

export const LOAD_STATUSES = ["invited", "tracking", "at_pickup", "in_transit", "at_delivery", "delivered", "cancelled", "declined"] as const;
export type LoadStatus = (typeof LOAD_STATUSES)[number];

/** Statuses in which the load is finished and the driver's link no longer accepts positions. */
export const LOAD_END_STATUSES: readonly LoadStatus[] = ["delivered", "cancelled", "declined"];
/** Statuses in which the driver has accepted and positions are expected. */
export const LOAD_TRACKING_STATUSES: readonly LoadStatus[] = ["tracking", "at_pickup", "in_transit", "at_delivery"];

export const isLoadEnded = (s: LoadStatus) => LOAD_END_STATUSES.includes(s);
export const isLoadTracking = (s: LoadStatus) => LOAD_TRACKING_STATUSES.includes(s);

export const LOAD_EVENT_TYPES = [
  "created",
  "invite_sent",
  "accepted",
  "declined",
  "sharing_stopped",
  "sharing_resumed",
  "arrived_pickup",
  "departed_pickup",
  "arrived_delivery",
  "departed_delivery",
  "delivered",
  "cancelled",
  "updated",
  "paperwork_added",
  /** A file moved to the 30-day trash (by the office, or taken back by the driver who sent it). */
  "paperwork_removed",
  /** A file brought back from the trash. */
  "paperwork_restored",
  "paperwork_reminder",
  "packet_sent",
  "archived",
  "restored"
] as const;
export type LoadEventType = (typeof LOAD_EVENT_TYPES)[number];

/**
 * How many of a load's extra stops (between the first pickup and the final delivery, in route order)
 * are already reached and can't change. `stopIndex` is the route index of the stop the load is heading
 * to (0 = first pickup, i = extra stop i, extra + 1 = final delivery); at a stop, that stop counts as reached.
 * Before the first pickup (invited, tracking) nothing is reached; stops after the reached ones can be
 * added, removed and reordered.
 */
export function reachedExtraStops(status: LoadStatus, stopIndex: number | null | undefined, extraCount: number): number {
  if (status === "invited" || status === "tracking") return 0;
  if (stopIndex === null || stopIndex === undefined) return extraCount;
  const atStop = status === "at_pickup" || status === "at_delivery" ? 1 : 0;
  return Math.max(0, Math.min(extraCount, stopIndex - 1 + atStop));
}

/** A stop as stored on a load or as an edit sends it (reachedStopChange). */
export interface LockedStop {
  kind?: string;
  name?: string | null;
  address: string;
  latitude: number;
  longitude: number;
  radiusM?: number | null;
  appointmentAt?: string | Date | null;
  number?: string | null;
  timeZone?: string | null;
}

/**
 * What an edit changes on a stop the load already reached, or null when it sends the stop as it
 * was. Reached stops are locked whole (2026-12-11): kind, place, name, address, appointment (a new
 * one would rewrite the on-time / late verdict after the fact), its number, radius and zone.
 * Forms send times to the minute and empty text as null, so those compare loosely; a zone left
 * out (older app builds) means "keep".
 */
export function reachedStopChange(stored: LockedStop, sent: LockedStop): "kind" | "place" | "name" | "address" | "appointment" | "number" | "radius" | "timeZone" | null {
  const text = (v: string | null | undefined) => (v ?? "").trim().replace(/\s+/g, " ");
  const ms = (v: string | Date | null | undefined) => (v == null || v === "" ? null : new Date(v).getTime());
  if ((stored.kind ?? null) !== (sent.kind ?? null)) return "kind";
  if (Math.abs(stored.latitude - sent.latitude) >= 1e-6 || Math.abs(stored.longitude - sent.longitude) >= 1e-6) return "place";
  if (text(stored.name) !== text(sent.name)) return "name";
  if (text(stored.address) !== text(sent.address)) return "address";
  const a = ms(stored.appointmentAt);
  const b = ms(sent.appointmentAt);
  if ((a === null) !== (b === null) || (a !== null && b !== null && Math.abs(a - b) >= 60_000)) return "appointment";
  if (text(stored.number) !== text(sent.number)) return "number";
  if (sent.radiusM != null && stored.radiusM != null && stored.radiusM !== sent.radiusM) return "radius";
  if (sent.timeZone !== undefined && (stored.timeZone ?? null) !== (sent.timeZone ?? null)) return "timeZone";
  return null;
}

export const LOAD_RADIUS_MIN_M = 100;
export const LOAD_RADIUS_MAX_M = 5_000;
export const LOAD_RADIUS_DEFAULT_M = 500;

/** A position must be at least this accurate (meters) to change the status. */
export const STATUS_MAX_ACCURACY_M = 500;
/** Leaving needs to be this far beyond the radius, so GPS jitter at the edge does not flap. */
const EXIT_FACTOR = 1.2;

export interface LoadStop {
  latitude: number;
  longitude: number;
  radiusM: number;
}

export interface LoadPosition {
  latitude: number;
  longitude: number;
  /** Reported accuracy in meters; null when unknown (trackers), which is treated as precise. */
  accuracyM: number | null;
}

export interface StatusStep {
  status: LoadStatus;
  /** Events caused by this position, oldest first. Empty when nothing changed. */
  events: LoadEventType[];
}

const ll = (p: { latitude: number; longitude: number }): LonLat => [p.longitude, p.latitude];
export const distanceToStopM = (p: { latitude: number; longitude: number }, stop: LoadStop) => haversineMeters(ll(p), ll(stop));
const inside = (p: LoadPosition, stop: LoadStop) => distanceToStopM(p, stop) <= stop.radiusM;
const leftStop = (p: LoadPosition, stop: LoadStop) => distanceToStopM(p, stop) > stop.radiusM * EXIT_FACTOR;

/**
 * The status after one new position. Only moves forward; ignores imprecise positions.
 * A load that skips a stage (e.g. first seen already at delivery) records only what was seen.
 */
export function nextLoadStatus(current: LoadStatus, pos: LoadPosition, pickup: LoadStop, delivery: LoadStop): StatusStep {
  const none = { status: current, events: [] };
  if (!isLoadTracking(current)) return none;
  if (pos.accuracyM !== null && pos.accuracyM > STATUS_MAX_ACCURACY_M) return none;
  switch (current) {
    case "tracking":
      if (inside(pos, pickup)) return { status: "at_pickup", events: ["arrived_pickup"] };
      if (inside(pos, delivery)) return { status: "at_delivery", events: ["arrived_delivery"] };
      return none;
    case "at_pickup":
      if (inside(pos, delivery)) return { status: "at_delivery", events: ["departed_pickup", "arrived_delivery"] };
      if (leftStop(pos, pickup)) return { status: "in_transit", events: ["departed_pickup"] };
      return none;
    case "in_transit":
      return inside(pos, delivery) ? { status: "at_delivery", events: ["arrived_delivery"] } : none;
    case "at_delivery":
      return leftStop(pos, delivery) ? { status: "delivered", events: ["departed_delivery", "delivered"] } : none;
    default:
      return none;
  }
}

/** Straight-line distance is multiplied by this to approximate road distance. */
export const ROAD_FACTOR = 1.3;
/** Average truck speed for the estimate, including stops (km/h). */
export const ETA_AVERAGE_KPH = 80;
/** Arriving up to this many minutes after the appointment is still "on time". */
export const LATE_GRACE_MINUTES = 15;

/**
 * Was a delivered load on time? Compares when it arrived at the final delivery (loads.delivery_arrived_at;
 * when it was delivered, loads.ended_at, if no arrival was recorded) with the delivery appointment,
 * with the same grace as the ETA. Null when it isn't delivered or had no appointment.
 */
export function deliveryPunctuality(
  status: string,
  endedAt: Date | string | null | undefined,
  appointmentAt: Date | string | null | undefined,
  /** When it arrived at the final delivery (geofence entry, the position's time). Judged here when known (bugs-edge E-04): unloading time doesn't make a load late. */
  arrivedAt?: Date | string | null
): { late: boolean; lateByMinutes: number } | null {
  const at = arrivedAt ?? endedAt;
  if (status !== "delivered" || !at || !appointmentAt) return null;
  const ended = new Date(at).getTime();
  const appt = new Date(appointmentAt).getTime();
  if (!Number.isFinite(ended) || !Number.isFinite(appt)) return null;
  const lateByMinutes = Math.round((ended - appt) / 60_000);
  return { late: lateByMinutes > LATE_GRACE_MINUTES, lateByMinutes };
}

export interface LoadEta {
  /** Which stop the estimate is for. */
  target: "pickup" | "delivery";
  /** Estimated road distance remaining, meters. */
  distanceM: number;
  eta: Date;
  /** Minutes after the appointment (negative = early); null without an appointment. */
  lateByMinutes: number | null;
  late: boolean;
}

/**
 * A simple arrival estimate from the last position: straight line × ROAD_FACTOR at
 * ETA_AVERAGE_KPH. Only meaningful while heading to a stop (tracking or in transit).
 */
/** No ETA from a position farther than this from the stop (straight line; North America is ~5,500 km wide). */
export const ETA_MAX_STRAIGHT_KM = 6000;
/** No ETA on screen from a position older than this: it would be a guess, not an estimate. */
export const ETA_MAX_AGE_HOURS = 12;

export function etaPositionFresh(lastPositionAt: Date, now: Date): boolean {
  return now.getTime() - lastPositionAt.getTime() <= ETA_MAX_AGE_HOURS * 3_600_000;
}

export function estimateLoadEta(
  status: LoadStatus,
  from: { latitude: number; longitude: number },
  fromAt: Date,
  pickup: LoadStop & { appointmentAt: Date | null },
  delivery: LoadStop & { appointmentAt: Date | null },
  intermediate?: IntermediateStop
): LoadEta | null {
  if (status === "in_transit" && intermediate) {
    const stop = { ...intermediate, appointmentAt: intermediate.appointmentAt ? new Date(intermediate.appointmentAt) : null };
    return estimateLoadEta(intermediate.kind === "pickup" ? "tracking" : "in_transit", from, fromAt, stop, stop);
  }
  const target = status === "tracking" ? "pickup" : status === "in_transit" ? "delivery" : null;
  if (!target) return null;
  const stop = target === "pickup" ? pickup : delivery;
  const straightM = distanceToStopM(from, stop);
  // A ping from another continent (a test phone, a wrong fix) gives a meaningless ETA.
  if (straightM > ETA_MAX_STRAIGHT_KM * 1000) return null;
  const distanceM = Math.round(straightM * ROAD_FACTOR);
  const eta = new Date(fromAt.getTime() + (distanceM / 1000 / ETA_AVERAGE_KPH) * 3_600_000);
  const lateByMinutes = stop.appointmentAt ? Math.round((eta.getTime() - stop.appointmentAt.getTime()) / 60_000) : null;
  return { target, distanceM, eta, lateByMinutes, late: lateByMinutes !== null && lateByMinutes > LATE_GRACE_MINUTES };
}

/** No position for this long while tracking is shown as "no recent location". */
export const LOAD_STALE_MINUTES = 30;

export function isLoadPositionStale(lastPositionAt: Date | null, now: Date): boolean {
  return lastPositionAt === null || now.getTime() - lastPositionAt.getTime() > LOAD_STALE_MINUTES * 60_000;
}

/** A phone clock a little off still counts (same slack as the driver's position feed). */
const PHONE_CLOCK_SLACK_MS = 2 * 60_000;

export interface LoadSignalInput<P extends { at: Date }> {
  status: LoadStatus;
  trackingMode: "phone" | "vehicle";
  /** The driver paused sharing for this load. */
  sharingStopped: boolean;
  /** The load's own last position (what the feed applied to it). */
  lastPosition: P | null;
  /** Since when positions are expected: accepted, else created. */
  startedAt: Date;
  /**
   * The driver's phone as the Drivers list sees it (phone-tracked loads only): its app state
   * (core phoneAppState) and newest position. Undefined/null when the driver is not one of the
   * company's drivers (then only the load's own positions count).
   */
  phone?: {
    appState: "sharing" | "stale" | "location_off" | "signed_out" | "no_app";
    position: P | null;
    /**
     * Tracker first (owner 2026-12-19): the driver drives a truck with a RIO tracker. Its newest
     * position counts for the load too, and while it reports the load is not "Location off" even
     * if the phone is quiet; the phone is the backup.
     */
    truck?: { position: P | null } | null;
  } | null;
}

export interface LoadSignal<P> {
  /** Tracking, not paused, and nothing heard: "Location off" (phone) / "No signal" (truck). */
  stale: boolean;
  /** The newest position for the load (the phone's when it is newer than the load's own). */
  position: P | null;
}

/**
 * Heading to pickup, not paused, not stale and no position yet: "Waiting for first location"
 * (never "Location off": the driver may have signed in seconds ago). Later stages were reached by
 * positions, so they always have one. Clients work it out from the summary.
 */
export function awaitingFirstLocation(l: { status: LoadStatus | string; startsLater?: boolean; stale: boolean; sharingStopped: boolean; hasPosition: boolean }): boolean {
  return l.status === "tracking" && !l.startsLater && !l.stale && !l.sharingStopped && !l.hasPosition;
}

/** Dashboard grouping (web A45 and both apps): one rule for tiles, ring, map chips, pills and chips. */
export type LoadLook = "on_time" | "late" | "off" | "waiting";

export interface LoadLookInput {
  status: LoadStatus | string;
  /** A phone load waiting its turn (phoneLoadTurn): reads like a load not started yet. */
  startsLater?: boolean;
  stale: boolean;
  sharingStopped: boolean;
  hasPosition: boolean;
  /** The ETA is past the next appointment, or that appointment passed unreached. */
  late: boolean;
  /** The next stop's appointment passed unreached (appointmentStatus state "missed"). */
  missed: boolean;
}

/**
 * One rule for web loadLook, the owner app's pill and the broker app's chips (2026-12-11):
 * - a missed appointment is Late, even before the driver accepts;
 * - not started (invited / starts later) is Waiting;
 * - Late (ETA or appointment) wins over Location off / No signal / paused: the location problem is
 *   then a second line (loadSignalNote), so the Late counts agree everywhere;
 * - no position yet and not stale: Waiting (for the first location), not off.
 */
export function loadLook(l: LoadLookInput): LoadLook {
  if (l.missed) return "late";
  if (l.status === "invited" || l.startsLater) return "waiting";
  if (l.late) return "late";
  if (l.stale || l.sharingStopped) return "off";
  if (!l.hasPosition) return awaitingFirstLocation(l) ? "waiting" : "off";
  return "on_time";
}

/** The location side of a load, said on its own (a second line under a Late pill). */
export type LoadSignalNote = "paused" | "location_off" | "no_signal" | "first_location";

export const LOAD_SIGNAL_WORDS: Record<LoadSignalNote, string> = {
  paused: "Sharing stopped",
  location_off: "Location off",
  no_signal: "No signal",
  first_location: "Waiting for first location"
};

export function loadSignalNote(l: Omit<LoadLookInput, "late" | "missed"> & { trackingMode: "phone" | "vehicle" }): LoadSignalNote | null {
  if (!isLoadTracking(l.status as LoadStatus) || l.startsLater) return null;
  if (l.sharingStopped) return "paused";
  if (l.stale) return l.trackingMode === "vehicle" ? "no_signal" : "location_off";
  if (awaitingFirstLocation(l)) return "first_location";
  return null;
}

/** The light background of a load's row or card: one of five washes, the same on every loads list. */
export type LoadTint = "good" | "brand" | "warn" | "bad" | "neutral";

export interface LoadTintInput extends LoadLookInput {
  trackingMode: "phone" | "vehicle";
  /** Carrier lists: nobody is on the load yet ("Needs a driver"). Brokers never set it. */
  needsDriver?: boolean;
}

/**
 * One rule for the tint behind a load in a list (the fleet owner's and the broker's, website and
 * app), so a row's background always agrees with its status pill:
 * - red: Late (also a missed appointment), declined, needs a driver, sharing stopped, a phone's location off;
 * - grey: a truck tracker with no signal, cancelled, starts later / not started (truck);
 * - amber: waiting for the driver to accept, or for the first location;
 * - blue: at a pickup or a delivery;
 * - green: on the way (to pickup, in transit) and delivered.
 */
export function loadTint(l: LoadTintInput): LoadTint {
  if (l.status === "delivered") return "good";
  if (l.status === "cancelled") return "neutral";
  if (l.status === "declined") return "bad";
  if (l.needsDriver) return "bad";
  const look = loadLook(l);
  if (look === "late") return "bad";
  if (l.sharingStopped) return "bad";
  if (l.stale) return l.trackingMode === "vehicle" ? "neutral" : "bad";
  if (l.startsLater) return "neutral";
  if (l.status === "invited") return l.trackingMode === "phone" ? "warn" : "neutral";
  if (look === "waiting") return "warn";
  if (l.status === "at_pickup" || l.status === "at_delivery") return "brand";
  return "good";
}

/**
 * One rule for "is this load's location off", so the driver card and the load card agree
 * (2026-12-10, Priya Nair: Drivers said "Driving · 60 mph", the load said "Location off").
 *
 * - Only a load being tracked and not paused can be stale.
 * - Truck loads (and phone loads whose driver we can't see): no position for LOAD_STALE_MINUTES.
 * - Phone loads with the driver's phone known: the phone's own state decides, the same one the
 *   driver card uses (driverStatus). A phone that checks in with location on is not "location off"
 *   (it may be parked, saving battery: the driver card says "Stopped"); a phone that has location
 *   off, stopped checking in or signed out is, whatever the last position. The phone's newest
 *   position since the load started also counts as the load's position.
 */
export function loadSignal<P extends { at: Date }>(i: LoadSignalInput<P>, now: Date): LoadSignal<P> {
  if (!isLoadTracking(i.status) || i.sharingStopped) return { stale: false, position: i.lastPosition };
  let position = i.lastPosition;
  const phone = i.trackingMode === "phone" ? i.phone ?? null : null;
  const p = phone?.position ?? null;
  if (p && p.at.getTime() >= i.startedAt.getTime() - PHONE_CLOCK_SLACK_MS && p.at.getTime() <= now.getTime() + PHONE_CLOCK_SLACK_MS && (!position || p.at > position.at)) position = p;
  const tp = phone?.truck?.position ?? null;
  const truckFresh = !!tp && tp.at.getTime() >= i.startedAt.getTime() - PHONE_CLOCK_SLACK_MS && tp.at.getTime() <= now.getTime() + PHONE_CLOCK_SLACK_MS;
  if (tp && truckFresh && (!position || tp.at > position.at)) position = tp;
  if (tp && truckFresh && !isLoadPositionStale(tp.at, now)) return { stale: false, position };
  // Signed in, location not refused, but nothing heard since the load started (no position for the
  // load, none from the phone since then): waiting for the first location, like the driver's own
  // app (stale only LOAD_STALE_MINUTES after the start), never "Location off" at once (2026-12-11).
  if (phone && phone.appState === "stale" && !position) return { stale: isLoadPositionStale(i.startedAt, now), position };
  if (phone && phone.appState !== "no_app") return { stale: phone.appState !== "sharing", position };
  return { stale: isLoadPositionStale(position?.at ?? i.startedAt, now), position };
}

export interface LoadDistance {
  /** Pickup → delivery, metres. */
  meters: number;
  /** True when it's the straight line × ROAD_FACTOR, not a real road route ("about"). */
  estimated: boolean;
}

/** The load's length: the road route when a routing service gave one, else straight line × ROAD_FACTOR. */
export function loadDistance(routeDistanceM: number | null | undefined, pickup: { latitude: number; longitude: number }, delivery: { latitude: number; longitude: number }, middle: readonly { latitude: number; longitude: number }[] = []): LoadDistance {
  // The road route (lib/road-distance.ts) runs through every stop in order, so it wins for multi-stop loads too.
  if (routeDistanceM && routeDistanceM > 0) return { meters: routeDistanceM, estimated: false };
  if (middle.length) {
    const route = [pickup, ...middle, delivery];
    return { meters: route.slice(1).reduce((sum, stop, i) => sum + loadDistance(null, route[i]!, stop).meters, 0), estimated: true };
  }
  return { meters: Math.round(haversineMeters(ll(pickup), ll(delivery)) * ROAD_FACTOR), estimated: true };
}

/** "412 mi" / "about 663 km": whole units, "about" for an estimate. */
export function formatLoadDistance(d: LoadDistance | null | undefined, system: "imperial" | "metric"): string | null {
  if (!d || !(d.meters > 0)) return null;
  const v = Math.round(system === "imperial" ? d.meters / 1609.344 : d.meters / 1000);
  const s = `${Math.max(1, v).toLocaleString("en-US")} ${system === "imperial" ? "mi" : "km"}`;
  return d.estimated ? `about ${s}` : s;
}

export type StopKind = "pickup" | "delivery";
export interface IntermediateStop extends LoadStop {
  kind: StopKind;
  name: string | null;
  address: string;
  appointmentAt: string | null;
  /** Pickup # or delivery # for this stop (PO, BOL, appointment #). Optional. */
  number?: string | null;
  /** Time zone chosen for this stop; absent = from the address (stopZone). */
  timeZone?: string | null;
  /** No appointment (first come, first served): appointmentAt is when the place opens, windowEndAt when it closes. */
  fcfs?: boolean;
  windowEndAt?: string | null;
}

export function orderedStops<T>(pickup: T, middle: readonly (T & { kind: StopKind })[] | undefined, delivery: T) {
  return [{ ...pickup, kind: "pickup" as const }, ...(middle ?? []), { ...delivery, kind: "delivery" as const }];
}

/** Multi-stop routes must visit each stop in order. Keep the legacy two-stop
 * shortcut for trackers that first report at the final destination. */
export function advanceRoute(status: LoadStatus, index: number, pos: LoadPosition, stops: readonly (LoadStop & { kind: StopKind })[]) {
  if (stops.length === 2) {
    const step = nextLoadStatus(status, pos, stops[0]!, stops[1]!);
    return { ...step, index: ["in_transit", "at_delivery", "delivered"].includes(step.status) ? 1 : 0 };
  }
  const events: LoadEventType[] = [];
  if (!isLoadTracking(status) || (pos.accuracyM !== null && pos.accuracyM > STATUS_MAX_ACCURACY_M)) return { status, index, events };
  if (status === "at_pickup" || status === "at_delivery") {
    if (!leftStop(pos, stops[index]!)) return { status, index, events };
    events.push(status === "at_pickup" ? "departed_pickup" : "departed_delivery");
    if (index === stops.length - 1) {
      events.push("delivered");
      return { status: "delivered" as const, index, events };
    }
    index++;
    status = "in_transit";
  }
  const target = stops[index]!;
  if (inside(pos, target)) {
    status = target.kind === "pickup" ? "at_pickup" : "at_delivery";
    events.push(target.kind === "pickup" ? "arrived_pickup" : "arrived_delivery");
  }
  return { status, index, events };
}

/**
 * What a driver is busy with, for pickers like Change driver (web and app), with the Drivers
 * list's rule: a load the driver accepted (or that follows the truck) and has not ended is theirs
 * ("on PO-4462"); a load still waiting for their yes is only a request ("Request sent · PO-4462").
 * `request` is the Drivers list's pending request; an "invited" `load` (older servers, the map's
 * open load) counts as one too.
 */
export function driverWork(load: { reference: string; status: LoadStatus } | null | undefined, request?: { reference: string } | null): { state: "free" | "on_load" | "request"; text: string } {
  if (load && !isLoadEnded(load.status) && load.status !== "invited") return { state: "on_load", text: `on ${load.reference}` };
  const pending = request ?? (load && load.status === "invited" ? load : null);
  if (pending) return { state: "request", text: `Request sent · ${pending.reference}` };
  return { state: "free", text: "free now" };
}

/* ---------- whose turn: one phone, several loads (bugs-matrix W-7) ---------- */

/** Statuses where a load is under way: past "heading to pickup". */
export const LOAD_UNDER_WAY_STATUSES: readonly LoadStatus[] = ["at_pickup", "in_transit", "at_delivery"];

/** One of the open loads that name the same driver phone (any company, phone- or truck-tracked). */
export interface PhoneQueueLoad {
  id: string;
  status: LoadStatus;
  trackingMode: "phone" | "vehicle";
  /**
   * The driver has it: accepted in the app, or sent by a company the driver works for (those need
   * no answer). A request still waiting for an answer is not the driver's yet.
   */
  taken: boolean;
  pickupAppointmentAt: Date | string | null;
  createdAt: Date | string;
}

const ms = (v: Date | string | null) => (v === null ? null : new Date(v).getTime());

/**
 * Which of one driver's phone loads the phone tracks now. Opening the driver app used to start
 * every load sent to the driver, even one for next March, and the owner then saw "32 h late to
 * pickup" worked out from where the driver was on another load (2026-12-10).
 *
 * - A phone load under way (at pickup, in transit, at delivery) is tracked.
 * - Otherwise, when the driver has nothing under way (no phone load and no truck load naming this
 *   phone), the one load the driver takes next: one already started (or accepted) first, then the
 *   soonest pickup appointment (else when it was made), like the driver app's Today ("Your load now").
 * - Every other taken load waits its turn: "Starts later", no position, no ETA, never late from a
 *   position collected for another load.
 *
 * Returns the ids of the loads that track now; `later` lists the taken ones that wait.
 */
export function phoneLoadTurn(loads: readonly PhoneQueueLoad[]): { now: Set<string>; later: Set<string> } {
  const open = loads.filter((l) => !isLoadEnded(l.status));
  const underWay = open.filter((l) => LOAD_UNDER_WAY_STATUSES.includes(l.status));
  const now = new Set(underWay.filter((l) => l.trackingMode === "phone").map((l) => l.id));
  const waiting = open
    .filter((l) => l.trackingMode === "phone" && l.taken && (l.status === "invited" || l.status === "tracking"))
    // One the driver already started (or accepted) goes before one that hasn't started.
    .sort((a, b) => Number(b.status === "tracking") - Number(a.status === "tracking") || (ms(a.pickupAppointmentAt) ?? ms(a.createdAt)!) - (ms(b.pickupAppointmentAt) ?? ms(b.createdAt)!) || ms(a.createdAt)! - ms(b.createdAt)! || a.id.localeCompare(b.id));
  if (!underWay.length && waiting[0]) now.add(waiting[0].id);
  return { now, later: new Set(waiting.filter((l) => !now.has(l.id)).map((l) => l.id)) };
}

/**
 * A stop with no appointment (first come, first served): the place takes trucks in arrival
 * order while it is open. `appointmentAt` is then when it opens and `windowEndAt` when it closes.
 */
export interface StopTiming {
  appointmentAt: Date | string | null | undefined;
  fcfs?: boolean | null;
  windowEndAt?: Date | string | null;
}

/**
 * The time a stop is late against: the appointment, or for a first come, first served stop the
 * end of its open hours. Null = nothing to be late for (no time given, or FCFS with no closing
 * time), so the load is never shown as late for that stop.
 */
export function stopDeadline(s: StopTiming): Date | null {
  const d = (v: Date | string | null | undefined) => (v == null ? null : typeof v === "string" ? new Date(v) : v);
  return s.fcfs ? d(s.windowEndAt) : d(s.appointmentAt);
}

/** An FCFS window must end after it opens, on the same or the next day (a typo guard). */
export function fcfsWindowProblem(s: StopTiming): string | null {
  if (!s.fcfs || s.windowEndAt == null) return null;
  const open = s.appointmentAt == null ? null : new Date(s.appointmentAt).getTime();
  const close = new Date(s.windowEndAt).getTime();
  if (open == null) return "Enter when the place opens, or leave both times empty";
  if (close <= open) return "The closing time must be after the opening time";
  if (close - open > 48 * 3_600_000) return "The open hours can be at most 2 days";
  return null;
}

/** A team load has two equal drivers; both phones are the load's drivers. */
export function loadDriverPhones(l: { driverPhone: string | null; coDriverPhone?: string | null }): string[] {
  return [l.driverPhone, l.coDriverPhone ?? null].filter((p): p is string => !!p);
}
export const isLoadDriverPhone = (l: { driverPhone: string | null; coDriverPhone?: string | null }, phone: string | null | undefined) => !!phone && loadDriverPhones(l).includes(phone);

/**
 * What can still be changed on a finished load (delivered, cancelled, declined): its details and
 * paperwork. Stops, times, the driver and the truck are the record of what happened and stay locked.
 */
export const ENDED_LOAD_EDITABLE = ["reference", "customerName", "carrierName", "pickupNumber", "deliveryNumber", "notes"] as const;
export type EndedLoadField = (typeof ENDED_LOAD_EDITABLE)[number];

/** The fields of a patch that a finished load refuses (empty = the patch is allowed). */
export function endedLoadLockedFields(patch: Record<string, unknown>): string[] {
  const ok = new Set<string>([...ENDED_LOAD_EDITABLE, "version"]);
  return Object.keys(patch).filter((k) => patch[k] !== undefined && !ok.has(k));
}

/** Only finished loads can be archived (an active load belongs on the list). */
export const canArchiveLoad = (l: { status: LoadStatus }) => isLoadEnded(l.status);

/**
 * A load can be deleted for good only if it never started: nobody accepted it and no position
 * was recorded. A load that ran is part of the company's history (and of the plan's count), so
 * it is archived instead.
 */
export function canDeleteLoad(l: { status: LoadStatus; acceptedAt: Date | string | null; hasPosition: boolean }): boolean {
  if (l.acceptedAt || l.hasPosition) return false;
  return l.status === "invited" || l.status === "cancelled" || l.status === "declined";
}

/**
 * Stages a dispatcher can set by hand when the tracker or phone missed a stop (the driver accepted
 * after loading, the phone was off at the dock): heading to pickup, at pickup, in transit, at delivery.
 * Ending the load (delivered, cancelled) has its own actions.
 */
export const LOAD_MANUAL_STAGES = ["tracking", "at_pickup", "in_transit", "at_delivery"] as const;
export type LoadManualStage = (typeof LOAD_MANUAL_STAGES)[number];
export const LOAD_MANUAL_STAGE_LABEL: Record<LoadManualStage, string> = { tracking: "Heading to pickup", at_pickup: "At pickup", in_transit: "In transit", at_delivery: "At delivery" };

/** The stages offered for a load now: none once it ended or while the driver has not accepted; never the one it is in. */
export function manualStagesFor(status: LoadStatus): LoadManualStage[] {
  if (!isLoadTracking(status)) return [];
  return LOAD_MANUAL_STAGES.filter((s) => s !== status);
}

/**
 * The stage menu behind a load's status pill on a list (website and owner app): every stage in
 * trip order with the load's own stage marked, so the menu reads as a checklist. Empty when the
 * stage can't be set by hand (ended, or the driver has not accepted): the pill stays a plain pill.
 */
export function manualStageChoices(status: LoadStatus): { stage: LoadManualStage; label: string; current: boolean }[] {
  if (!isLoadTracking(status)) return [];
  return LOAD_MANUAL_STAGES.map((stage) => ({ stage, label: LOAD_MANUAL_STAGE_LABEL[stage], current: stage === status }));
}

/**
 * The status, route position and timeline events of a stage set by hand. `index` is the stop the
 * load is heading to or standing at (0 = first pickup, stopCount - 1 = final delivery). With extra
 * stops, "in transit" keeps the stop already reached and only leaves the first pickup behind.
 * Positions that arrive later carry on from here (advanceRoute). Null when the change is not allowed.
 */
export function manualStage(status: LoadStatus, index: number, stopCount: number, target: LoadManualStage): { status: LoadManualStage; index: number; events: LoadEventType[] } | null {
  if (!isLoadTracking(status) || status === target || stopCount < 2) return null;
  const last = stopCount - 1;
  switch (target) {
    case "tracking":
      return { status: target, index: 0, events: [] };
    case "at_pickup":
      return { status: target, index: 0, events: ["arrived_pickup"] };
    case "in_transit": {
      const next = Math.min(last, Math.max(index, 1));
      return { status: target, index: next, events: index === 0 ? ["departed_pickup"] : [] };
    }
    case "at_delivery":
      return { status: target, index: last, events: ["arrived_delivery"] };
  }
}
