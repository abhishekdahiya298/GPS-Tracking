/**
 * The broker's loads (canvas B1 Loads, B2 Map, B3 Load summary): which filter chip a load sits
 * under, the time window (This week / Today / All time), and the plain lines of a compact load
 * card: route + stops, "Stop 2 of 4 · ETA 4:05 PM · On time", where it is now, who moves it, docs.
 *
 * Pure (no React Native): unit-tested in brokerModel.test.ts. The window rule is the website's
 * (load-list-core windowStart): active loads always show; finished ones only from the window on.
 */
import { isWaitingForDriver } from "@rio-gps/core/load-list";
import { loadInWindow, loadWindow, sortLoads, type LoadSort } from "@rio-gps/core/load-list";
import { NO_PLACE_TEXT } from "@rio-gps/core/place-text";
import { loadProgress, loadRouteLines } from "@rio-gps/core/load-progress";
import type { LoadLook } from "@rio-gps/core/loads";
import { displayPhone } from "@rio-gps/core/phone";
import { stopTime, stopZone } from "@rio-gps/core/stop-time";
import { startOfLocalDay, toWallTime } from "@rio-gps/core/timezones";
import type { ChipTone, Meaning } from "../components/chipMeaning";
import { durationText } from "../trips/model";
import { deliveredAt, deliveredVerdict, isEnded, loadLook, missedText, stopTown, time, type LoadStop, type LoadSummary } from "./model";

/* ---------- Filter chips (B1) ---------- */

export type BrokerFilter = "all" | "heading" | "pickup" | "transit" | "delivery" | "road" | "late" | "off" | "waiting" | "later" | "done" | "cancelled" | "archived";

export const BROKER_FILTERS: { key: BrokerFilter; label: string; meaning: Meaning }[] = [
  { key: "all", label: "All", meaning: "all" },
  { key: "heading", label: "Heading to pickup", meaning: "to_pickup" },
  { key: "pickup", label: "At pickup", meaning: "at_pickup" },
  { key: "transit", label: "In transit", meaning: "in_transit" },
  { key: "delivery", label: "At delivery", meaning: "at_delivery" },
  { key: "road", label: "On the road", meaning: "in_transit" },
  { key: "late", label: "Late", meaning: "late" },
  { key: "off", label: "Location off", meaning: "location_off" },
  { key: "waiting", label: "Waiting for driver", meaning: "starts_later" },
  { key: "later", label: "Not started", meaning: "starts_later" },
  { key: "done", label: "Done", meaning: "done" },
  { key: "cancelled", label: "Cancelled", meaning: "cancelled" },
  { key: "archived", label: "Archived", meaning: "docs" }
];

/** Location is off (phone) or the truck stopped reporting, or the driver stopped sharing. */
export const locationOff = (l: Pick<LoadSummary, "status" | "stale" | "sharingStopped">): boolean => !isEnded(l.status) && (l.stale || l.sharingStopped);

/** Every chip a load belongs to ("all" always). A late load on the road counts under both. */
export function brokerChipsOf(l: LoadSummary, now = Date.now()): BrokerFilter[] {
  // An archived load is only under "Archived" (it left the everyday list).
  if (l.archivedAt) return ["archived"];
  const out: BrokerFilter[] = ["all"];
  if (isEnded(l.status)) {
    out.push(l.status === "delivered" ? "done" : "cancelled");
    return out;
  }
  if (l.status === "tracking" && !l.startsLater) out.push("heading");
  if (l.status === "in_transit") out.push("transit");
  if (l.status === "at_delivery") out.push("delivery");
  if (l.status === "tracking" || l.status === "in_transit" || l.status === "at_delivery") out.push("road");
  if (l.status === "at_pickup") out.push("pickup");
  // Late wins, like the website (core loadLook): a late load with its location off is under both.
  if (loadLook(l, now) === "late") out.push("late");
  if (locationOff(l)) out.push("off");
  // Due by now and the driver has not said yes: "Waiting for driver"; due later: "Not started" (core load-list).
  if (l.status === "invited") out.push(isWaitingForDriver(l, now) ? "waiting" : "later");
  return out;
}

