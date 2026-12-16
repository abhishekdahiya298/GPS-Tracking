/**
 * What each chip means, as plain data: its tone (colour pair) and its icon. The chips in
 * chips.tsx read this, so one meaning has one colour and one icon on every screen — the same
 * icon the website uses (lucide), matched here to the app's icon sets (canvas MD "Chips" legend).
 *
 * Pure: no React Native, so it is unit-tested (chipMeaning.test.ts).
 */
import type { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import type { FleetState } from "../fleet/model";
import { appointmentStatus, isAppointmentLate, type AppointmentLoad } from "@rio-gps/core/appointments";
import { loadLook, type LoadStatus } from "@rio-gps/core/loads";

/** Colour pairs for status pills and status filter chips. Text on its tint is at least 4.5:1. */
export type ChipTone = "good" | "brand" | "warn" | "bad" | "neutral" | "quiet" | "idle" | "power" | "parked";

export const TONES: Record<ChipTone, { color: string; soft: string }> = {
  /** Driving, To pickup, In transit, Delivered, a valid document. */
  good: { color: "#0f5c2c", soft: "#d3eedc" },
  /** At pickup, At delivery, Next stop. */
  brand: { color: "#133a8f", soft: "#c9d8f6" },
  /** Waiting for app, Signed out, Waiting for driver, due soon. */
  warn: { color: "#8f3d06", soft: "#fde4c0" },
  /** Stopped, Location off, Late, Needs a driver, expired or missing. */
  bad: { color: "#9c1818", soft: "#f9d6d6" },
  /** No signal. */
  neutral: { color: "#414b59", soft: "#c6cdd8" },
  /** Starts later, Cancelled. */
  quiet: { color: "#3f4b5e", soft: "#f3f4f6" },
  /** Vehicle only: Idling, Power cut, Parked (unhooked). */
  idle: { color: "#8f3d06", soft: "#fbcd9b" },
  power: { color: "#8a5a00", soft: "#f6dfa6" },
  parked: { color: "#5a1fc0", soft: "#d0bbf9" }
};

/**
 * The light wash behind a whole status row or card (U1) and its border, light mode. In dark mode
 * the card keeps the normal dark surface and only its border and left edge carry the status.
 * Body text, muted text and every status text colour read on each wash at 4.5:1 (tested).
 */
export const WASHES: Record<"good" | "brand" | "warn" | "bad" | "neutral", { bg: string; border: string }> = {
  good: { bg: "#e9f7ee", border: "#b4e0c2" },
  brand: { bg: "#eaf1ff", border: "#bcd0fb" },
  warn: { bg: "#fff3e6", border: "#fbcd9b" },
  bad: { bg: "#fdeeee", border: "#f4bcbc" },
  neutral: { bg: "#f1f3f7", border: "#c6cdd8" }
};

export type ChipIcon =
  | { set: "ion"; name: keyof typeof Ionicons.glyphMap }
  | { set: "mci"; name: keyof typeof MaterialCommunityIcons.glyphMap };

const ion = (name: keyof typeof Ionicons.glyphMap): ChipIcon => ({ set: "ion", name });
const mci = (name: keyof typeof MaterialCommunityIcons.glyphMap): ChipIcon => ({ set: "mci", name });

/** Every meaning a chip can carry. `icon: null` = an 8 px dot (the legend gives no icon). */
export const MEANINGS = {
  // Vehicles
  all: { tone: "quiet", icon: ion("layers-outline") },
  moving: { tone: "good", icon: ion("navigate-outline") },
  driving: { tone: "good", icon: ion("navigate-outline") },
  in_transit: { tone: "good", icon: ion("navigate-outline") },
  idling: { tone: "idle", icon: ion("timer-outline") },
  stopped: { tone: "bad", icon: ion("stop-circle-outline") },
  power_cut: { tone: "power", icon: ion("flash-off-outline") },
  parked: { tone: "parked", icon: mci("alpha-p-circle-outline") },
  no_signal: { tone: "neutral", icon: mci("wifi-off") },
  no_data: { tone: "neutral", icon: mci("wifi-off") },
  phone: { tone: "quiet", icon: ion("phone-portrait-outline") },
  tracker: { tone: "quiet", icon: mci("chip") },
  no_device: { tone: "quiet", icon: mci("power-plug-off-outline") },
  vehicle: { tone: "quiet", icon: mci("truck-outline") },
  trailer: { tone: "quiet", icon: mci("truck-trailer") },
  asset: { tone: "quiet", icon: ion("cube-outline") },
  // Drivers
  location_off: { tone: "bad", icon: mci("map-marker-off-outline") },
  waiting: { tone: "warn", icon: ion("hourglass-outline") },
  signed_out: { tone: "warn", icon: null },
  licence_due: { tone: "warn", icon: ion("id-card-outline") },
  licence: { tone: "good", icon: ion("id-card-outline") },
  licence_expired: { tone: "bad", icon: ion("id-card-outline") },
  no_load: { tone: "warn", icon: mci("package-variant") },
  sees_you: { tone: "quiet", icon: ion("eye-outline") },
  drivers: { tone: "quiet", icon: ion("people-outline") },
  // Loads
  open: { tone: "brand", icon: mci("package-variant-closed") },
  to_pickup: { tone: "good", icon: mci("record-circle-outline") },
  at_pickup: { tone: "brand", icon: mci("package-variant") },
  at_delivery: { tone: "brand", icon: mci("package-variant") },
  next_stop: { tone: "brand", icon: null },
  needs_driver: { tone: "bad", icon: mci("account-remove-outline") },
  starts_later: { tone: "quiet", icon: mci("calendar-clock-outline") },
  late: { tone: "bad", icon: ion("alarm-outline") },
  on_time: { tone: "good", icon: ion("checkmark") },
  delivered: { tone: "good", icon: mci("package-variant-closed-check") },
  done: { tone: "good", icon: mci("package-variant-closed-check") },
  cancelled: { tone: "quiet", icon: ion("close-circle-outline") },
  declined: { tone: "bad", icon: mci("account-remove-outline") },
  paperwork_missing: { tone: "bad", icon: mci("file-alert-outline") },
  distance: { tone: "quiet", icon: mci("map-marker-path") },
  pickup_number: { tone: "quiet", icon: mci("pound") },
  extra_stops: { tone: "quiet", icon: ion("location-outline") },
  // Paperwork
  docs: { tone: "quiet", icon: ion("document-text-outline") },
  in_packet: { tone: "quiet", icon: ion("documents-outline") },
  valid_until: { tone: "good", icon: mci("calendar-check-outline") },
  expires_soon: { tone: "warn", icon: mci("calendar-clock-outline") },
  expired: { tone: "bad", icon: mci("calendar-remove-outline") },
  received: { tone: "good", icon: ion("checkmark") },
  fuel_receipt: { tone: "quiet", icon: mci("gas-station-outline") },
  scan: { tone: "warn", icon: mci("line-scan") },
  // Alerts
  unread: { tone: "brand", icon: mci("bell-ring-outline") },
  // Actions on list cards (24 px icons in a 44 tap area)
  call: { tone: "brand", icon: ion("call-outline") },
  locate: { tone: "brand", icon: ion("locate-outline") }
} as const satisfies Record<string, { tone: ChipTone; icon: ChipIcon | null }>;

export type Meaning = keyof typeof MEANINGS;

export const meaningOf = (m: Meaning): { tone: ChipTone; icon: ChipIcon | null } => MEANINGS[m];

/** The status pill meaning of a live vehicle state (M8 Vehicles, map, vehicle card). */
export function vehicleMeaning(state: FleetState): Meaning {
  switch (state) {
    case "moving":
      return "moving";
    case "idle":
      return "idling";
    case "stopped":
      return "stopped";
    case "power_cut":
      return "power_cut";
    case "parked":
      return "parked";
    case "never_seen":
      return "no_data";
    default:
      return "no_signal";
  }
}

/** The meaning of a driver's status key (core driverStatus keys, plus "pending" for an invite). */
export function driverMeaning(key: string): Meaning {
  switch (key) {
    case "driving":
      return "driving";
    case "stopped":
      return "stopped";
    case "location_off":
      return "location_off";
    case "no_signal":
      return "no_signal";
    case "signed_out":
      return "signed_out";
    default:
      return "waiting";
  }
}

/**
 * The meaning of a load's status pill, the same order of checks as loadState: ended first,
 * then anything that needs someone (sharing stopped, no position, late), then where it is.
 */
export function loadMeaning(l: { status: string; startsLater?: boolean; stale: boolean; sharingStopped: boolean; trackingMode: "phone" | "vehicle"; eta: { late: boolean; at?: string } | null; driverName?: string | null; vehicle?: unknown; lastPosition?: unknown } & Partial<Pick<AppointmentLoad, "pickup" | "delivery" | "intermediateStops" | "stopIndex">>, now = Date.now()): Meaning {
  if (l.status === "delivered") return "delivered";
  if (l.status === "cancelled") return "cancelled";
  if (l.status === "declined") return "declined";
  // One rule with the website and the owner app (core loadLook, 2026-12-11): late, also a missed
  // appointment, wins over location off / no signal / paused; those are said on a second line.
  const appt = l.pickup && l.delivery ? appointmentStatus({ status: l.status as LoadStatus, stopIndex: l.stopIndex, pickup: l.pickup, delivery: l.delivery, intermediateStops: l.intermediateStops, eta: l.eta?.at ? { at: l.eta.at } : null }, now) : null;
  const look = loadLook({ status: l.status, startsLater: l.startsLater, stale: l.stale, sharingStopped: l.sharingStopped, hasPosition: l.lastPosition !== null, late: Boolean(l.eta?.late) || isAppointmentLate(appt), missed: appt?.state === "missed" });
  if (look === "late") return "late";
  if (l.sharingStopped) return "location_off";
  if (l.stale) return l.trackingMode === "vehicle" ? "no_signal" : "location_off";
  // A phone load waiting its turn (the driver is on another load; server phoneLoadTurn): like the driver app.
  if (l.startsLater) return "starts_later";
  if (l.status === "invited") return l.trackingMode === "phone" ? "waiting" : "starts_later";
  // Tracking with no position yet (not stale): waiting for the first location.
  if (look === "waiting") return "waiting";
  if (l.status === "at_pickup") return "at_pickup";
  if (l.status === "at_delivery") return "at_delivery";
  if (l.status === "tracking") return "to_pickup";
  return "in_transit";
}

/** Old five-tone names (loads/model Tone) as chip tones. "neutral" there is the quiet grey. */
export function toneOf(tone: "good" | "brand" | "warn" | "bad" | "neutral", label?: string): ChipTone {
  if (tone === "neutral") return label && /no signal/i.test(label) ? "neutral" : "quiet";
  return tone;
}

/** Filter chips: a chip with a count of 0 is hidden, except the first one (All) and the chosen one. */
export function visibleChips<T extends { key: string; count?: number }>(chips: readonly T[], selected?: string): T[] {
  return chips.filter((c, i) => i === 0 || c.key === selected || c.count === undefined || c.count > 0);
}

/**
 * A chip whose loads are only read once it is opened (Archived): until then its number is not
 * known, so it shows with no number instead of counting 0 and dropping out of the row
 * (visibleChips hides a 0). Opened, it shows its real count.
 */
export function lazyChip<T extends { key: string; count?: number }>(chips: readonly T[], key: string, selected: string): T[] {
  return chips.map((c) => (c.key === key && selected !== key ? { ...c, count: undefined } : c));
}

/** WCAG contrast ratio of two #rrggbb colours (tests prove every tone reads at 4.5:1). */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}
