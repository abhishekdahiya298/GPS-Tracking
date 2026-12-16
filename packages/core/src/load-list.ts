import { addDays, startOfLocalDay, toWallTime } from "./timezones";

/**
 * The Loads list rules shared by the website and both apps: which filter chips a load belongs
 * to, which loads a "Today" / "This week" view holds, and the sort orders. Pure, so the list
 * reads the same everywhere.
 */
export const LOAD_CHIPS = ["all", "heading", "pickup", "transit", "atdelivery", "road", "late", "nodriver", "waiting", "later", "delivered", "cancelled", "paperwork", "archived"] as const;
export type LoadChip = (typeof LOAD_CHIPS)[number];

export const LOAD_CHIP_WORDS: Record<LoadChip, string> = {
  all: "All",
  heading: "Heading to pickup",
  pickup: "At pickup",
  transit: "In transit",
  atdelivery: "At delivery",
  road: "On the road",
  late: "Late",
  nodriver: "Needs a driver",
  waiting: "Waiting for driver",
  later: "Not started",
  delivered: "Delivered",
  cancelled: "Cancelled",
  paperwork: "Paperwork missing",
  archived: "Archived"
};

export const LOAD_WINDOWS = ["week", "today", "any"] as const;
export type LoadWindow = (typeof LOAD_WINDOWS)[number];
/** The period a Loads list opens on (website and apps): every load, not only this week's. */
export const DEFAULT_LOAD_WINDOW: LoadWindow = "any";

export const LOAD_SORTS = ["soonest", "late", "ref", "newest", "pickup", "delivery"] as const;
export type LoadSort = (typeof LOAD_SORTS)[number];
export const LOAD_SORT_WORDS: Record<LoadSort, string> = {
  soonest: "Soonest first",
  late: "Most late first",
  ref: "Load number",
  newest: "Newest first",
  pickup: "Pickup time",
  delivery: "Delivery time"
};

/** What the list rules read from a load; the website's LoadSummaryDto and the app's load fit it. */
export interface ListLoad {
  reference: string;
  status: string;
  startsLater?: boolean;
  late?: boolean;
  driverName: string | null;
  driverPhone: string | null;
  trackingMode: "phone" | "vehicle";
  pickup: { appointmentAt: string | null };
  delivery: { appointmentAt: string | null };
  eta?: { at: string; lateByMinutes: number | null } | null;
  endedAt?: string | null;
  archivedAt?: string | null;
  createdAt: string;
  paperwork?: { missing: number } | null;
}

const ENDED = new Set(["delivered", "cancelled", "declined"]);
export const isListLoadEnded = (l: Pick<ListLoad, "status">) => ENDED.has(l.status);
/** Moving between stops or at the delivery ("On the road" on the page header). */
export const isOnRoad = (l: Pick<ListLoad, "status" | "startsLater">) => !l.startsLater && (l.status === "in_transit" || l.status === "at_delivery" || l.status === "tracking");
export const needsDriver = (l: Pick<ListLoad, "driverName" | "driverPhone" | "trackingMode">) => !l.driverName && !l.driverPhone && l.trackingMode === "phone";
const notStarted = (l: ListLoad, now: number) => !!l.startsLater || (l.status === "invited" && !!l.pickup.appointmentAt && Date.parse(l.pickup.appointmentAt) > now);

/** Sent to a driver who has not said yes, with the pickup due (not a load for later). */
export const isWaitingForDriver = (l: ListLoad, now: number) => l.status === "invited" && !needsDriver(l) && !notStarted(l, now);

/**
 * Every chip a load belongs to. An archived load is only under "Archived" (it left the everyday
 * list); every other load is under "All" plus the chips that describe it.
 */
