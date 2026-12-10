/**
 * The stops of a load form (F5 / B4 new load, U8 edit load), as pure data so new and edit agree
 * and the rules are unit-tested. Same rules as the web form (apps/web/.../intermediate-stops.tsx):
 * extra stops sit between the first pickup and the final delivery; on a load under way the stops
 * already reached (`reachedExtraStops` from @rio-gps/core) stay as they were, in front, and the
 * stops still ahead can be added, removed and reordered. Pickups ahead come before deliveries ahead.
 */
import { LOAD_RADIUS_DEFAULT_M, reachedExtraStops, type IntermediateStop, type StopKind } from "@rio-gps/core/loads";
import { time, type LoadEvent, type LoadStatus } from "./model";

export interface StopPlace {
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
  /** The stop's chosen time zone (kept while the place is unchanged). */
  timeZone?: string | null;
}

/** The first pickup or the final delivery as the form holds it. */
export interface MainStop {
  place: StopPlace | null;
  at: Date | null;
  number: string;
}

export interface StopDraft extends MainStop {
  id: number;
  kind: StopKind;
  radiusM: number;
  /** Already reached on a load under way: shown, not editable. */
  fixed: boolean;
  /** Route index (1 = first extra stop) of a reached stop, to find its arrival in the timeline. */
  routeIndex?: number;
}

export const MAX_EXTRA_STOPS = 48;

/** Under way: the load has reached its first pickup, so the pickup stays as it happened. */
export const isUnderWay = (status: LoadStatus | undefined): boolean => !!status && status !== "invited" && status !== "tracking";

/** Drafts for a load's stored extra stops; the reached prefix is marked fixed. */
export function draftsFrom(stops: readonly IntermediateStop[], status?: LoadStatus, stopIndex?: number, firstId = 0): StopDraft[] {
  const reached = status ? reachedExtraStops(status, stopIndex, stops.length) : 0;
  return stops.map((s, i) => ({
    id: firstId + i,
    kind: s.kind,
    place: { name: s.name ?? null, address: s.address, latitude: s.latitude, longitude: s.longitude, timeZone: s.timeZone ?? null },
    at: s.appointmentAt ? new Date(s.appointmentAt) : null,
    number: s.number ?? "",
    radiusM: s.radiusM,
    fixed: i < reached,
    ...(i < reached ? { routeIndex: i + 1 } : {})
  }));
}

/** Route order: reached stops as they happened, then pickups ahead, then deliveries ahead. */
export function routeOrder(rows: readonly StopDraft[]): StopDraft[] {
  const open = rows.filter((r) => !r.fixed);
  return [...rows.filter((r) => r.fixed), ...open.filter((r) => r.kind === "pickup"), ...open.filter((r) => r.kind === "delivery")];
}

/** The stops ahead of one kind, in route order. */
export const openOf = (rows: readonly StopDraft[], kind: StopKind): StopDraft[] => routeOrder(rows).filter((r) => !r.fixed && r.kind === kind);

/** Swap a stop ahead with the previous / next stop ahead of the same kind. Reached stops never move. */
export function moveStop(rows: readonly StopDraft[], id: number, by: -1 | 1): StopDraft[] {
  const r = rows.find((x) => x.id === id);
  if (!r || r.fixed) return [...rows];
  const group = openOf(rows, r.kind);
  const other = group[group.indexOf(r) + by];
  if (!other) return [...rows];
  return rows.map((x) => (x.id === r.id ? other : x.id === other.id ? r : x));
}

/** Remove a stop ahead (a reached stop can't be removed). */
export const removeStop = (rows: readonly StopDraft[], id: number): StopDraft[] => rows.filter((r) => r.id !== id || r.fixed);

/** A new stop ahead, blank or (for "Add delivery") carrying the current final delivery. */
export const newStop = (id: number, kind: StopKind, from?: MainStop): StopDraft => ({
  id,
  kind,
  place: from?.place ?? null,
  at: from?.at ?? null,
  number: from?.number ?? "",
  radiusM: LOAD_RADIUS_DEFAULT_M,
  fixed: false
});

/**
 * Removing the final delivery: the last delivery still ahead becomes the final one.
 * Returns the rows without it and the stop to show as final, or null when there is none ahead.
 */
