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

/** A driver row as a sign-in candidate: its link, truck and the newest open load it carries. */
export type SessionCandidate = DriverLinkRow & {
  /** When the newest open (accepted, not delivered) load on this company's truck or phone started; null for none. */
  openLoadAt: Date | null;
  createdAt: Date;
};

const byOldest = <T extends SessionCandidate>(a: T, b: T) => time(a.appLinkAt ?? a.createdAt) - time(b.appLinkAt ?? b.createdAt) || time(a.createdAt) - time(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byNewest = (pick: (r: SessionCandidate) => Date | null) => <T extends SessionCandidate>(a: T, b: T) => time(pick(b)) - time(pick(a)) || byOldest(a, b);

/**
 * Which company row a driver's sign-in belongs to (header company, "Call dispatch", units). The
 * same answer every time for the same work, never "the row edited last":
 * 1. an accepted company with an open load for the driver (the newest load first);
 * 2. an accepted company that assigned the driver a truck (the newest assignment first);
 * 3. the only accepted company;
 * 4. the driver's own account (independent driver row, link "self");
 * 5. the company the driver accepted first;
 * 6. the oldest pending request (so the driver can answer it).
 * Declined and left companies never get the sign-in. Null when there is no row at all.
 */
export function chooseSessionRow<T extends SessionCandidate>(rows: T[]): T | null {
  const active = rows.filter((r) => r.appLink === "active");
  const withLoad = active.filter((r) => r.openLoadAt).sort(byNewest((r) => r.openLoadAt));
  if (withLoad.length) return withLoad[0]!;
  const withTruck = active.filter((r) => r.vehicleId).sort(byNewest((r) => r.assignedAt));
  if (withTruck.length) return withTruck[0]!;
  if (active.length === 1) return active[0]!;
  const self = rows.filter((r) => r.appLink === "self").sort(byOldest);
  if (self.length) return self[0]!;
  if (active.length) return [...active].sort(byOldest)[0]!;
  const pending = rows.filter((r) => r.appLink === "pending").sort(byOldest);
  return pending[0] ?? null;
}

/**
 * The row a sign-in should move to. Only a sign-in on the driver's own account (link "self")
 * moves: to the company `chooseSessionRow` would pick for a fresh sign-in, when that is an accepted
 * company. Any other sign-in stays where it is. Returns null to stay.
 */
export function sessionHomeRow<T extends SessionCandidate>(current: Pick<DriverLinkRow, "id" | "appLink">, rows: T[]): T | null {
  if (current.appLink !== "self") return null;
  const pick = chooseSessionRow(rows);
  return pick && pick.id !== current.id && pick.appLink === "active" ? pick : null;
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
