import { driverLoads, type DriverAuth, type DriverLoadDto } from "./driver-app";
import { driverDocCounts } from "./paperwork";

/** Delivered loads stay on the driver's Done list this long (D9: "the last 7 days"). */
export const DRIVER_DONE_DAYS = 7;
/** Paperwork can still be added this long after delivery; after that the Done list shows it read-only. */
export const PAPERWORK_OPEN_DAYS = 1;

/**
 * The driver app's load list (Today, Loads): open loads plus those delivered in the last 7 days,
 * each with its required paperwork count ("Docs 1/2"). GET /driver-app/loads and every load action
 * answer with this same list, so the app can replace its list with the answer.
 */
export async function driverLoadList(auth: DriverAuth, donePage?: { limit: number; offset: number }): Promise<(DriverLoadDto & { docs?: { done: number; total: number } })[]> {
  const loads = await driverLoads(auth, donePage ? { donePage } : { doneDays: DRIVER_DONE_DAYS });
  const docs = await driverDocCounts(loads);
  return loads.map((l) => ({ ...l, docs: docs.get(l.id) }));
}
