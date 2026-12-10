/**
 * Spreadsheet exports (Loads, Vehicles, Drivers, live map): one way to write cells, times and
 * statuses, so every CSV reads like the screen it came from. Times are in the company's zone as
 * "2026-12-07 04:23" (24-hour, sortable) with the zone in its own column; statuses are the words
 * the app shows ("No signal", "No app yet"), never the internal codes.
 */
import { dateFormatter, zoneAbbr } from "./timezones.js";
import { csvCell } from "./trips.js";

/** One CSV cell: quoted when needed, never starting a spreadsheet formula (the trips CSV rule). */
export { csvCell };

/**
 * UTF-8 byte order mark: every CSV starts with it, or Excel on Windows opens the file as ANSI and
 * shows "QuÃ©bec" and Punjabi names as garbage (bugs-edge E-14). Spreadsheets hide it.
 */
export const CSV_BOM = "\ufeff";

/** A whole CSV file: byte order mark, header row, then rows, CRLF line ends (what spreadsheets expect). */
export function csvFile(head: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return CSV_BOM + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** "2026-12-07 04:23" in the company's zone; empty when there is no time. */
export function csvTime(v: string | Date | null | undefined, timeZone: string): string {
  if (v === null || v === undefined || v === "") return "";
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return dateFormatter(timeZone, "24h").iso(d);
}

/** The zone column's value: "EST" (the abbreviation at that moment), or the zone name. */
export function csvZone(timeZone: string, at: string | Date = new Date()): string {
  return zoneAbbr(timeZone, at instanceof Date ? at : new Date(at));
}

/** A vehicle's status as the Vehicles list and map show it (packages/core vehicle-status + list extras). */
export const VEHICLE_STATUS_WORD: Readonly<Record<string, string>> = {
  moving: "Moving",
  idle: "Idling",
  stopped: "Stopped",
  power_cut: "Power cut",
  parked: "Parked (unhooked)",
  offline: "No signal",
  never_seen: "No data yet",
  inactive: "Tracker off",
  phone: "Driver's phone",
  no_device: "No device"
};

/** The driver's RIO GPS app, as the Drivers list shows it. */
export const DRIVER_APP_WORD: Readonly<Record<string, string>> = {
  sharing: "Sharing location",
  stale: "No signal",
  location_off: "Location off",
  signed_out: "Signed out",
  no_app: "No app yet",
  pending: "Invite sent",
  declined: "Declined",
  left: "Left the company"
};

/** A driver's record. */
export const DRIVER_RECORD_WORD: Readonly<Record<string, string>> = { active: "Active", inactive: "Inactive" };

/** The plain word for a code from one of the maps above; an unknown code reads as "Other", never raw. */
export function statusWord(map: Readonly<Record<string, string>>, code: string | null | undefined): string {
  if (!code) return "";
  return map[code] ?? "Other";
}
