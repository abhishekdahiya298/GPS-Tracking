import { awaitingFirstLocation, LOAD_MANUAL_STAGE_LABEL, loadLook as coreLoadLook, loadTint, type LoadLook, type LoadManualStage, type LoadStatus, type LoadTint } from "@rio-gps/core/loads";
import { isAppointmentLate, type AppointmentStatus } from "@rio-gps/core/appointments";
import type { StatusTone } from "@/components/app/status-badge";

/** Labels for a load's status (broker, driver and shipper pages). Client-safe. */
export const LOAD_STATUS_META: Record<LoadStatus, { label: string; tone: StatusTone; shipperLabel: string }> = {
  invited: { label: "Waiting for driver", tone: "neutral", shipperLabel: "Scheduled" },
  tracking: { label: "Heading to pickup", tone: "info", shipperLabel: "Heading to pickup" },
  at_pickup: { label: "At pickup", tone: "primary", shipperLabel: "Loading at pickup" },
  in_transit: { label: "In transit", tone: "success", shipperLabel: "In transit" },
  at_delivery: { label: "At delivery", tone: "primary", shipperLabel: "Arrived at delivery" },
  delivered: { label: "Delivered", tone: "success", shipperLabel: "Delivered" },
  cancelled: { label: "Cancelled", tone: "neutral", shipperLabel: "Cancelled" },
  declined: { label: "Driver declined", tone: "danger", shipperLabel: "Not available" }
};

/**
 * The colours of a load's status pill, one set for every list, card and page on the website (the
 * Loads list, the load page, the dashboards, the Drivers list and the map's driver card).
 */
export const LOAD_STATUS_PILL: Record<LoadStatus, string> = {
  invited: "bg-muted text-muted-foreground",
  tracking: "bg-info-soft text-info",
  at_pickup: "bg-warning-soft text-warning",
  in_transit: "bg-primary-soft text-primary",
  at_delivery: "bg-[#e3d6fb] text-accent-purple dark:bg-white/10 dark:text-foreground",
  delivered: "bg-success-soft text-success",
  cancelled: "bg-muted text-muted-foreground",
  declined: "bg-danger-soft text-danger"
};

/** The pill colours for a load: grey while it waits its turn ("Starts later"), else its status colours. */
export function loadStatusPillClass(l: { status: LoadStatus; startsLater?: boolean }): string {
  if (l.startsLater) return LOAD_STATUS_PILL.invited;
  return LOAD_STATUS_PILL[l.status] ?? LOAD_STATUS_PILL.invited;
}

/**
 * The status words for a load: "Starts later" for a phone load waiting its turn (the driver is on
 * another load; server core phoneLoadTurn), the same words as the driver app; else the status.
 */
export function loadStatusLabel(l: { status: LoadStatus; startsLater?: boolean }): string {
  if (l.startsLater) return "Starts later";
  return LOAD_STATUS_META[l.status]?.label ?? l.status;
}

export const LOAD_EVENT_LABEL: Record<string, string> = {
  created: "Load created",
  invite_sent: "Invite texted to driver",
  accepted: "Driver accepted and started sharing",
  declined: "Driver declined",
  sharing_stopped: "Driver paused sharing",
  sharing_resumed: "Driver resumed sharing",
  arrived_pickup: "Arrived at pickup",
  departed_pickup: "Left pickup",
  arrived_delivery: "Arrived at delivery",
  departed_delivery: "Left delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
  updated: "Load details edited",
  paperwork_added: "Paperwork added",
  paperwork_removed: "Paperwork moved to trash",
  paperwork_restored: "Paperwork restored",
  paperwork_reminder: "Driver reminded about paperwork",
  packet_sent: "Load packet emailed",
  archived: "Load archived",
  restored: "Brought back to the list"
};

/**
 * One timeline line: what happened, and who set it when it was set by hand and not from a position
 * ("Arrived at pickup" + "set by driver"; "Status set to Heading to pickup" + "set by hand").
 */
export function loadEventText(e: { type: string; setBy?: "driver" | "hand"; setStatus?: LoadManualStage }): { label: string; setBy: string | null } {
  const label = e.type === "updated" && e.setBy && e.setStatus ? `Status set to ${LOAD_MANUAL_STAGE_LABEL[e.setStatus].toLowerCase()}` : (LOAD_EVENT_LABEL[e.type] ?? e.type);
  return { label, setBy: e.setBy === "driver" ? "set by driver" : e.setBy === "hand" ? "set by hand" : null };
}

/**
 * Short place for lists and headers: the stop's name, else "City, ST" from an address like
 * "100 Front Street West, Toronto, ON M5J 1E3, Canada" (or "Montréal, QC, Canada").
 */
