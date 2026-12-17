/** A driver in Trip history's picker: their truck now, or "archived". */
export function driverPickerLabel(d: { name: string; vehicle: string | null; status: string }): string {
  if (d.status !== "active") return `${d.name} · archived`;
  return d.vehicle ? `${d.name} · ${d.vehicle} now` : d.name;
}