export function countBroker(loads: LoadSummary[]): Record<BrokerFilter, number> {
  const counts = Object.fromEntries(BROKER_FILTERS.map((f) => [f.key, 0])) as Record<BrokerFilter, number>;
  for (const l of loads) for (const c of brokerChipsOf(l)) counts[c]++;
  return counts;
}

/* ---------- Time window (inside the search box) ---------- */

export type LoadWindow = "week" | "today" | "any";
export const LOAD_WINDOWS: { key: LoadWindow; label: string }[] = [
  { key: "week", label: "This week" },
  { key: "today", label: "Today" },
  { key: "any", label: "All time" }
];

/** [start, end) of today or of this week (Monday to Sunday) in the company's time zone; null for All time. */
export const loadsWindow = (when: LoadWindow, timeZone: string, now = new Date()): { start: Date; end: Date } | null => loadWindow(when, timeZone, now);

/** Start of today or of this week (Monday) in the company's time zone; null for All time. */
export function windowStart(when: LoadWindow, timeZone: string, now = new Date()): Date | null {
  if (when === "any") return null;
  let day = toWallTime(now, timeZone).slice(0, 10);
  if (when === "week") {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    day = d.toISOString().slice(0, 10);
  }
  return startOfLocalDay(day, timeZone);
}

/**
 * Is the load part of the day or week (core loadInWindow, the website's rule)? Under way: always.
 * Not started: once its pickup falls in the period. Finished: when it ended in it.
 */
export function inWindow(l: Pick<LoadSummary, "status" | "endedAt" | "updatedAt" | "createdAt" | "pickup" | "startsLater">, w: { start: Date; end: Date } | null): boolean {
  return loadInWindow({ status: l.status, startsLater: l.startsLater, pickup: l.pickup, endedAt: l.endedAt ?? (isEnded(l.status) ? l.updatedAt : null), createdAt: l.createdAt }, w);
}

const matches = (l: LoadSummary, q: string): boolean => {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [l.reference, l.customerName, l.carrierName, l.driverName, l.driverPhone, l.vehicle?.name, l.pickup.name, l.pickup.address, l.delivery.name, l.delivery.address, ...(l.intermediateStops ?? []).flatMap((x) => [x.name, x.address])].some((v) => v?.toLowerCase().includes(s));
};

/** Soonest first (the website's default sort): active before finished, on the road first, nearest ETA. */
export function sortBroker(list: LoadSummary[]): LoadSummary[] {
  const road = (l: LoadSummary) => l.status === "in_transit" || l.status === "at_delivery" || l.status === "tracking";
  const etaAt = (l: LoadSummary) => (l.eta ? Date.parse(l.eta.at) : Number.MAX_SAFE_INTEGER - (isEnded(l.status) ? 0 : 1));
  return [...list].sort((a, b) => Number(isEnded(a.status)) - Number(isEnded(b.status)) || Number(road(b)) - Number(road(a)) || etaAt(a) - etaAt(b));
}

/** The loads in the window and the search (counted for the chips), and those under the chosen chip. */
export function brokerList(loads: LoadSummary[], opts: { filter: BrokerFilter; q: string; window: { start: Date; end: Date } | null; sort?: LoadSort }): { scoped: LoadSummary[]; rows: LoadSummary[]; counts: Record<BrokerFilter, number> } {
  // Archived loads sit outside the period (their chip lists them all), so opening that chip
  // never changes the other chips' counts.
  const scoped = loads.filter((l) => (l.archivedAt ? true : inWindow(l, opts.window)) && matches(l, opts.q));
  const under = scoped.filter((l) => brokerChipsOf(l).includes(opts.filter));
  const rows = !opts.sort || opts.sort === "soonest" ? sortBroker(under) : sortLoads(under, opts.sort);
  return { scoped, rows, counts: countBroker(scoped) };
}

