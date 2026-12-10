import { startOfLocalDay, toWallTime } from "@rio-gps/core/timezones";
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
export const LOAD_CHIPS = ["all", "road", "pickup", "nodriver", "later", "delivered", "paperwork"] as const;
export type LoadChip = (typeof LOAD_CHIPS)[number];
export const LOAD_WINDOWS = ["week", "today", "any"] as const;
export type LoadWindow = (typeof LOAD_WINDOWS)[number];
export const LOAD_SORTS = ["soonest", "late", "ref"] as const;

/** Most finished loads one "All time" view reads; older ones are reached by search. */
export const ALL_TIME_LIMIT = 2000;

export const LoadListQuery = z.object({
  chip: z.enum(LOAD_CHIPS).catch("all").default("all"),
  when: z.enum(LOAD_WINDOWS).catch("week").default("week"),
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
export const isOnRoad = (l: Pick<LoadSummaryDto, "status" | "startsLater">) => !l.startsLater && (l.status === "in_transit" || l.status === "at_delivery" || l.status === "tracking");
export const needsDriver = (l: Pick<LoadSummaryDto, "driverName" | "driverPhone" | "trackingMode">) => !l.driverName && !l.driverPhone && l.trackingMode === "phone";

/** Every chip a load belongs to ("all" always). */
export function chipsOf(l: LoadSummaryDto, now: number): LoadChip[] {
  const out: LoadChip[] = ["all"];
  if (isOnRoad(l)) out.push("road");
  if (l.status === "at_pickup") out.push("pickup");
  if (needsDriver(l) && !isEnded(l)) out.push("nodriver");
  if (l.startsLater || (l.status === "invited" && l.pickup.appointmentAt && Date.parse(l.pickup.appointmentAt) > now)) out.push("later");
  if (l.status === "delivered") out.push("delivered");
  if (l.paperwork && l.paperwork.missing > 0 && l.status !== "cancelled") out.push("paperwork");
  return out;
}

/** Start of today or of this week (Monday) in the company's time zone; null for "All time". */
export function windowStart(when: LoadWindow, timeZone: string, now = new Date()): Date | null {
  if (when === "any") return null;
  let day = toWallTime(now, timeZone).slice(0, 10);
  if (when === "week") {
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
    const back = (weekday + 6) % 7;
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - back);
    day = d.toISOString().slice(0, 10);
  }
  return startOfLocalDay(day, timeZone);
}

/** Soonest: active before finished, on the road first, then the nearest ETA. */
export function sortLoads(list: LoadSummaryDto[], sort: (typeof LOAD_SORTS)[number]): LoadSummaryDto[] {
  const etaAt = (l: LoadSummaryDto) => (l.eta ? Date.parse(l.eta.at) : isEnded(l) ? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER - 1);
  return [...list].sort((a, b) =>
    sort === "ref"
      ? a.reference.localeCompare(b.reference, "en", { numeric: true })
      : sort === "late"
        ? (b.eta?.lateByMinutes ?? -1) - (a.eta?.lateByMinutes ?? -1)
        : Number(isEnded(a)) - Number(isEnded(b)) || Number(isOnRoad(b)) - Number(isOnRoad(a)) || etaAt(a) - etaAt(b)
  );
}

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
