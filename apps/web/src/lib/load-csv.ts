import { csvFile, csvTime, csvZone } from "@rio-gps/core/csv";
import { LOAD_STATUS_META } from "./load-meta";
import type { LoadSummaryDto } from "./loads";

/**
 * Loads as CSV (Export on the Loads list; the selected loads, or the whole filtered view from
 * /api/loads/export). Times are in the company's zone ("2026-12-10 05:52", 24-hour) with a Time
 * zone column, like the trips CSV; statuses are the words on screen.
 */
export function loadsCsv(rows: LoadSummaryDto[], timeZone: string): string {
  const head = ["Load", "Customer", "Status", "Driver", "Follows", "Pickup", "Pickup time", "Delivery", "Delivery time", "ETA", "Time zone", "Paperwork"];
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
      l.delivery.address,
      csvTime(l.delivery.appointmentAt, timeZone),
      csvTime(l.eta?.at, timeZone),
      csvZone(timeZone, l.pickup.appointmentAt ?? new Date()),
      l.paperwork ? `${l.paperwork.requiredDone} of ${l.paperwork.requiredCount}` : ""
    ])
  );
}
