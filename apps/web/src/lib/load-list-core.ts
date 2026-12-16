import { z } from "zod";
/** Same page sizes as every other list (fleet-list.ts); repeated here so this file stays safe in the browser. */
const PAGE_SIZES = [10, 25, 50, 100] as const;
import type { LoadSummaryDto } from "./loads";

/**
 * The Loads list (Drivers → Loads and the broker Loads page), one page at a time.
 *
 * The database does what grows without limit: finished loads outside the chosen week/day and
 * the search. What is left (every active load plus the finished ones in the window) gets its
 * filter counts, sort and page here on the server, so the browser only ever receives one page.
 */
export { DEFAULT_LOAD_WINDOW, LOAD_CHIPS, LOAD_CHIP_WORDS, LOAD_SORTS, LOAD_SORT_WORDS, LOAD_WINDOWS, type LoadChip, type LoadWindow } from "@rio-gps/core/load-list";
import { DEFAULT_LOAD_WINDOW, LOAD_CHIPS, LOAD_SORTS, LOAD_WINDOWS, chipsOf as coreChipsOf, isOnRoad, loadInWindow, loadWindow, needsDriver, sortLoads as coreSortLoads, type LoadChip, type LoadWindow } from "@rio-gps/core/load-list";
export { isOnRoad, needsDriver, loadInWindow, loadWindow };

/** Most finished loads one "All time" view reads; older ones are reached by search. */
export const ALL_TIME_LIMIT = 2000;

export const LoadListQuery = z.object({
  chip: z.enum(LOAD_CHIPS).catch("all").default("all"),
  when: z.enum(LOAD_WINDOWS).catch(DEFAULT_LOAD_WINDOW).default(DEFAULT_LOAD_WINDOW),
  sort: z.enum(LOAD_SORTS).catch("soonest").default("soonest"),
  q: z.string().trim().max(80).catch("").default(""),
  page: z.coerce.number().int().min(1).max(100_000).catch(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => (PAGE_SIZES as readonly number[]).includes(n))
    .catch(25)
    .default(25)
});
export type LoadListQuery = z.infer<typeof LoadListQuery>;

const ENDED = new Set(["delivered", "cancelled", "declined"]);
export const isEnded = (l: Pick<LoadSummaryDto, "status">) => ENDED.has(l.status);

/** Every chip a load belongs to (core chipsOf: one rule for the website and the apps). */
export const chipsOf = (l: LoadSummaryDto, now: number): LoadChip[] => coreChipsOf(l, now);

/** Start of today or of this week (Monday) in the company's time zone; null for "All time". */
export function windowStart(when: LoadWindow, timeZone: string, now = new Date()): Date | null {
  return loadWindow(when, timeZone, now)?.start ?? null;
}

export const sortLoads = (list: LoadSummaryDto[], sort: (typeof LOAD_SORTS)[number]): LoadSummaryDto[] => coreSortLoads(list, sort);

export interface LoadListPage {
  items: LoadSummaryDto[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<LoadChip, number>;
  /** Loads in the window, and how many of them are on the road / need a driver (page header). */
  inWindow: number;
  onRoad: number;
  needDriver: number;
  /** "All time" hit ALL_TIME_LIMIT: the oldest finished loads are not in this view. */
  truncated: boolean;
}

/** Filters, counts, sorts and pages a set of loads (pure; the server-side half of listLoadsPage). */
export function pageLoads(all: LoadSummaryDto[], q: LoadListQuery, now: number, truncated = false): LoadListPage {
  const counts = Object.fromEntries(LOAD_CHIPS.map((c) => [c, 0])) as Record<LoadChip, number>;
  const tagged = all.map((l) => ({ l, chips: chipsOf(l, now) }));
  for (const t of tagged) for (const c of t.chips) counts[c]++;
  const filtered = sortLoads(tagged.filter((t) => t.chips.includes(q.chip)).map((t) => t.l), q.sort);
  const pages = Math.max(1, Math.ceil(filtered.length / q.pageSize));
  const page = Math.min(q.page, pages);
  return {
    items: filtered.slice((page - 1) * q.pageSize, page * q.pageSize),
    total: filtered.length,
    page,
    pageSize: q.pageSize,
    counts,
    inWindow: all.length,
    onRoad: all.filter(isOnRoad).length,
    needDriver: all.filter((l) => needsDriver(l) && !isEnded(l)).length,
    truncated
  };
}

/** Reads the list query from a page's search params. */
export function parseLoadListQuery(sp: Record<string, string | string[] | undefined>): LoadListQuery {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  return LoadListQuery.parse({ chip: one("chip"), when: one("when"), sort: one("sort"), q: one("q"), page: one("page"), pageSize: one("pageSize") });
}