/* ---------- Card lines ---------- */

/** "Mississauga → Montréal" and "+2 stops" (null on a two-stop load). */
export function routeLine(l: Pick<LoadSummary, "pickup" | "delivery" | "intermediateStops">): { route: string; extra: string | null } {
  const n = l.intermediateStops?.length ?? 0;
  return { route: `${stopTown(l.pickup)} → ${stopTown(l.delivery)}`, extra: n ? `+${n} stop${n === 1 ? "" : "s"}` : null };
}

/** "today 11:40 AM" or "Wed 11:40 AM", in the stop's own time zone. */
export function dayTime(iso: string, stop: Pick<LoadStop, "latitude" | "longitude" | "timeZone">, now = new Date()): string {
  const t = time(iso, stopZone(stop), now);
  return /^\d/.test(t) ? `today ${t}` : t;
}

/** The stop the ETA is for: the next extra stop, else pickup or delivery. */
const nextStop = (l: LoadSummary): LoadStop => (l.intermediateStops?.[(l.stopIndex ?? 0) - 1] as LoadStop | undefined) ?? (l.eta?.target === "pickup" || l.status === "invited" || l.status === "tracking" || l.status === "at_pickup" ? l.pickup : l.delivery);

/** "in 3 h 10 min" until a future time, null once it has passed. */
export function inText(iso: string, now: number): string | null {
  const m = Math.round((Date.parse(iso) - now) / 60_000);
  return m > 0 ? `in ${durationText(m)}` : null;
}

/**
 * The progress line, said once: "Stop 2 of 4 · ETA 4:05 PM" and its verdict "· On time" or
 * "· About 25 min late" in its colour. Not started: the pickup time and how long until it.
 * `long` (load summary, B3): the ETA with its date and zone, "Starts in 3 h" on its own line.
 */
export function progressText(l: LoadSummary, now = Date.now(), long = false): { text: string; after: { label: string; tone: ChipTone } | null } {
  const p = loadProgress(l);
  const stop = `Stop ${p.stopNumber} of ${p.stopCount}`;
  const nowD = new Date(now);
  if (l.status === "delivered") {
    const v = deliveredVerdict(l);
    return { text: `Delivered ${dayTime(deliveredAt(l), l.delivery, nowD)}`, after: !v ? null : v.late ? { label: `About ${durationText(Math.round(v.lateByMinutes))} late`, tone: "bad" } : { label: "On time", tone: "good" } };
  }
  if (l.status === "cancelled") return { text: "Cancelled", after: null };
  if (l.status === "declined") return { text: "The driver declined", after: null };
  if (l.status === "invited") {
    const at = l.pickup.appointmentAt;
    if (!at) return { text: "Not started", after: null };
    const until = inText(at, now);
    return { text: `Pickup ${long ? stopTime(l.pickup, at, "12h", false, now) : dayTime(at, l.pickup, nowD)}`, after: until ? { label: long ? `Starts ${until}` : until, tone: "quiet" } : null };
  }
  if (locationOff(l)) {
    // Late still shows (the pill says Late): "Missed 10:30 AM EST appt · 1 h ago" after the location words.
    const missedOff = missedText(l, now);
    return { text: `${stop} · no ETA, ${l.trackingMode === "vehicle" && !l.sharingStopped ? "no signal" : "location is off"}`, after: missedOff ? { label: missedOff, tone: "bad" } : null };
  }
  if (l.status === "at_pickup") return { text: `${stop} · at pickup`, after: null };
  if (l.status === "at_delivery") return { text: `${stop} · at delivery`, after: null };
  // "Missed 10:30 AM EST appt · 1 h 12 min ago": the appointment passed and the stop isn't reached.
  const missed = missedText(l, now);
  if (missed) return { text: stop, after: { label: missed, tone: "bad" } };
  if (!l.eta) return { text: stop, after: null };
  const eta = `${stop} · ETA ${long ? stopTime(nextStop(l), l.eta.at, "12h", true, now) : time(l.eta.at, stopZone(nextStop(l)), nowD)}`;
  if (l.eta.late) return { text: eta, after: { label: l.eta.lateByMinutes != null ? `About ${durationText(Math.round(l.eta.lateByMinutes))} late` : "Late", tone: "bad" } };
  return { text: eta, after: { label: "On time", tone: "good" } };
}

