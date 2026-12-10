/**
 * What a carrier sees for one driver on the live map (Drivers view) and in the app: one status,
 * the same rules everywhere.
 *
 * A parked phone saves battery: it stops sending new positions but keeps checking in. So an old
 * position with a recent check-in is a driver who is stopped, not "No signal". "No signal" is only
 * for a phone that has stopped checking in (no internet, switched off, app closed by the system).
 *
 * The driver's truck tracker (the paid, more accurate product) comes first: while it reports, the
 * driver is Driving or Stopped from the truck, whatever the phone does. A quiet phone never makes
 * a driver in a live truck "No signal". The live map's "On phones" view passes no truck: it is
 * about phones only.
 */
export type DriverStatusKey = "driving" | "stopped" | "location_off" | "no_signal" | "signed_out" | "pending";

export interface DriverStatusInput {
  /** The server's app state: sharing / stale (not heard from) / location_off / signed_out / no_app. */
  appState: "sharing" | "stale" | "location_off" | "signed_out" | "no_app";
  /** The phone's last check-in (report), ISO. */
  lastReportAt: string | null;
  /** The phone's last position. */
  position: { at: string; speedKph: number | null } | null;
  /**
   * The assigned truck's tracker while it reports (the caller decides that with vehicleLiveState):
   * moving, and since when its newest position holds. Null when there is no tracker or it is silent.
   */
  truck?: { moving: boolean; at: string } | null;
}

/** Where the status came from: the truck's tracker or the driver's phone. */
export type DriverStatusSource = "tracker" | "phone";

export interface DriverStatus {
  key: DriverStatusKey;
  /** Short words for a chip: "Driving", "Stopped", "Location off", "No signal", "Signed out", "Waiting for app". */
  label: string;
  /** Since when the status holds, ISO (stopped: last movement; no signal: last check-in). */
  since: string | null;
  source: DriverStatusSource;
}

/** A position newer than this counts as "now" for driving. */
export const DRIVER_FRESH_MS = 10 * 60_000;
/** At or above this speed the driver is driving (same as trips: 5 km/h). */
export const DRIVER_MOVING_KPH = 5;

export const DRIVER_STATUS_LABEL: Record<DriverStatusKey, string> = {
  driving: "Driving",
  stopped: "Stopped",
  location_off: "Location off",
  no_signal: "No signal",
  signed_out: "Signed out",
  pending: "Waiting for app"
};

/** Status colours, the same family as vehicles (moving green, stopped red, offline grey). */
export const DRIVER_STATUS_COLOR: Record<DriverStatusKey, string> = {
  driving: "#15803d",
  stopped: "#b91c1c",
  location_off: "#b91c1c",
  no_signal: "#64748b",
  signed_out: "#c2410c",
  pending: "#c2410c"
};

export function driverStatus(d: DriverStatusInput, now = Date.now()): DriverStatus {
  if (d.truck) return { key: d.truck.moving ? "driving" : "stopped", label: DRIVER_STATUS_LABEL[d.truck.moving ? "driving" : "stopped"], since: d.truck.at, source: "tracker" };
  const s = (key: DriverStatusKey, since: string | null = null): DriverStatus => ({ key, label: DRIVER_STATUS_LABEL[key], since, source: "phone" });
  if (d.appState === "no_app") return s("pending");
  if (d.appState === "signed_out") return s("signed_out", d.lastReportAt);
  if (d.appState === "location_off") return s("location_off", d.lastReportAt);
  if (d.appState === "stale") return s("no_signal", d.lastReportAt ?? d.position?.at ?? null);
  // Sharing: the phone checks in.
  const pos = d.position;
  if (!pos) return s("stopped", null);
  const fresh = now - Date.parse(pos.at) < DRIVER_FRESH_MS;
  if (fresh && (pos.speedKph ?? 0) >= DRIVER_MOVING_KPH) return s("driving", pos.at);
  return s("stopped", pos.at);
}

export type PhoneAppState = DriverStatusInput["appState"];

/** Default "Not heard from" time for a phone; Platform settings can change it. */
export const PHONE_STALE_MS = 30 * 60_000;

/**
 * The driver app's state from what the phone last reported (no row: the app was never opened).
 * One rule for the Drivers list, the live map and the load cards.
 */
export function phoneAppState(
  row: { signedIn: boolean | null; permission: string | null; locationEnabled: boolean | null; lastReportAt: Date | null } | null,
  now = Date.now(),
  staleMs = PHONE_STALE_MS
): PhoneAppState {
  if (!row) return "no_app";
  if (!row.signedIn) return "signed_out";
  if (row.permission === "off" || row.locationEnabled === false) return "location_off";
  if (!row.lastReportAt || now - row.lastReportAt.getTime() > staleMs) return "stale";
  return "sharing";
}

/** "12 min", "2 h", "2 h 15 min", "3 d" since an instant (for "Stopped · 2 h"). */
export function sinceText(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(min)) return null;
  if (min < 1) return "just now";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 && h < 6 ? `${h} h ${min % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** "just now", "47 min ago", "4 h ago", "3 d ago" (the app's agoText). */
export function agoText(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(min)) return null;
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/**
 * The tail after "No signal" / "Location off" on a driver card, the same words as the load card
 * ("Location off · last seen 47 min ago"): when the driver's last position (else last check-in)
 * came in. Null for other statuses or when nothing is known.
 */
export function driverLastSeen(st: Pick<DriverStatus, "key" | "since">, lastPositionAt: string | null, now = Date.now()): string | null {
  if (st.key !== "no_signal" && st.key !== "location_off") return null;
  const ago = agoText(lastPositionAt ?? st.since, now);
  return ago ? `last seen ${ago}` : null;
}

/** At or under this battery (and not charging) a silent phone most likely ran flat. */
export const PHONE_BATTERY_LOW_PCT = 10;

export interface NoSignalInput {
  /** Location permission the phone last reported. */
  permission: "always" | "while_using" | "off" | string | null;
  batteryPct: number | null;
  charging: boolean | null;
  platform: "ios" | "android" | "web" | string | null;
  /** Speed at the phone's last position (km/h). */
  lastSpeedKph: number | null;
}

/**
 * Why a driver's phone went quiet, from what it last told us, in plain words for the Drivers
 * page: a short reason for the row and what the dispatcher can ask the driver to do.
 */
export function noSignalReason(d: NoSignalInput): { reason: string; action: string } {
  const driving = (d.lastSpeedKph ?? 0) >= DRIVER_MOVING_KPH;
  if (d.batteryPct != null && d.batteryPct <= PHONE_BATTERY_LOW_PCT && !d.charging) {
    return { reason: `Phone battery was at ${d.batteryPct}%`, action: "The phone probably ran flat. Ask the driver to charge it and open RIO GPS." };
  }
  const always = d.platform === "android" ? "“Allow all the time”" : "“Always”";
  if (d.permission === "while_using") {
    return { reason: "Location set to “While using”", action: `Sharing stops when the app is closed. Ask the driver to set location to ${always} for RIO GPS.` };
  }
  const where = driving ? "App stopped while driving" : "App stopped on the phone";
  if (d.platform === "android") {
    return { reason: where, action: "Battery saver or the phone closed RIO GPS, or there is no internet. Ask the driver to open RIO GPS and set Battery to “Unrestricted” for it." };
  }
  return {
    reason: where,
    action: "Location is set to Always, so RIO GPS was most likely swiped closed, or the phone is off or has no internet. Ask the driver to open RIO GPS and leave it running (don't swipe it away)."
  };
}
