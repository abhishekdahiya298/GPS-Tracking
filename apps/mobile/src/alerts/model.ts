/**
 * Alerts as the server sends them (GET /api/v1/alerts) and the pure logic the screen uses.
 * Labels match the web app's src/lib/alert-meta.ts.
 */
import { lateAlertWords } from "@rio-gps/core/appointments";
import { durationText } from "../trips/model";
export interface AlertEvent {
  id: number;
  type: string;
  ruleName: string;
  deviceId: string | null;
  vehicleId: string | null;
  vehicleName: string | null;
  occurredAt: string;
  latitude: number | null;
  longitude: number | null;
  details: Record<string, unknown> | null;
  acknowledgedAt: string | null;
}

export interface AlertsResponse {
  events: AlertEvent[];
  unacknowledged: number;
}

export type AlertIcon =
  | "speedometer-outline"
  | "cloud-offline-outline"
  | "enter-outline"
  | "exit-outline"
  | "key-outline"
  | "notifications-outline"
  | "time-outline"
  | "location-outline"
  | "pause-circle-outline"
  | "flag-outline"
  | "checkmark-done-outline"
  | "battery-dead-outline";

const META: Record<string, { label: string; verb: string; color: string; soft: string; icon: AlertIcon }> = {
  speeding: { label: "Speeding", verb: "is speeding", color: "#9c1818", soft: "#f4bcbc", icon: "speedometer-outline" },
  device_offline: { label: "Device offline", verb: "went offline", color: "#8f3d06", soft: "#fbcd9b", icon: "cloud-offline-outline" },
  geofence_enter: { label: "Entered zone", verb: "entered a zone", color: "#0369a1", soft: "#d6eaf7", icon: "enter-outline" },
  geofence_exit: { label: "Left zone", verb: "left a zone", color: "#0369a1", soft: "#d6eaf7", icon: "exit-outline" },
  ignition_on: { label: "Ignition on", verb: "engine started", color: "#5b6472", soft: "#f3f4f6", icon: "key-outline" },
  ignition_off: { label: "Ignition off", verb: "engine stopped", color: "#5b6472", soft: "#f3f4f6", icon: "key-outline" },
  // Broker loads. Wording matches the web app's alerts page.
  load_late: { label: "Load late", verb: "is running late", color: "#9c1818", soft: "#f4bcbc", icon: "time-outline" },
  load_no_signal: { label: "Load: no location", verb: "has no recent location", color: "#8f3d06", soft: "#fbcd9b", icon: "location-outline" },
  load_paused: { label: "Load: driver paused", verb: "driver paused sharing", color: "#8f3d06", soft: "#fbcd9b", icon: "pause-circle-outline" },
  load_arrived: { label: "Load arrived", verb: "arrived", color: "#0369a1", soft: "#d6eaf7", icon: "flag-outline" },
  load_delivered: { label: "Load delivered", verb: "was delivered", color: "#0f5c2c", soft: "#e9f7ee", icon: "checkmark-done-outline" },
  driver_location_off: { label: "Driver: location off", verb: "turned location off while driving", color: "#9c1818", soft: "#f4bcbc", icon: "location-outline" },
  driver_no_signal: { label: "Driver: no signal", verb: "stopped sharing while driving", color: "#8f3d06", soft: "#fbcd9b", icon: "cloud-offline-outline" },
  driver_low_battery: { label: "Driver: battery low", verb: "has a low phone battery while driving", color: "#8f3d06", soft: "#fbcd9b", icon: "battery-dead-outline" }
};