/** The bar's colour: late red, location off grey, delivered green, else brand blue. */
export function progressTone(l: LoadSummary): ChipTone {
  if (l.status === "delivered") return "good";
  if (loadLook(l) === "late") return "bad";
  if (locationOff(l)) return "neutral";
  return "brand";
}

/**
 * Where the load is, with what tells us: the driver's phone or the truck's tracker, "Last seen:"
 * when that stopped, the invite while it waits, the delivery address once delivered.
 * `address` is the street address of the last position when the server knows it.
 */
export function whereLine(l: LoadSummary, address: string | null, now = Date.now()): { source: "phone" | "tracker" | "phone_off" | "tracker_off" | "sent" | "delivered" | "none"; text: string; ago: string | null } {
  const ago = l.lastPosition ? agoShort(l.lastPosition.at, now) : null;
  const tracker = l.trackingMode === "vehicle";
  if (l.status === "delivered") return { source: "delivered", text: `Delivered: ${l.delivery.address}`, ago: null };
  if (isEnded(l.status)) return { source: "none", text: l.status === "cancelled" ? "This load was cancelled." : "The driver declined this load.", ago: null };
  if (l.status === "invited" && !l.lastPosition) {
    if (tracker) return { source: "tracker", text: `Starts when ${l.vehicle?.name ?? "the truck"} reports.`, ago: null };
    if (!l.driverPhone) return { source: "none", text: "No driver yet.", ago: null };
    return { source: "sent", text: `Sent to ${displayPhone(l.driverPhone)}. Waiting for the driver to accept in the app.`, ago: null };
  }
  if (!l.lastPosition) return { source: "none", text: "No position yet.", ago: null };
  const place = address ?? NO_PLACE_TEXT;
  if (locationOff(l)) return { source: tracker ? "tracker_off" : "phone_off", text: `Last seen: ${place}`, ago };
  return { source: tracker ? "tracker" : "phone", text: place, ago };
}

const agoShort = (iso: string, now: number): string => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
};

/** "Arjun Singh · Maple Leaf Carriers", one side alone, or "No driver yet". */
export function driverCarrier(l: Pick<LoadSummary, "driverName" | "carrierName">): string {
  const parts = [l.driverName, l.carrierName].map((p) => p?.trim()).filter((p): p is string => !!p);
  return parts.length ? parts.join(" · ") : "No driver yet";
}

/** The paperwork chip: "Docs 1/2", or a red "1 doc missing" once one is overdue. Null when none is asked for. */
export function docsChip(l: Pick<LoadSummary, "paperwork" | "status">): { label: string; missing: boolean } | null {
  const p = l.paperwork;
  if (!p || p.requiredCount <= 0 || l.status === "cancelled") return null;
  if (p.missing > 0) return { label: `${p.missing} doc${p.missing === 1 ? "" : "s"} missing`, missing: true };
  return { label: `Docs ${p.requiredDone}/${p.requiredCount}`, missing: false };
}

/** Two initials for the driver's round badge: "GK". */
export function initials(name: string | null | undefined): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words.length === 1 ? words[0]!.slice(0, 2) : `${words[0]![0]}${words[words.length - 1]![0]}`).toUpperCase();
}