export function popDelivery(rows: readonly StopDraft[]): { rows: StopDraft[]; final: MainStop } | null {
  const last = openOf(rows, "delivery").at(-1);
  if (!last) return null;
  return { rows: rows.filter((r) => r.id !== last.id), final: { place: last.place, at: last.at, number: last.number } };
}

/** "Pickup 2", "Delivery 1"… for each extra stop, numbered in route order (the first pickup is Pickup 1). */
export function stopTitles(rows: readonly StopDraft[]): Map<number, string> {
  const out = new Map<number, string>();
  let p = 1;
  let d = 0;
  for (const r of routeOrder(rows)) out.set(r.id, r.kind === "pickup" ? `Pickup ${++p}` : `Delivery ${++d}`);
  return out;
}

export const pickupCount = (rows: readonly StopDraft[]): number => 1 + rows.filter((r) => r.kind === "pickup").length;
export const deliveryCount = (rows: readonly StopDraft[]): number => 1 + rows.filter((r) => r.kind === "delivery").length;
/** "Pickup", or "Pickup 1" once there are more. */
export const firstPickupTitle = (rows: readonly StopDraft[]): string => (pickupCount(rows) > 1 ? "Pickup 1" : "Pickup");
/** "Final delivery", or "Delivery 3 · final" once there are more. */
export const finalTitle = (rows: readonly StopDraft[]): string => (deliveryCount(rows) > 1 ? `Delivery ${deliveryCount(rows)} · final` : "Final delivery");

/** The extra stops for the API, in route order (the reached prefix unchanged, as the server requires). */
export function stopsPayload(rows: readonly StopDraft[]): (IntermediateStop & { timeZone: string | null })[] {
  return routeOrder(rows).map((r) => ({
    name: r.place?.name || null,
    address: r.place!.address,
    latitude: r.place!.latitude,
    longitude: r.place!.longitude,
    timeZone: r.place?.timeZone ?? null,
    kind: r.kind,
    radiusM: r.radiusM,
    appointmentAt: r.at?.toISOString() ?? null,
    number: r.number.trim() || null
  }));
}

/** Every stop has an address. */
export const stopsComplete = (rows: readonly StopDraft[]): boolean => rows.every((r) => !!r.place);

/**
 * When a reached stop happened, from the timeline: "Picked up 9:42 AM", "Delivered 2:10 PM",
 * "Arrived 9:02 AM" while the driver is still there, or just "Picked up" / "Delivered".
 * `routeIndex` is the stop's place in the route (0 = first pickup).
 */
export function reachedText(kind: StopKind, routeIndex: number, events: readonly LoadEvent[] | undefined, tz: string, now = new Date()): string {
  const at = (type: string) => (events ?? []).find((e) => e.type === `${type}_${kind}` && (e.stopIndex ?? (kind === "pickup" ? 0 : routeIndex)) === routeIndex);
  const left = at("departed");
  const arrived = at("arrived");
  const done = kind === "pickup" ? "Picked up" : "Delivered";
  if (left) return `${done} ${time(left.at, tz, now)}`;
  if (arrived) return `Arrived ${time(arrived.at, tz, now)}`;
  return done;
}

/**
 * The PATCH body for the first pickup or the final delivery when it changed, else null. An unchanged
 * place keeps its arrival radius (set on the website), so changing only the time from the phone never
 * resets the geofence to the default.
 */
export function mainStopPatch(
  m: MainStop,
  orig: { latitude: number; longitude: number; address: string; appointmentAt: string | null; radiusM?: number }
): (StopPlace & { timeZone: string | null; appointmentAt: string | null; radiusM?: number }) | null {
  if (!m.place) return null;
  const samePlace = m.place.latitude === orig.latitude && m.place.longitude === orig.longitude && m.place.address === orig.address;
  const at = m.at?.toISOString() ?? null;
  if (samePlace && at === orig.appointmentAt) return null;
  return { ...m.place, timeZone: m.place.timeZone ?? null, appointmentAt: at, ...(samePlace && orig.radiusM ? { radiusM: orig.radiusM } : {}) };
}
