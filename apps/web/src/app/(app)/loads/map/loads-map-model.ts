/**
 * Loads map, the pure part: which loads a filter keeps, what a load card says, the lines drawn for
 * a load's route and the room left around a fitted route. No React, no map library.
 */
import { appointmentWords } from "@rio-gps/core/appointments";
import { guardedRouteLines, loadMapView, type RoutePosition } from "@rio-gps/core/load-map-view";
import { LOAD_SIGNAL_WORDS } from "@rio-gps/core/loads";
import { etaStop, stopTime } from "@rio-gps/core/stop-time";
import { loadStatusLabel, waitingForFirstLocation, type LoadLook, type LoadMotion } from "@/lib/load-meta";
import type { LoadSummaryDto } from "@/lib/loads";

export type LoadsMapFilter = "all" | "moving" | "late" | "off" | "waiting";

/** One rule for the list, the dots and the selected route: does this load pass the chosen tile? */
export function matchesFilter(r: { motion: LoadMotion; look: LoadLook }, f: LoadsMapFilter): boolean {
  return f === "all" || (f === "moving" ? r.motion === "moving" : r.look === f);
}

/** The selected load stays selected only while the filter and search still show it. */
export function keepSelection(selected: string | null, shownIds: readonly string[]): string | null {
  return selected && shownIds.includes(selected) ? selected : null;
}

const hm = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);

export interface LoadCardText {
  /** Short status for the pill beside the load number: "Late", "In transit", "Not started". */
  pill: string;
  /** The late or missed line, shown full width in red: "Missed Fri, Dec 4 · 9:30 PM PST appt · 11 d 4 h ago". */
  lateNote: string | null;
  /** The next time that matters: "ETA Today · 4:10 PM EST", "Pickup …", "Appt …". */
  when: string | null;
}

type CardLoad = Pick<LoadSummaryDto, "status" | "startsLater" | "stale" | "sharingStopped" | "lastPosition" | "eta" | "appointment" | "pickup" | "delivery" | "intermediateStops">;

export function loadCardText(l: CardLoad, look: LoadLook, o: { format?: "12h" | "24h"; now?: number } = {}): LoadCardText {
  const late = look === "late";
  const pill = late ? "Late" : look === "waiting" ? (l.startsLater ? "Starts later" : waitingForFirstLocation(l) ? LOAD_SIGNAL_WORDS.first_location : "Not started") : loadStatusLabel(l);
  const lateNote = !late ? null : l.appointment?.state === "missed" ? (appointmentWords(l, l.appointment, { format: o.format, now: o.now }) ?? "Late") : l.eta?.lateByMinutes ? `Late by ${hm(l.eta.lateByMinutes)}` : null;
  const when = l.eta
    ? `ETA ${stopTime(etaStop(l), l.eta.at, o.format, true)}`
    : (look === "waiting" || l.status === "invited" || l.status === "at_pickup") && l.pickup.appointmentAt
      ? `Pickup ${stopTime(l.pickup, l.pickup.appointmentAt, o.format, true)}`
      : l.delivery.appointmentAt
        ? `Appt ${stopTime(l.delivery, l.delivery.appointmentAt, o.format, true)}`
        : null;
  return { pill, lateNote, when };
}

type RouteLoad = Pick<LoadSummaryDto, "status" | "stopIndex" | "pickup" | "delivery" | "intermediateStops" | "lastPosition">;

export interface LoadRouteDrawing {
  /** Line features with `part`: "driven" (solid) or "togo" (dashed), plus the given properties. */
  features: GeoJSON.Feature[];
  /** The points to fit the view to: stops and the position when it is on the trip. */
  fit: [number, number][];
  /** Null with no position; `onRoute: false` when the last location is far from this trip. */
  position: RoutePosition | null;
}

/**
 * A load's route as map lines (core guardedRouteLines): solid where driven, dashed still to go. The
 * real trail replaces the straight "driven" line when we have it. A position far from the trip
 * draws no line to it and is left out of the fit.
 */
export function loadRouteDrawing(l: RouteLoad, o: { trail?: readonly (readonly number[])[] | null; properties?: Record<string, unknown> } = {}): LoadRouteDrawing {
  const props = o.properties ?? {};
  const lines = guardedRouteLines({ status: l.status, stopIndex: l.stopIndex, pickup: l.pickup, delivery: l.delivery, intermediateStops: l.intermediateStops, position: l.lastPosition });
  const view = loadMapView({ stops: [l.pickup, ...l.intermediateStops, l.delivery], position: l.lastPosition, trail: o.trail });
  const driven = view.trail.length ? view.trail : lines.driven;
  const features: GeoJSON.Feature[] = [];
  if (driven.length) features.push({ type: "Feature", properties: { ...props, part: "driven" }, geometry: { type: "MultiLineString", coordinates: driven } });
  if (lines.togo.length) features.push({ type: "Feature", properties: { ...props, part: "togo" }, geometry: { type: "MultiLineString", coordinates: lines.togo } });
  return { features, fit: view.fit, position: view.position };
}

export interface FitPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Room around a fitted route so it never hides under what floats over the map: the buttons (top),
 * the selected load's card (right, desktop), the legend (bottom-left, desktop) or the bottom sheet
 * (phones). Shrinks on a small map so there is always space left to draw in.
 */
export function routeFitPadding(o: { width: number; height: number; phone: boolean; cardOpen: boolean; legendOpen: boolean; sheetHeight?: number }): FitPadding {
  const base = 70;
  const pad: FitPadding = o.phone
    ? { top: base, right: 40, left: 40, bottom: (o.sheetHeight ?? 170) + 20 }
    : { top: base + 10, right: o.cardOpen ? 330 + 36 : base, left: base, bottom: o.legendOpen ? base + 40 : base };
  // Always leave at least 160 px each way to draw in.
  const fitAxis = (a: number, b: number, size: number): [number, number] => {
    const over = a + b - Math.max(0, size - 160);
    if (over <= 0) return [a, b];
    const k = Math.max(0, (a + b - over) / (a + b));
    return [Math.floor(a * k), Math.floor(b * k)];
  };
  [pad.left, pad.right] = fitAxis(pad.left, pad.right, o.width);
  [pad.top, pad.bottom] = fitAxis(pad.top, pad.bottom, o.height);
  return pad;
}