export function shortPlace(name: string | null, address: string): string {
  if (name) return name;
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length <= 2) return address;
  // "[street,] city, ST postcode, country": the city is third from the end.
  const city = parts[parts.length - 3]!;
  const region = parts[parts.length - 2]!.split(" ")[0]!;
  return region.length <= 3 ? `${city}, ${region}` : city;
}

export function fmtDistanceM(m: number, imperial: boolean): string {
  if (imperial) {
    const mi = m / 1609.344;
    return mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi).toLocaleString()} mi`;
  }
  const km = m / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString()} km`;
}

/** What a load is doing right now, for the loads map and its filters. */
export type LoadMotion = "moving" | "stopped" | "paused" | "no_signal" | "waiting";

/** At or above this speed (km/h) a fresh position counts as moving (about 5 mph). */
export const MOVING_KPH = 8;
/** A position older than this is not trusted to say "moving" (the truck may have stopped since). */
const MOVING_FRESH_MS = 10 * 60_000;

export const MOTION_META: Record<LoadMotion, { label: string; color: string; order: number }> = {
  moving: { label: "Moving", color: "#0f5c2c", order: 2 },
  stopped: { label: "Stopped", color: "#9c1818", order: 3 },
  paused: { label: "Driver paused", color: "#b45309", order: 1 },
  no_signal: { label: "No signal", color: "#6b7280", order: 0 },
  waiting: { label: "Waiting for driver", color: "#9ca3af", order: 4 }
};

interface MotionInput {
  status: string;
  /** Waiting its turn (the driver is on another load): reads like a load not started yet. */
  startsLater?: boolean;
  sharingStopped: boolean;
  stale: boolean;
  lastPosition: { speedKph: number | null; at: string } | null;
  eta: { late: boolean } | null;
  /** The next stop's appointment (server: core appointmentStatus); missed counts as late even with no ETA. */
  appointment?: AppointmentStatus | null;
}

/** Late: the ETA is past the next appointment, or the appointment passed and the stop isn't reached. */
export function isLoadLate(l: Pick<MotionInput, "eta" | "appointment">): boolean {
  return Boolean(l.eta?.late) || isAppointmentLate(l.appointment);
}

export function loadMotion(l: MotionInput, now = Date.now()): LoadMotion {
  if (l.status === "invited" || l.startsLater) return "waiting";
  if (l.sharingStopped) return "paused";
  if (l.stale || !l.lastPosition) return "no_signal";
  const fresh = now - Date.parse(l.lastPosition.at) <= MOVING_FRESH_MS;
  return fresh && (l.lastPosition.speedKph ?? 0) >= MOVING_KPH ? "moving" : "stopped";
}

/** Late, silent or paused: the loads a dispatcher should look at first. */
export function needsAttention(l: MotionInput): boolean {
  return isLoadLate(l) || l.stale || l.sharingStopped;
}

export type { LoadLook };

/**
 * Dashboard grouping (A45): one rule for the tiles, the ring, the map chips and the cards, and the
 * same one the apps use (core loadLook): a missed appointment or a late ETA reads Late even with the
 * location off; no position yet (not stale) is waiting for the first location, not off.
 */
export function loadLook(l: MotionInput & { status: string }): LoadLook {
  return coreLoadLook({
    status: l.status,
    startsLater: l.startsLater,
    stale: l.stale,
    sharingStopped: l.sharingStopped,
    hasPosition: Boolean(l.lastPosition),
    late: isLoadLate(l),
    missed: l.appointment?.state === "missed"
  });
}

/** No position yet, tracking and not stale: "Waiting for first location" (core awaitingFirstLocation). */
export function waitingForFirstLocation(l: Pick<MotionInput, "status" | "startsLater" | "stale" | "sharingStopped" | "lastPosition">): boolean {
  return awaitingFirstLocation({ ...l, hasPosition: Boolean(l.lastPosition) });
}

/**
 * The tint behind a load's row (core loadTint): the rule the apps' load cards use, for the
 * carrier's and the broker's lists alike, so a row's background agrees with its status pill.
 */
export function loadRowTint(l: MotionInput & { status: string; trackingMode: "phone" | "vehicle"; driverName?: string | null; driverPhone?: string | null }, opts: { needsDriver?: boolean } = {}): LoadTint {
  return loadTint({
    status: l.status,
    startsLater: l.startsLater,
    stale: l.stale,
    sharingStopped: l.sharingStopped,
    hasPosition: Boolean(l.lastPosition),
    late: isLoadLate(l),
    missed: l.appointment?.state === "missed",
    trackingMode: l.trackingMode,
    needsDriver: opts.needsDriver
  });
}

/** Row background per tint; soft tokens, so each one also reads in dark mode. Red is the Loads list's late row. */
export const LOAD_TINT_ROW: Record<LoadTint, string> = {
  bad: "bg-danger-soft/25",
  warn: "bg-warning-soft/25",
  brand: "bg-primary-soft/25",
  good: "bg-success-soft/25",
  neutral: "bg-muted/40"
};
