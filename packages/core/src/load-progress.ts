/**
 * How far along a load is, for the progress bar on load and driver cards (web and app):
 * distance done and left, the percentage, where each stop sits on the bar and which stop is next.
 * "Stop 2 of 4 · 228 of 541 km done". Pure: inputs in, numbers out; distances in metres,
 * shown in the company's units by `progressLine`.
 *
 * Same rules as the web's loads progress (load-popups.tsx `progress`):
 * - multi-stop: total = the legs added up; left = from the next stop to delivery + the estimate's
 *   distance to that next stop;
 * - pickup → delivery: road distance when known (else straight line × ROAD_FACTOR); left comes
 *   from the estimate to delivery, else from the last position once the load is under way.
 */
import { haversineMeters } from "./geo.js";
import { ROAD_FACTOR, loadDistance, type LoadStatus, type StopKind } from "./loads.js";
import { units, type UnitSystem } from "./units.js";

interface Point {
  latitude: number;
  longitude: number;
}

export interface LoadProgressInput {
  status: LoadStatus;
  pickup: Point;
  delivery: Point;
  intermediateStops?: readonly (Point & { kind: StopKind })[] | null;
  /** The stop the load is heading to or at (0 = pickup). Older servers leave it out. */
  stopIndex?: number | null;
  routeDistanceM?: number | null;
  /** Pickup → delivery as the server worked it out (multi-stop: the legs added up). */
  distance?: { meters: number; estimated?: boolean } | null;
  eta?: { target: "pickup" | "delivery"; distanceM: number } | null;
  lastPosition?: Point | null;
}

export interface ProgressStop {
  kind: StopKind;
  /** Where the stop sits on the bar, 0–100. */
  pct: number;
  /** Already reached and left behind. */
  done: boolean;
  /** The stop the load is heading to or at now. */
  current: boolean;
}

export interface LoadProgress {
  totalM: number;
  doneM: number;
  leftM: number;
  /** 0–100, where the truck marker sits. */
  pct: number;
  /** True when the total is a road distance (not a straight-line estimate). */
  road: boolean;
  stops: ProgressStop[];
  /** 1-based number of the stop the load is heading to or at. */
  stopNumber: number;
  stopCount: number;
}

const ENDED: readonly LoadStatus[] = ["delivered", "cancelled", "declined"];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The stop the load is heading to or at, when the server did not send it (two-stop loads). */
function currentIndex(load: LoadProgressInput, count: number): number {
  if (load.status === "delivered") return count - 1;
  if (typeof load.stopIndex === "number" && Number.isFinite(load.stopIndex)) return clamp(Math.trunc(load.stopIndex), 0, count - 1);
  return load.status === "in_transit" || load.status === "at_delivery" ? count - 1 : 0;
}

export function loadProgress(load: LoadProgressInput): LoadProgress {
  const middle = load.intermediateStops ?? [];
  const points: (Point & { kind: StopKind })[] = [{ ...load.pickup, kind: "pickup" }, ...middle, { ...load.delivery, kind: "delivery" }];
  const count = points.length;
  const index = currentIndex(load, count);
  const delivered = load.status === "delivered";

  let totalM: number;
  let leftM: number;
  let pct: number;
  let road: boolean;
  let stopPcts: number[];

  if (middle.length) {
    const legs = points.slice(1).map((p, i) => loadDistance(null, points[i]!, p).meters);
    const legSum = legs.reduce((a, b) => a + b, 0);
    totalM = load.distance?.meters && load.distance.meters > 0 ? load.distance.meters : legSum;
    const scale = legSum > 0 ? totalM / legSum : 0;
    let run = 0;
    stopPcts = [0, ...legs.map((m) => ((run += m) * 100) / (legSum || 1))];
    const rest = index === count - 1 ? 0 : legs.slice(index).reduce((a, b) => a + b, 0) * scale;
    leftM = delivered ? 0 : Math.min(totalM, rest + (load.eta?.distanceM ?? 0));
    const doneM = totalM - leftM;
    pct = totalM ? (100 * doneM) / totalM : 0;
    road = !!load.distance && load.distance.meters > 0 && !load.distance.estimated;
  } else {
    const straight = haversineMeters([load.pickup.longitude, load.pickup.latitude], [load.delivery.longitude, load.delivery.latitude]);
    totalM = load.routeDistanceM && load.routeDistanceM > 0 ? load.routeDistanceM : straight * ROAD_FACTOR;
    const ratio = straight > 0 ? totalM / straight : 1;
    const toDelivery = load.eta?.target === "delivery";
    const pos = load.lastPosition;
    const fromPos = !toDelivery && pos && (load.status === "in_transit" || load.status === "at_delivery") ? haversineMeters([pos.longitude, pos.latitude], [load.delivery.longitude, load.delivery.latitude]) * ratio : null;
    leftM = delivered ? 0 : toDelivery ? Math.min(totalM, (load.eta!.distanceM / ROAD_FACTOR) * ratio) : fromPos !== null ? Math.min(totalM, fromPos) : totalM;
    const doneM = Math.max(0, totalM - leftM);
    // A sliver once under way, so the marker leaves the pickup dot.
    pct = totalM > 0 ? clamp((doneM / totalM) * 100, toDelivery || fromPos !== null ? 3 : 0, 100) : 0;
    if (delivered) pct = 100;
    road = !!(load.routeDistanceM && load.routeDistanceM > 0);
    stopPcts = [0, 100];
  }

  pct = clamp(Number.isFinite(pct) ? pct : 0, 0, 100);
  const doneM = Math.max(0, totalM - leftM);
  const stops = points.map((p, i) => ({
    kind: p.kind,
    pct: clamp(stopPcts[i] ?? 0, 0, 100),
    done: delivered || i < index,
    current: !delivered && !ENDED.includes(load.status) && i === index
  }));
  return { totalM, doneM, leftM, pct, road, stops, stopNumber: index + 1, stopCount: count };
}