export function chipsOf(l: ListLoad, now: number): LoadChip[] {
  if (l.archivedAt) return ["archived"];
  const out: LoadChip[] = ["all"];
  const ended = isListLoadEnded(l);
  if (l.status === "tracking" && !l.startsLater) out.push("heading");
  if (l.status === "at_pickup") out.push("pickup");
  if (l.status === "in_transit" && !l.startsLater) out.push("transit");
  if (l.status === "at_delivery") out.push("atdelivery");
  if (isOnRoad(l)) out.push("road");
  if (l.late && !ended) out.push("late");
  if (needsDriver(l) && !ended) out.push("nodriver");
  // Sent to a driver who has not accepted yet, and due by now: before, such a load was under no chip but "All".
  if (isWaitingForDriver(l, now)) out.push("waiting");
  if (notStarted(l, now)) out.push("later");
  if (l.status === "delivered") out.push("delivered");
  if (l.status === "cancelled" || l.status === "declined") out.push("cancelled");
  if (l.paperwork && l.paperwork.missing > 0 && l.status !== "cancelled" && l.status !== "declined") out.push("paperwork");
  return out;
}

/** [start, end) of today or of this week (Monday to Sunday) in the company's time zone; null for "All time". */
export function loadWindow(when: LoadWindow, timeZone: string, now = new Date()): { start: Date; end: Date } | null {
  if (when === "any") return null;
  const today = toWallTime(now, timeZone).slice(0, 10);
  if (when === "today") return { start: startOfLocalDay(today, timeZone), end: startOfLocalDay(addDays(today, 1), timeZone) };
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const monday = addDays(today, -((weekday + 6) % 7));
  return { start: startOfLocalDay(monday, timeZone), end: startOfLocalDay(addDays(monday, 7), timeZone) };
}

/**
 * Is the load part of the day or week? A load belongs to a period when something happens in it:
 * - under way now (heading to pickup, at a stop, in transit): always, it is today's work;
 * - not started: its pickup falls before the period ends (a pickup already past still needs
 *   attention, so it stays); a load with no pickup time counts by when it was made;
 * - finished: it ended in the period (older loads without an end time: by pickup time, else when made).
 * Next week's load is not in "Today"; a load picked up last week and delivered today is.
 */
export function loadInWindow(l: Pick<ListLoad, "status" | "startsLater" | "pickup" | "endedAt" | "createdAt">, w: { start: Date; end: Date } | null): boolean {
  if (!w) return true;
  const start = w.start.getTime();
  const end = w.end.getTime();
  if (isListLoadEnded(l)) {
    const at = Date.parse(l.endedAt ?? l.pickup.appointmentAt ?? l.createdAt);
    return at >= start && at < end;
  }
  if (l.status !== "invited" && !l.startsLater) return true;
  const pickup = l.pickup.appointmentAt ? Date.parse(l.pickup.appointmentAt) : null;
  if (pickup != null) return pickup < end;
  return Date.parse(l.createdAt) < end;
}

const at = (v: string | null | undefined, none: number) => (v ? Date.parse(v) : none);

/** Soonest: active before finished, on the road first, then the nearest ETA. */
export function sortLoads<T extends ListLoad>(list: readonly T[], sort: LoadSort): T[] {
  const MAX = Number.MAX_SAFE_INTEGER;
  const etaAt = (l: T) => (l.eta ? Date.parse(l.eta.at) : isListLoadEnded(l) ? MAX : MAX - 1);
  const byRef = (a: T, b: T) => a.reference.localeCompare(b.reference, "en", { numeric: true });
  const cmp: Record<LoadSort, (a: T, b: T) => number> = {
    ref: byRef,
    late: (a, b) => (b.eta?.lateByMinutes ?? -1) - (a.eta?.lateByMinutes ?? -1),
    newest: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    pickup: (a, b) => at(a.pickup.appointmentAt, MAX) - at(b.pickup.appointmentAt, MAX),
    delivery: (a, b) => at(a.delivery.appointmentAt, MAX) - at(b.delivery.appointmentAt, MAX),
    soonest: (a, b) => Number(isListLoadEnded(a)) - Number(isListLoadEnded(b)) || Number(isOnRoad(b)) - Number(isOnRoad(a)) || etaAt(a) - etaAt(b)
  };
  return [...list].sort((a, b) => cmp[sort](a, b) || byRef(a, b));
}
