import { LOAD_STATUS_META } from "./load-meta";
import type { LoadSummaryDto } from "./loads";

/** Loads as CSV (Export on the Loads list; the selected loads, or the whole filtered view from /api/loads/export). */
export function loadsCsv(rows: LoadSummaryDto[]): string {
  const esc = (v: string | null | undefined) => `"${(v ?? "").replace(/"/g, '""')}"`;
  const head = ["Load", "Customer", "Status", "Driver", "Follows", "Pickup", "Pickup time", "Delivery", "Delivery time", "ETA", "Paperwork"];
  return [
    head.join(","),
    ...rows.map((l) =>
      [l.reference, l.customerName, LOAD_STATUS_META[l.status]?.label, l.driverName, l.trackingMode === "vehicle" ? `${l.vehicle?.name ?? ""} tracker` : "Phone", l.pickup.address, l.pickup.appointmentAt, l.delivery.address, l.delivery.appointmentAt, l.eta?.at, l.paperwork ? `${l.paperwork.requiredDone}/${l.paperwork.requiredCount}` : ""]
        .map(esc)
        .join(",")
    )
  ].join("\n");
}
