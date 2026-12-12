/**
 * The selected-vehicle card on the live map (M5): one card for the chosen vehicle only. Switching
 * vehicles is done from the vehicle rail or the map, so the card has no previous/next pager.
 * Pure helpers, unit-tested in cardModel.test.ts.
 */
import type { FleetState } from "@/fleet/model";
import type { SheetSnap } from "./MapSheet";

/** What follows the status in the card's pill (MD01 status pill): the speed while moving ("Moving · 74 km/h"). */
export function pillDetail(state: FleetState, speedText: string | null): string | undefined {
  return state === "moving" && speedText ? speedText : undefined;
}

/**
 * The words after the address: when the position was last updated.
 * "Updated just now" while it reports, "Here since 7:42 AM" when it has stood still, "Seen 6 h ago" when silent.
 */
export function updatedLine(state: FleetState, ago: string, since: string | null): string {
  if (state === "offline" || state === "parked" || state === "never_seen") return ago === "never" ? "No report yet" : `Seen ${ago}`;
  if (since && state !== "moving") return `Here since ${since}`;
  return `Updated ${ago}`;
}

/** Today's distance for the card: "412 km today", or nothing while unknown (never a made-up number). */
export function todayDistanceText(distanceKm: number | null | undefined, fmtDist: (km: number) => string): string | null {
  if (distanceKm == null || !Number.isFinite(distanceKm) || distanceKm < 0) return null;
  return `${fmtDist(distanceKm)} today`;
}

/** The low card's height before its content has been measured once. */
export const CARD_PEEK_FALLBACK = 236;
/** The low card never gets smaller than this, so a half-measured layout cannot hide the actions. */
const CARD_PEEK_MIN = 160;

/**
 * Where the sheet stops. With a vehicle chosen, the low stop ("peek") is the card's measured
 * height, so the whole card (name, status, driver, address and the action row) shows and nothing
 * is clipped. The half stop is always at least as tall as the low one.
 */
export function sheetStops({ areaHeight, insetTop, selected, silent, measuredPeek, hidden }: { areaHeight: number; insetTop: number; selected: boolean; silent: boolean; measuredPeek: number | null; hidden: number }): Record<SheetSnap, number> {
  const full = Math.max(360, areaHeight - insetTop - 72);
  if (!selected) return { hidden, peek: 114, half: Math.min(full, Math.round(areaHeight * 0.5)), full };
  const peek = Math.min(full, Math.max(CARD_PEEK_MIN, Math.ceil(measuredPeek ?? CARD_PEEK_FALLBACK)));
  const half = Math.min(full, Math.max(peek, silent ? 470 : 440));
  return { hidden, peek, half, full };
}

/**
 * Where the sheet stops for the card of one vehicle or one driver (canvas N11 / N12). Low, it
 * shows the card's top and one summary line; slid up, it is exactly as tall as its rows, so the
 * map keeps every point of the screen the card does not need. There is no third, taller stop.
 */
export function panelStops({ areaHeight, insetTop, hidden, headHeight, peekLine, bodyHeight, bodyFallback }: { areaHeight: number; insetTop: number; hidden: number; /** Handle, hint and the card's top, measured. */ headHeight: number | null; peekLine: number; /** The rows and buttons, measured once slid up. */ bodyHeight: number | null; bodyFallback: number }): Record<SheetSnap, number> {
  const full = Math.max(360, areaHeight - insetTop - 72);
  const head = Math.max(96, Math.ceil(headHeight ?? 122));
  const peek = Math.min(full, head + peekLine + 6);
  const up = Math.min(full, Math.max(peek + 40, head + Math.ceil(bodyHeight ?? bodyFallback)));
  return { hidden, peek, half: up, full: up };
}

/** True when the round map buttons fit between the search box and the sheet (else they are hidden, never on top of either). */
export function buttonsFit({ areaHeight, sheetHeight, topEdge, buttons = 2, buttonSize = 44, gap = 8, margin = 12 }: { areaHeight: number; sheetHeight: number; /** Bottom of the search box. */ topEdge: number; buttons?: number; buttonSize?: number; gap?: number; margin?: number }): boolean {
  const stack = buttons * buttonSize + (buttons - 1) * gap;
  return areaHeight - sheetHeight - margin - stack >= topEdge + margin;
}