export function alertMeta(type: string) {
  const words = type.replace(/_/g, " ");
  return META[type] ?? { label: words.charAt(0).toUpperCase() + words.slice(1), verb: words, color: "#5b6472", soft: "#f3f4f6", icon: "notifications-outline" as AlertIcon };
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The headline: who and what, e.g. "Truck 1 is speeding" or "Truck 1 entered Yard". */
export function alertTitle(e: AlertEvent): string {
  // A load alert is about the load ("Load DEMO-102 is running late"), not a vehicle.
  const load = text(e.details?.reference);
  const driver = e.type.startsWith("driver_") ? text(e.details?.driverName) : null;
  const who = load ? `Load ${load}` : (driver ?? e.vehicleName ?? (e.type.startsWith("load_") ? "A load" : e.type.startsWith("driver_") ? "A driver" : "A vehicle"));
  const zone = text(e.details?.geofence);
  if (e.type === "geofence_enter") return `${who} entered ${zone ?? "a zone"}`;
  if (e.type === "geofence_exit") return `${who} left ${zone ?? "a zone"}`;
  return `${who} ${alertMeta(e.type).verb}`;
}

/** The extra facts for this alert type, or null when there are none. */
export function alertDetail(e: AlertEvent, fmtSpeed: (kph: number | null) => string): string | null {
  if (e.type === "speeding") {
    const speed = num(e.details?.speedKph);
    const limit = num(e.details?.limitKph);
    if (speed === null) return null;
    return limit === null ? fmtSpeed(speed) : `${fmtSpeed(speed)}, limit ${fmtSpeed(limit)}`;
  }
  if (e.type === "device_offline") {
    const minutes = num(e.details?.offlineMinutes);
    if (minutes === null) return null;
    const rounded = Math.round(minutes);
    return rounded < 60 ? `No signal for ${rounded} min` : `No signal for ${Math.round(rounded / 60)} h`;
  }
  if (e.type === "load_no_signal") {
    const minutes = num(e.details?.minutes);
    if (minutes === null) return null;
    const rounded = Math.round(minutes);
    return `No location for ${durationText(rounded)}`;
  }
  if (e.type === "load_late") {
    // The stop's own time and zone ("Missed the delivery appointment at 10:30 AM EST · 1 h 12 min ago").
    const words = typeof e.details?.appointmentAt === "string" ? lateAlertWords(e.details, e.occurredAt) : null;
    if (words) return words;
    const late = num(e.details?.lateByMinutes);
    if (late === null) return null;
    const rounded = Math.round(late);
    return `About ${durationText(rounded)} late`;
  }
  return null;
}

/** Adds a page to the list: no duplicates, newest (highest id) first. */
export function mergeEvents(current: AlertEvent[], incoming: AlertEvent[]): AlertEvent[] {
  const byId = new Map<number, AlertEvent>();
  for (const e of current) byId.set(e.id, e);
  for (const e of incoming) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => b.id - a.id);
}

/** What the list looks like right after marking alerts as read, before the server answers again. */
export function markRead(events: AlertEvent[], ids: number[] | "all", at: string, unreadOnly: boolean): AlertEvent[] {
  const hit = (e: AlertEvent) => !e.acknowledgedAt && (ids === "all" || ids.includes(e.id));
  return unreadOnly ? events.filter((e) => !hit(e)) : events.map((e) => (hit(e) ? { ...e, acknowledgedAt: at } : e));
}

export function badgeText(unread: number): string | undefined {
  if (unread <= 0) return undefined;
  return unread > 99 ? "99+" : String(unread);
}

/** How urgent an alert type is, the same table as the website (lib/alert-meta.ts). */
export type AlertSeverity = "high" | "medium" | "info";
const SEVERITY: Record<string, AlertSeverity> = {
  speeding: "high",
  load_late: "high",
  device_offline: "medium",
  load_no_signal: "medium",
  load_paused: "medium",
  driver_location_off: "high",
  driver_no_signal: "medium",
  driver_low_battery: "medium"
};
export function alertSeverity(type: string): AlertSeverity {
  return SEVERITY[type] ?? "info";
}
export const SEVERITY_META: Record<AlertSeverity, { label: string; color: string; soft: string }> = {
  high: { label: "High", color: "#9c1818", soft: "#f4bcbc" },
  medium: { label: "Medium", color: "#8f3d06", soft: "#fbcd9b" },
  info: { label: "Info", color: "#1d4ed8", soft: "#c9d8f6" }
};
