import { listLoads, type LoadSummaryDto } from "./loads";
import { ALL_TIME_LIMIT, chipsOf, loadInWindow, loadWindow, pageLoads, sortLoads, type LoadListPage, type LoadListQuery } from "./load-list-core";

/** Server side of the Loads list; the pure parts (chips, window, sort, paging) are in load-list-core (safe in the browser). */
export * from "./load-list-core";

/**
 * The loads of the chosen day or week (core loadInWindow): the database drops the finished loads
 * that ended before the period, the rest of the rule (next week's pickup is not "Today") runs here.
 */
async function loadsInView(organizationId: string, q: LoadListQuery, timeZone: string, now: Date): Promise<{ all: LoadSummaryDto[]; truncated: boolean }> {
  const w = loadWindow(q.when, timeZone, now);
  const limit = w ? 5000 : ALL_TIME_LIMIT;
  const rows = await listLoads(organizationId, { filter: "all", q: q.q || undefined, endedSince: w?.start, archived: "include", limit }, now);
  return { all: rows.filter((l) => loadInWindow(l, w)), truncated: rows.length >= limit };
}

/** One page of the Loads list for a company. */
export async function listLoadsPage(organizationId: string, q: LoadListQuery, timeZone: string, now = new Date()): Promise<LoadListPage> {
  const { all, truncated } = await loadsInView(organizationId, q, timeZone, now);
  return pageLoads(all, q, now.getTime(), truncated);
}

/** Every load of the current view (filter, window, search, sort), for Export. */
export async function listLoadsForExport(organizationId: string, q: LoadListQuery, timeZone: string, now = new Date()): Promise<LoadSummaryDto[]> {
  const { all } = await loadsInView(organizationId, q, timeZone, now);
  return sortLoads(all.filter((l) => chipsOf(l, now.getTime()).includes(q.chip)), q.sort);
}