export interface LoadRouteInput {
  status: LoadStatus | string;
  pickup: Point;
  delivery: Point;
  intermediateStops?: readonly Point[] | null;
  /** The stop the load is heading to or at (0 = first pickup). */
  stopIndex?: number | null;
  /** Where the truck or phone is now, when known. */
  position?: Point | null;
}

export interface LoadRouteLines {
  /** Stops already left behind, then the position: the part driven. Null before the first pickup or with no position. */
  driven: [number, number][] | null;
  /** From the position through every stop not reached yet, in route order. Empty once the load has ended. */
  togo: [number, number][];
}

/**
 * The straight lines a map draws for a load, as [lon, lat] points (the website's loads map and the
 * app's load map): solid where it has driven, dashed for what is left.
 * - Heading to the first pickup: position → pickup → every extra stop → delivery (never straight
 *   to the delivery, skipping the pickup).
 * - Later: the stops left behind → position, then position → the stops still to reach, in order.
 * - No position yet: the whole planned route, pickup to delivery.
 */
export function loadRouteLines(load: LoadRouteInput): LoadRouteLines {
  const ll = (p: Point): [number, number] => [p.longitude, p.latitude];
  const points = [load.pickup, ...(load.intermediateStops ?? []), load.delivery].map(ll);
  if (ENDED.includes(load.status as LoadStatus)) return { driven: null, togo: [] };
  const pos = load.position && Number.isFinite(load.position.latitude) && Number.isFinite(load.position.longitude) ? ll(load.position) : null;
  if (!pos) return { driven: null, togo: points };
  const beforePickup = load.status === "invited" || load.status === "tracking";
  const pastPickup = load.status === "in_transit" || load.status === "at_delivery";
  const sent = typeof load.stopIndex === "number" && Number.isFinite(load.stopIndex) ? Math.trunc(load.stopIndex) : null;
  // The stop it is heading to or at. A load past its pickup is never drawn back to it, whatever index was sent.
  const index = beforePickup ? 0 : clamp(sent ?? (pastPickup ? points.length - 1 : 0), pastPickup ? 1 : 0, points.length - 1);
  return { driven: index > 0 ? [...points.slice(0, index), pos] : null, togo: [pos, ...points.slice(index)] };
}

/** Whole units with a thousands comma: "541 km", "1,204 mi". */
export function wholeDistance(meters: number, system: UnitSystem): string {
  const u = units(system);
  return `${Math.round(u.dist(Math.max(0, meters) / 1000)).toLocaleString("en-US")} ${u.distance}`;
}

/**
 * The line under the bar: "Stop 2 of 4 · 228 of 541 km done". Two-stop loads leave out the stop
 * part; delivered loads say "4 stops · 541 km done"; no distance yet → only the stop part (or null).
 */
export function progressLine(p: LoadProgress, system: UnitSystem, status?: LoadStatus): string | null {
  const stop = p.stopCount > 2 ? `Stop ${p.stopNumber} of ${p.stopCount}` : null;
  if (!(p.totalM > 0)) return stop;
  const total = wholeDistance(p.totalM, system);
  if (status === "delivered") return [stop ? `${p.stopCount} stops` : null, `${total} done`].filter(Boolean).join(" · ");
  const u = units(system);
  const done = Math.round(u.dist(p.doneM / 1000)).toLocaleString("en-US");
  return [stop, `${done} of ${total} done`].filter(Boolean).join(" · ");
}
