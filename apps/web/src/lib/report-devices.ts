import { naturalCompare } from "@rio-gps/core/sort";
import { deviceDisplayName } from "./device-name";

/** The fields of a listed device that the report screens and emails need. */
export interface ReportDevice {
  id: string;
  name: string | null;
  model: string | null;
  status?: string;
  vehicle?: { name: string } | null;
}

/**
 * How a tracker reads in Reports (picker, schedules, the weekly email): the vehicle's name, plus
 * the tracker's own name only when it says something more ("Truck 104 (RIO GPS 880)", never
 * "Truck 104 (Truck 104)").
 */
export function reportDeviceLabel(d: ReportDevice, opts: { markInactive?: boolean } = {}): string {
  const own = deviceDisplayName(d.name, d.model);
  const base = d.vehicle ? (own.trim().toLowerCase() === d.vehicle.name.trim().toLowerCase() ? d.vehicle.name : `${d.vehicle.name} (${own})`) : own;
  return opts.markInactive && d.status && d.status !== "active" ? `${base} — inactive` : base;
}

/** Picker options in natural order ("Truck 2" before "Truck 10"), so the page opens on the first truck. */
export function reportDeviceOptions(devices: ReportDevice[], opts: { markInactive?: boolean } = {}): { id: string; label: string }[] {
  return devices.map((d) => ({ id: d.id, label: reportDeviceLabel(d, opts) })).sort((a, b) => naturalCompare(a.label, b.label));
}