/** "A · Brampton · left 9:48 AM" / "B · Kitchener" under the summary bar. */
export function endLabels(l: Pick<LoadDetailLike, "pickup" | "delivery" | "intermediateStops" | "events">, now = new Date()): { from: string; to: string } {
  const multi = !!l.intermediateStops?.length;
  const left = l.events.find((e) => e.type === "departed_pickup" && !e.stopIndex);
  const from = [multi ? "1" : "A", stopTown(l.pickup), left ? `left ${time(left.at, stopZone(l.pickup), now)}` : null].filter(Boolean).join(" · ");
  const to = [multi ? String((l.intermediateStops?.length ?? 0) + 2) : "B", stopTown(l.delivery)].join(" · ");
  return { from, to };
}

interface LoadDetailLike extends LoadSummary {
  events: { type: string; at: string; stopIndex?: number }[];
}

/** "Followed by the driver's phone · (416) 555-0142 · accepted 8:41 AM" or by the truck's tracker. */
export function followedLine(l: LoadSummary & { acceptedAt: string | null }, now = new Date()): string {
  if (l.trackingMode === "vehicle") return `Followed by ${l.vehicle?.name ?? "the truck"}'s tracker`;
  const parts = ["Followed by the driver's phone", l.driverPhone ? displayPhone(l.driverPhone) : null, l.acceptedAt ? `accepted ${time(l.acceptedAt, stopZone(l.pickup), now)}` : l.status === "invited" ? "not accepted yet" : null];
  return parts.filter(Boolean).join(" · ");
}

/* ---------- Map dot (B2) ---------- */

/**
 * Where a load's dot goes on the loads map: the last position (truck tracker or phone) whenever there
 * is one, so the dot sits where the card says it is (bug 22, 2026-12-10). With no position yet, a load
 * that hasn't started sits at its pickup; otherwise it has no dot. Never the delivery stop.
 */
export function loadMapPoint(l: Pick<LoadSummary, "lastPosition" | "status" | "pickup">): [number, number] | null {
  const p = l.lastPosition;
  if (p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) return [p.longitude, p.latitude];
  if (l.status === "invited") return [l.pickup.longitude, l.pickup.latitude];
  return null;
}

/**
 * The counts over the loads map (B2): every open load is counted once, under the one look its dot
 * has (core loadLook, the website's loads map rule), so the four numbers add up to the open loads.
 * Late wins over Location off; a load whose pickup time passed before the driver accepted is Late.
 */
export function countLooks(loads: LoadSummary[], now = Date.now()): Record<LoadLook, number> {
  const out: Record<LoadLook, number> = { on_time: 0, late: 0, off: 0, waiting: 0 };
  for (const l of loads) if (!isEnded(l.status)) out[loadLook(l, now)]++;
  return out;
}

/** A load's dot on the loads map takes the colour of its count pill: green, red, red, grey. */
export const LOOK_TONE: Record<LoadLook, "good" | "bad" | "neutral"> = { on_time: "good", late: "bad", off: "bad", waiting: "neutral" };

/**
 * The dashed "still to go" line on a load's own map, as [lon, lat] points (core loadRouteLines):
 * from where the truck or phone is through every stop not reached yet. Heading to the pickup it
 * goes to the pickup first. Null when there is nothing left to draw (the load ended).
 */
export function planLine(l: { status?: string; stopIndex?: number; pickup: { latitude: number; longitude: number }; delivery: { latitude: number; longitude: number }; intermediateStops?: { latitude: number; longitude: number }[] | null; lastPosition: { latitude: number; longitude: number } | null }): [number, number][] | null {
  // Older callers send no status: then the stop index alone says how far the load is.
  const status = l.status ?? ((l.stopIndex ?? 0) > 0 ? "in_transit" : "tracking");
  const { togo } = loadRouteLines({ status, stopIndex: l.stopIndex, pickup: l.pickup, delivery: l.delivery, intermediateStops: l.intermediateStops, position: l.lastPosition });
  return togo.length >= 2 ? togo : null;
}
