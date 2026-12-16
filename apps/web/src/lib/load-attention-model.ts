/**
 * The broker dashboard's "Needs you now" list (A45), the part that is a rule: which loads are
 * still waiting for the driver's yes. Pure, so it is unit-tested.
 */

/** Sent this long ago and still not accepted: worth a nudge. */
export const WAITING_NUDGE_MS = 30 * 60_000;

/**
 * Loads sent to a driver at least 30 minutes ago and still not accepted, leaving out the ones the
 * list already holds for another reason (an unaccepted load whose pickup time passed is listed
 * once, as late). So every load is one row, and the count never passes the number of active loads.
 */
export function unacceptedLoads<T extends { id: string; status: string; createdAt: string }>(loads: readonly T[], alreadyListed: ReadonlySet<string>, now: number): T[] {
  return loads.filter((l) => l.status === "invited" && !alreadyListed.has(l.id) && now - Date.parse(l.createdAt) >= WAITING_NUDGE_MS);
}
