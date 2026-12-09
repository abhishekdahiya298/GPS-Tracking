import { listLoads, type LoadSummaryDto } from "./loads";
import { ALL_TIME_LIMIT, chipsOf, pageLoads, sortLoads, windowStart, type LoadListPage, type LoadListQuery } from "./load-list-core";

/** Server side of the Loads list; the pure parts (chips, window, sort, paging) are in load-list-core (safe in the browser). */
export * from "./load-list-core";

/** One page of the Loads list for a company. */
export async function listLoadsPage(organizationId: string, q: LoadListQuery, timeZone: string, now = new Date()): Promise<LoadListPage> {
  const since = windowStart(q.when, timeZone, now);
  const limit = since ? 5000 : ALL_TIME_LIMIT;
  const all = await listLoads(organizationId, { filter: "all", q: q.q || undefined, endedSince: since ?? undefined, limit }, now);
  return pageLoads(all, q, now.getTime(), all.length >= limit);
}


/** Every load of the current view (filter, window, search, sort), for Export. */
export async function listLoadsForExport(organizationId: string, q: LoadListQuery, timeZone: string, now = new Date()): Promise<LoadSummaryDto[]> {
  const since = windowStart(q.when, timeZone, now);
  const all = await listLoads(organizationId, { filter: "all", q: q.q || undefined, endedSince: since ?? undefined, limit: since ? 5000 : ALL_TIME_LIMIT }, now);
  return sortLoads(all.filter((l) => chipsOf(l, now.getTime()).includes(q.chip)), q.sort);
}
