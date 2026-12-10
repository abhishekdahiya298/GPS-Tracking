import { csvFile, csvTime, csvZone } from "@rio-gps/core/csv";
import { LOAD_STATUS_META } from "./load-meta";
import type { LoadSummaryDto } from "./loads";

/**
 * Loads as CSV (Export on the Loads list; the selected loads, or the whole filtered view from
 * /api/loads/export). Times are in the company's zone ("2026-12-10 05:52", 24-hour), each followed
 * by its own zone column ("PST" / "PDT" at that moment): one column for all of them labelled a
 * delivery after a DST change with the pickup's abbreviation (bugs-edge E-15). Statuses are the words on screen.
 */
export function loadsCsv(rows: LoadSummaryDto[], timeZone: string): string {
  const head = ["Load", "Customer", "Status", "Driver", "Follows", "Pickup", "Pickup time", "Pickup zone", "Delivery", "Delivery time", "Delivery zone", "ETA", "ETA zone", "Paperwork"];
  const zone = (at: string | null | undefined) => (at ? csvZone(timeZone, at) : "");
  return csvFile(
    head,
    rows.map((l) => [
      l.reference,
      l.customerName,
      LOAD_STATUS_META[l.status]?.label ?? "Other",
      l.driverName,
      l.trackingMode === "vehicle" ? `${l.vehicle?.name ?? ""} tracker`.trim() : "Driver's phone",
      l.pickup.address,
      csvTime(l.pickup.appointmentAt, timeZone),
      zone(l.pickup.appointmentAt),
      l.delivery.address,
      csvTime(l.delivery.appointmentAt, timeZone),
      zone(l.delivery.appointmentAt),
      csvTime(l.eta?.at, timeZone),
      zone(l.eta?.at),
      l.paperwork ? `${l.paperwork.requiredDone} of ${l.paperwork.requiredCount}` : ""
    ])
  );
}
