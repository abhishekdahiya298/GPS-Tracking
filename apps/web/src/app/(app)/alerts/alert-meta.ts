import type { Units } from "@rio-gps/core/units";
import { lateAlertWords } from "@rio-gps/core/appointments";
import type { StatusTone } from "@/components/app/status-badge";
import type { AlertEventDto } from "@/lib/alerts";

export const TYPE_LABEL: Record<string, string> = {
  geofence_enter: "Enters zone",
  geofence_exit: "Leaves zone",
  speeding: "Speeding",
  ignition_on: "Ignition on",
  ignition_off: "Ignition off",
  device_offline: "Device offline",
  load_late: "Load late",
  load_no_signal: "Load: no location",
  load_paused: "Load: driver paused",
  load_arrived: "Load arrived",
  load_delivered: "Load delivered",
  load_location_off: "Load: location off",
  load_low_battery: "Load: phone battery low"
};

/** Severity is presentational: shown as text + colour, never colour alone. */
export const SEVERITY: Record<string, { tone: StatusTone; label: string }> = {
  speeding: { tone: "danger", label: "High" },
  device_offline: { tone: "warning", label: "Medium" },
  geofence_enter: { tone: "info", label: "Info" },
  geofence_exit: { tone: "info", label: "Info" },
  ignition_on: { tone: "neutral", label: "Low" },
  ignition_off: { tone: "neutral", label: "Low" },
  load_late: { tone: "danger", label: "High" },
  load_no_signal: { tone: "warning", label: "Medium" },
  load_paused: { tone: "warning", label: "Medium" },
  load_arrived: { tone: "info", label: "Info" },
  load_delivered: { tone: "info", label: "Info" },
  load_location_off: { tone: "danger", label: "High" },
  load_low_battery: { tone: "warning", label: "Medium" }
};

/** Severity colour (same table as the phone app): the edge and icon tile of each alert. */
export const SEVERITY_COLOR: Record<StatusTone, string> = { danger: "#9c1818", warning: "#8f3d06", info: "#1d4ed8", neutral: "#6b7280", success: "#0f5c2c", primary: "#1d4ed8", parked: "#5a1fc0" };

export function describeAlert(e: AlertEventDto, u: Units): string {
  const d = e.details ?? {};
  const load = typeof d.reference === "string" ? `Load ${d.reference}` : null;
  const who = load ?? e.vehicleName ?? "A device";
  switch (e.type) {
    case "load_late": {
      // In the stop's own zone: "Load 4903116-1: Missed the delivery appointment at 10:30 AM EST · 1 h 12 min ago".
      const words = lateAlertWords(d, e.occurredAt);
      return words ? `${who}: ${words}` : `${who} is running late`;
    }
    case "load_no_signal":
      return `${who}: no location for ${String(d.minutes ?? 30)} min`;
    case "load_paused":
      return `${who}: driver paused location sharing`;
    case "load_arrived":
      return `${who} arrived at ${String(d.stop ?? "a stop")}`;
    case "load_delivered":
      return `${who} was delivered`;
    case "load_location_off":
      return `${who}: ${String(d.driverName ?? "the driver")} turned location off on their phone`;
    case "load_low_battery":
      return `${who}: ${String(d.driverName ?? "the driver")}'s phone battery is at ${String(d.batteryPct ?? "")} %`;
    case "geofence_enter":
      return `${who} entered ${String(d.geofence ?? "a zone")}`;
    case "geofence_exit":
      return `${who} left ${String(d.geofence ?? "a zone")}`;
    case "speeding":
      return `${who} at ${u.fmtSpeed(Number(d.speedKph))} (limit ${u.fmtSpeed(Number(d.limitKph))})`;
    case "ignition_on":
      return `${who}: ignition on`;
    case "ignition_off":
      return `${who}: ignition off`;
    case "driver_location_off":
      return `${String(d.driverName ?? "A driver")} turned location off while driving${e.vehicleName ? ` (${e.vehicleName})` : ""}`;
    case "driver_no_signal":
      return `${String(d.driverName ?? "A driver")}'s phone stopped sharing while driving: no signal for ${String(d.silentMinutes ?? 30)} min`;
    case "driver_low_battery":
      return `${String(d.driverName ?? "A driver")}'s phone battery is at ${String(d.batteryPct ?? "")} % while driving`;
    case "device_offline":
      return `${who} offline (no data for ${String(d.offlineMinutes)} min)`;
    default:
      return `${who}: ${e.ruleName}`;
  }
}

/** Map deep link: the vehicle's track from 15 min before to 15 min after the alert. */
export function alertMapHref(e: AlertEventDto): string | null {
  if (typeof e.details?.loadId === "string") return `/loads/${e.details.loadId}`;
  if (typeof e.details?.driverId === "string") return `/drivers/${e.details.driverId}`;
  if (!e.deviceId) return null;
  const t = Date.parse(e.occurredAt);
  return `/map?${new URLSearchParams({ device: e.deviceId, from: new Date(t - 15 * 60_000).toISOString(), to: new Date(t + 15 * 60_000).toISOString() })}`;
}

/**
 * "Seen" is shared by the whole company (one person marking alerts seen clears them for everyone),
 * so the page says so instead of "since you last looked".
 */
export const SEEN_COPY = {
  button: "Mark all as seen for the team",
  done: "All alerts marked as seen for your team.",
  doneOne: "Alert marked as seen for your team.",
  newCount: (n: number) => `${n} new ${n === 1 ? "alert" : "alerts"} not yet marked as seen by your team`
};
