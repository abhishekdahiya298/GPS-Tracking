/**
 * Which company row and which truck the driver app shows (Today, D3B "Assigned vehicle"). Pure.
 *
 * A driver is one phone number with one driver row per company (plus a hidden "self" row for their
 * own free account). A sign-in belongs to one of those rows, but the owner assigns a truck on the
 * company's row (drivers.vehicle_id), so the app has to look past the sign-in's row.
 */

export type DriverLinkRow = {
  id: string;
  appLink: string;
  /** When the driver accepted (or the company asked). */
  appLinkAt: Date | null;
  vehicleId: string | null;
  /** When the company assigned that truck. */
  assignedAt: Date | null;
};

const time = (d: Date | null) => (d ? d.getTime() : 0);

/**
 * The row a sign-in should belong to. A sign-in on the driver's own account (link "self") moves to
 * a company the driver accepted, the most recent first, the same way a fresh sign-in picks a
 * company before the own account. Any other sign-in stays where it is. Returns null to stay.
 */
export function sessionHomeRow<T extends DriverLinkRow>(current: Pick<DriverLinkRow, "id" | "appLink">, rows: T[]): T | null {
  if (current.appLink !== "self") return null;
  const accepted = rows.filter((r) => r.appLink === "active" && r.id !== current.id);
  if (!accepted.length) return null;
  return accepted.reduce((best, r) => (time(r.appLinkAt) > time(best.appLinkAt) ? r : best));
}

/**
 * The truck to show: the sign-in's own company's truck first; otherwise the truck the driver got
 * most recently from another company they accepted. A company the driver hasn't accepted (pending,
 * declined, left) never puts its truck on the driver's screen.
 */
export function pickAssignedVehicle<T extends DriverLinkRow>(currentId: string, rows: T[]): T | null {
  const own = rows.find((r) => r.id === currentId && r.vehicleId);
  if (own) return own;
  const others = rows.filter((r) => r.id !== currentId && r.appLink === "active" && r.vehicleId);
  if (!others.length) return null;
  return others.reduce((best, r) => (time(r.assignedAt) > time(best.assignedAt) ? r : best));
}

/** The notification when an owner gives the driver a truck: "Dhillon Transport assigned you Truck 101". */
export function vehicleAssignedMessage(company: string, vehicle: string): { title: string; body: string } {
  return { title: "New vehicle", body: `${company} assigned you ${vehicle}` };
}
