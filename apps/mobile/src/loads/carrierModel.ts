/**
 * Pure rules for the carrier's Driver + Load tab (canvas F3 Drivers, F2 Loads, O4, F4):
 * the filter chips with counts, the search, the "When" window, and the short lines on each card.
 * No React Native here, so it is unit-tested (carrierModel.test.ts).
 */
import { isWaitingForDriver } from "@rio-gps/core/load-list";
import { driverWork } from "@rio-gps/core/loads";
import { LOAD_SORTS, LOAD_SORT_WORDS, loadInWindow, loadWindow, sortLoads, type LoadSort } from "@rio-gps/core/load-list";
import { NO_PLACE_TEXT } from "@rio-gps/core/place-text";
import { etaStop, stopTime } from "@rio-gps/core/stop-time";
import { loadMeaning, type ChipTone, type Meaning } from "../components/chipMeaning";
import { agoText, deliveredAt, deliveredVerdict, driverState, isEnded, licenceDays, missedText, stopTown, type DriverItem, type LoadSummary } from "./model";
import { durationText } from "../trips/model";

/* ---------- Drivers (F3) ---------- */

export type DriverFilter = "all" | "on_load" | "driving" | "stopped" | "no_load" | "off" | "waiting" | "licence";

export interface ChipOption<K extends string> {
  key: K;
  label: string;
  /** Undefined while the list is loading: the chip shows no number. */
  count?: number;
  meaning: Meaning;
  tone?: ChipTone;
}

/** True when the licence has expired or ends within 30 days. */
export function licenceDue(d: Pick<DriverItem, "licenseExpiresOn">, now = new Date()): boolean {
  const days = licenceDays(d.licenseExpiresOn, now);
  return days !== null && days <= 30;
}

/**
 * The load a driver is on, for the Drivers list: only one the driver accepted (or that follows the
 * truck) and is not finished. A load still "Waiting for driver" is a request, not the driver's load,
 * so Drivers and Loads agree (bug 17, 2026-12-10). Works with older servers that sent it as `load`.
 */
export function currentLoad(d: Pick<DriverItem, "load">): LoadSummary | null {
  const l = d.load;
  return l && !isEnded(l.status) && l.status !== "invited" ? l : null;
}

/** A load sent to the driver and not accepted yet: "Request sent · PO-4470". */
export function pendingRequest(d: Pick<DriverItem, "load" | "request">): { id: string; reference: string; sentAt: string | null } | null {
  if (d.request) return d.request;
  return d.load && d.load.status === "invited" ? { id: d.load.id, reference: d.load.reference, sentAt: null } : null;
}

/**
 * The Change driver row's second line: "Truck 101 · on PO-4461", "No truck · Request sent · PO-4462"
 * (a load not accepted yet is a request, like the Drivers list), "Truck 102 · free now".
 */
export function changeDriverLine(d: Pick<DriverItem, "load" | "request" | "vehicle">): { free: boolean; text: string } {
  const w = driverWork(currentLoad(d), pendingRequest(d));
  return { free: w.state === "free", text: `${d.vehicle?.name ?? "No truck"} · ${w.text}` };
}

function driverMatches(d: DriverItem, key: DriverFilter, now: number): boolean {
  if (key === "all") return true;
  if (key === "on_load") return !!currentLoad(d);
  if (key === "no_load") return d.link.state !== "pending" && !currentLoad(d) && !pendingRequest(d);
  if (key === "licence") return licenceDue(d, new Date(now));
  const st = driverState(d, now).key;
  if (key === "driving") return st === "driving";
  if (key === "stopped") return st === "stopped";
  if (key === "off") return st === "no_signal" || st === "location_off";
  return st === "pending" || st === "signed_out";
}

const DRIVER_CHIPS: { key: DriverFilter; label: string; meaning: Meaning; tone?: ChipTone }[] = [
  { key: "all", label: "All", meaning: "all" },
  // Who is busy and who can take a load: what a dispatcher looks for first (canvas N10).
  { key: "on_load", label: "On a load", meaning: "driving", tone: "good" },
  { key: "no_load", label: "Free", meaning: "no_load", tone: "brand" },
  { key: "driving", label: "Driving", meaning: "driving" },
  { key: "stopped", label: "Stopped", meaning: "stopped" },
  { key: "off", label: "No signal or location off", meaning: "no_signal" },
  { key: "waiting", label: "Waiting for app", meaning: "waiting" },
  { key: "licence", label: "Licence due", meaning: "licence_due", tone: "bad" }
];

/** The F3 filter chips with how many drivers each would show; no counts until the list has loaded (never "All 0"). */
export function driverChips(drivers: DriverItem[] | null | undefined, now = Date.now()): ChipOption<DriverFilter>[] {
  return DRIVER_CHIPS.map((c) => ({ ...c, count: drivers ? drivers.filter((d) => driverMatches(d, c.key, now)).length : undefined }));
}

/** The word beside a driver's name: "On PO-4460" with their load, "Free" when they can take one, nothing while a request waits. */
export function loadTag(d: Pick<DriverItem, "load" | "request" | "link">): { label: string; tone: ChipTone; loadId: string | null } | null {
  const load = currentLoad(d);
  if (load) return { label: `On ${load.reference}`, tone: "brand", loadId: load.id };
  if (d.link.state === "pending" || pendingRequest(d)) return null;
  return { label: "Free", tone: "quiet", loadId: null };
}

/** Drivers for a chip and a search (name, phone, truck, load #). */
export function filterDrivers(drivers: DriverItem[], key: DriverFilter, q = "", now = Date.now()): DriverItem[] {
  const s = q.trim().toLowerCase();
  const digits = s.replace(/\D/g, "");
  return drivers.filter((d) => {
    if (!driverMatches(d, key, now)) return false;
    if (!s) return true;
    if (digits.length >= 3 && d.phone?.replace(/\D/g, "").includes(digits)) return true;
    return [d.name, d.vehicle?.name, d.vehicle?.licensePlate, d.load?.reference].some((v) => v?.toLowerCase().includes(s));
  });
}

/** "Licence expires in 12 days" / "Licence expired", or null when it is fine or unknown. */
export function licencePill(expiresOn: string | null, now = new Date()): { label: string; tone: ChipTone; meaning: Meaning } | null {
  const days = licenceDays(expiresOn, now);
  if (days === null || days > 30) return null;
  if (days < 0) return { label: "Licence expired", tone: "bad", meaning: "licence_expired" };
  return { label: days === 0 ? "Licence expires today" : `Licence expires in ${days} day${days === 1 ? "" : "s"}`, tone: "warn", meaning: "licence_due" };
}

/**
 * Where the driver is now, for the card: the full address (or the town, else "Location received"; never coordinates),
 * "Last seen: …" once the position is not live, and how long ago.
 */
export function whereLine(d: Pick<DriverItem, "where" | "app" | "vehicle" | "load" | "link">, address: string | null, now = Date.now()): { text: string; ago: string; source: "tracker" | "phone" } | null {
  if (!d.where) return null;
  const key = driverState(d, now).key;
  const place = address ?? NO_PLACE_TEXT;
  const stale = key === "no_signal" || key === "location_off" || key === "signed_out";
  return { text: stale ? `Last seen: ${place}` : place, ago: agoText(d.where.at, now), source: d.where.source };
}

/* ---------- Loads (F2) ---------- */

export type CarrierLoadFilter = "all" | "heading" | "at_pickup" | "transit" | "at_delivery" | "road" | "late" | "needs_driver" | "waiting" | "later" | "delivered" | "cancelled" | "paperwork" | "archived";

const needsDriver = (l: LoadSummary) => !isEnded(l.status) && !l.driverName && !l.vehicle;

function loadMatches(l: LoadSummary, key: CarrierLoadFilter, now = Date.now()): boolean {
  // An archived load is only under "Archived" (it left the everyday list).
  if (key === "archived") return !!l.archivedAt;
  if (l.archivedAt) return false;
  switch (key) {
    case "all":
      return l.status !== "cancelled" && l.status !== "declined";
    case "heading":
      return l.status === "tracking" && !l.startsLater && !needsDriver(l);
    case "transit":
      return l.status === "in_transit";
    case "at_delivery":
      return l.status === "at_delivery";
    case "road":
      return (l.status === "tracking" || l.status === "in_transit" || l.status === "at_delivery") && !needsDriver(l);
    case "at_pickup":
      return l.status === "at_pickup";
    case "late":
      return !isEnded(l.status) && (l.late ?? Boolean(l.eta?.late));
    case "needs_driver":
      return needsDriver(l);
    // Sent to a driver who has not said yes: due by now it is "Waiting for driver", due later "Not started" (core load-list, as on the website).
    case "waiting":
      return l.status === "invited" && !needsDriver(l) && isWaitingForDriver(l, now);
    case "later":
      return l.status === "invited" && !needsDriver(l) && !isWaitingForDriver(l, now);
    case "delivered":
      return l.status === "delivered";
    case "cancelled":
      return l.status === "cancelled" || l.status === "declined";
    case "paperwork":
      return (l.paperwork?.missing ?? 0) > 0 && l.status !== "cancelled" && l.status !== "declined";
  }
}

const LOAD_CHIPS: { key: CarrierLoadFilter; label: string; meaning: Meaning; tone?: ChipTone }[] = [
  { key: "all", label: "All loads", meaning: "open" },
  { key: "heading", label: "Heading to pickup", meaning: "to_pickup" },
  { key: "at_pickup", label: "At pickup", meaning: "at_pickup" },
  { key: "transit", label: "In transit", meaning: "in_transit" },
  { key: "at_delivery", label: "At delivery", meaning: "at_delivery" },
  { key: "road", label: "On the road", meaning: "in_transit" },
  { key: "late", label: "Late", meaning: "late" },
  { key: "needs_driver", label: "Needs a driver", meaning: "needs_driver" },
  { key: "waiting", label: "Waiting for driver", meaning: "starts_later" },
  { key: "later", label: "Not started", meaning: "starts_later" },
  { key: "delivered", label: "Delivered", meaning: "delivered" },
  { key: "cancelled", label: "Cancelled", meaning: "cancelled" },
  { key: "paperwork", label: "Paperwork missing", meaning: "paperwork_missing" },
  { key: "archived", label: "Archived", meaning: "docs" }
];

/** The F2 filter chips; the plain "All loads" chip has no status colour. No counts until the list has loaded. */
export function loadChips(loads: LoadSummary[] | null | undefined): ChipOption<CarrierLoadFilter>[] {
  return LOAD_CHIPS.map((c) => ({ ...c, tone: c.key === "all" ? "quiet" : c.tone, count: loads ? loads.filter((l) => loadMatches(l, c.key)).length : undefined }));
}

export function filterCarrierLoads(loads: LoadSummary[], key: CarrierLoadFilter, q = ""): LoadSummary[] {
  const s = q.trim().toLowerCase();
  return loads.filter(
    (l) =>
      loadMatches(l, key) &&
      (!s || [l.reference, l.customerName, l.driverName, l.vehicle?.name, l.pickupNumber, l.pickup.name, l.pickup.address, l.delivery.name, l.delivery.address, ...(l.intermediateStops ?? []).flatMap((x) => [x.name, x.address])].some((v) => v?.toLowerCase().includes(s)))
  );
}

/** The "When" control inside the search box. Open loads always show; finished ones by when they ended. */
export type When = "today" | "week" | "month" | "any";
export const WHEN_OPTIONS: { value: When; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "any", label: "Any time" }
];

/** Start of today / this week (Monday) / this month in the company's time zone, as epoch ms. */
export function whenStart(when: When, now: number, timeZone: string): number {
  if (when === "any") return -Infinity;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  const sinceMidnight = (Number(get("hour")) * 3600 + Number(get("minute")) * 60 + Number(get("second"))) * 1000;
  const midnight = now - sinceMidnight - (now % 1000);
  const dayMs = 86_400_000;
  if (when === "today") return midnight;
  if (when === "week") {
    const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
    return midnight - Math.max(0, wd) * dayMs;
  }
  return midnight - (Number(get("day")) - 1) * dayMs;
}

/**
 * Today and This week follow the shared rule (core loadInWindow, same as the website): a load under
 * way always shows, a load not started shows once its pickup falls in the period, a finished one
 * when it ended in it. This month keeps open loads and the ones finished this month.
 */
export function inWhen(l: Pick<LoadSummary, "status" | "updatedAt" | "createdAt" | "endedAt" | "pickup" | "startsLater">, when: When, now: number, timeZone: string): boolean {
  if (when === "any") return true;
  if (when === "month") return !isEnded(l.status) || new Date(deliveredAt(l)).getTime() >= whenStart(when, now, timeZone);
  return loadInWindow({ status: l.status, startsLater: l.startsLater, pickup: l.pickup, endedAt: l.endedAt ?? (isEnded(l.status) ? l.updatedAt : null), createdAt: l.createdAt }, loadWindow(when, timeZone, new Date(now)));
}

/** The sort orders of the Loads list (core sortLoads: one rule for the website and the apps). */
export const LOAD_SORT_OPTIONS: { value: LoadSort; label: string }[] = LOAD_SORTS.map((value) => ({ value, label: LOAD_SORT_WORDS[value] }));
export function sortCarrierLoads(loads: LoadSummary[], sort: LoadSort): LoadSummary[] {
  return sortLoads(loads, sort);
}
export type { LoadSort };

/**
 * The line beside the progress bar: "Stop 2 of 4 · ETA 4:05 PM EST" with "On time" or "25 min late"
 * after it, "Stop 1 of 2 · at pickup", "no ETA, location is off", "Pickup Fri 8:00 AM", "Delivered 10:12 AM".
 */
export function loadLine(l: LoadSummary, now = Date.now()): { text: string; after: { label: string; tone: ChipTone } | null } {
  const count = (l.intermediateStops?.length ?? 0) + 2;
  const index = l.status === "delivered" ? count - 1 : typeof l.stopIndex === "number" ? Math.min(count - 1, Math.max(0, l.stopIndex)) : l.status === "in_transit" || l.status === "at_delivery" ? count - 1 : 0;
  const stop = `Stop ${index + 1} of ${count}`;
  if (l.status === "delivered") {
    const v = deliveredVerdict(l);
    const after = !v ? null : v.late ? { label: `${durationText(Math.round(v.lateByMinutes))} late`, tone: "bad" as const } : { label: "On time", tone: "good" as const };
    return { text: `Delivered ${stopTime(l.delivery, deliveredAt(l), "12h", true, now)}`, after };
  }
  if (l.status === "cancelled" || l.status === "declined") return { text: l.status === "cancelled" ? "Cancelled" : "Declined", after: null };
  if (l.status === "invited") {
    const at = l.pickup.appointmentAt;
    return { text: at ? `Pickup ${stopTime(l.pickup, at, "12h", false, now)}` : "Not started", after: null };
  }
  if (l.stale || l.sharingStopped) {
    // The pill says Late (core loadLook); the missed appointment still shows after the location words.
    const missedOff = missedText(l, now);
    return { text: `${stop} · no ETA, ${l.trackingMode === "vehicle" ? "no signal" : "location is off"}`, after: missedOff ? { label: missedOff, tone: "bad" } : null };
  }
  if (l.status === "at_pickup" || l.status === "at_delivery") return { text: `${stop} · at ${l.status === "at_pickup" ? "pickup" : "delivery"}`, after: null };
  // "Missed 10:30 AM EST appt · 1 h 12 min ago": the appointment passed and the stop isn't reached.
  const missed = missedText(l, now);
  if (missed) return { text: stop, after: { label: missed, tone: "bad" } };
  if (!l.eta) return { text: stop, after: null };
  const eta = `${stop} · ETA ${stopTime(etaStop(l), l.eta.at, "12h", true, now)}`;
  if (l.eta.late) return { text: eta, after: { label: l.eta.lateByMinutes != null ? `${durationText(Math.round(l.eta.lateByMinutes))} late` : "Late", tone: "bad" } };
  return { text: eta, after: l.eta.lateByMinutes != null ? { label: "On time", tone: "good" } : null };
}

/** The status pill of a load on the carrier's lists (F2): one word, its icon and colour. */
export function carrierLoadPill(l: LoadSummary, now = Date.now()): { label: string; meaning: Meaning } {
  if (needsDriver(l)) return { label: "Needs a driver", meaning: "needs_driver" };
  const m = loadMeaning(l, now);
  const label: Partial<Record<Meaning, string>> = {
    delivered: "Delivered",
    cancelled: "Cancelled",
    declined: "Declined",
    location_off: l.sharingStopped ? "Sharing stopped" : "Location off",
    no_signal: "No signal",
    waiting: l.status === "invited" ? "Waiting for driver" : "Waiting for first location",
    starts_later: "Starts later",
    late: "Late",
    at_pickup: "At pickup",
    at_delivery: "At delivery",
    to_pickup: "To pickup",
    in_transit: "In transit"
  };
  return { label: label[m] ?? "In transit", meaning: m };
}

/* ---------- Change driver / truck on a load (F4, like the website's Change driver) ---------- */

export interface ChangeDriverPlan {
  /** The PATCH /api/loads/:id body, or null when this driver can't take the load as it is. */
  patch: { driverName: string; driverPhone: string | null; trackingMode?: "vehicle" | "phone"; vehicleId?: string } | null;
  /** How the load will be followed after the change. */
  follow: "vehicle" | "phone";
  /** Plain words for the sheet: what happens, or why it can't. */
  note: string;
}

/** True when this driver already has the load (same phone, same truck on a truck load, or same name). */
export function isLoadDriver(l: Pick<LoadSummary, "driverPhone" | "driverName" | "trackingMode" | "vehicle">, d: Pick<DriverItem, "phone" | "name" | "vehicle">): boolean {
  return (!!d.phone && d.phone === l.driverPhone) || (l.trackingMode === "vehicle" && !!d.vehicle && d.vehicle.id === l.vehicle?.id) || d.name === l.driverName;
}

/**
 * What giving a load to another driver does (the website's rule): before pickup it follows the new
 * driver's truck tracker when they have one, else their phone; once under way it keeps how it is
 * followed. A truck load needs a truck; a phone load needs a mobile number.
 */
export function changeDriverPlan(l: Pick<LoadSummary, "status" | "trackingMode" | "vehicle">, d: Pick<DriverItem, "name" | "phone" | "vehicle">): ChangeDriverPlan {
  const beforePickup = l.status === "invited" || l.status === "tracking";
  const follow: "vehicle" | "phone" = beforePickup ? (d.vehicle?.deviceId ? "vehicle" : "phone") : l.trackingMode;
  const first = d.name.split(" ")[0] || d.name;
  if (follow === "vehicle" && !d.vehicle) return { patch: null, follow, note: `${first} has no truck. This load follows a truck's tracker, so pick a driver with a truck.` };
  if (follow === "phone" && !d.phone) return { patch: null, follow, note: `${first} has no mobile number. Add it on the website first.` };
  const patch: NonNullable<ChangeDriverPlan["patch"]> = { driverName: d.name, driverPhone: d.phone };
  if (follow !== l.trackingMode) patch.trackingMode = follow;
  if (follow === "vehicle" && d.vehicle) patch.vehicleId = d.vehicle.id;
  const note = follow === "vehicle" ? `${d.vehicle!.name}'s tracker follows the load from now on.` : `${first} gets the load in the RIO GPS app and taps Accept.`;
  return { patch, follow, note };
}

/** The driver page's load history: every load of the driver except the one shown above as their load now, newest first. */
export function driverLoadHistory<T extends { id: string; createdAt: string }>(loads: readonly T[] | null | undefined, currentId: string | null | undefined, limit = 20): T[] {
  return [...(loads ?? [])].filter((l) => l.id !== currentId).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, limit);
}

/**
 * The work line on a driver's row in the Drivers list (owner, 2026-12-17: the list looked cluttered
 * with whole load cards; loads live on the Loads tab). One short line: what the driver is on now.
 */
export function driverWorkLine(d: Pick<DriverItem, "load" | "request" | "link">, now = Date.now()): { text: string; tone: "brand" | "quiet" | "warn" } {
  const load = currentLoad(d);
  if (load) return { text: `On ${load.reference} · ${stopTown(load.pickup)} → ${stopTown(load.delivery)}`, tone: "brand" };
  const req = pendingRequest(d);
  if (req) return { text: `Request sent · ${req.reference}${req.sentAt ? ` · ${agoText(req.sentAt, now)}` : ""}`, tone: "warn" };
  if (d.link.state === "pending") return { text: d.link.at ? `Invite sent ${agoText(d.link.at, now)}` : "Invite sent", tone: "warn" };
  return { text: "Free for a load", tone: "quiet" };
}

/**
 * The small line at the right of a load row in the compact list (owner, 2026-12-19): one short fact
 * that answers "what about it now?" next to the status chip. "ETA 1:35 PM", "No signal",
 * "Location off", "Delivered Dec 11", "Pickup 6:58 AM", "Due 11:58 AM". Red when it is bad news.
 */
/** "5:58 AM EST" today, else just the day: "Sat, Dec 12 · 5:58 AM EST" → "Dec 12" (the row has little room). */
function shortStopTime(stop: Parameters<typeof stopTime>[0], at: string, now: number): string {
  const t = stopTime(stop, at, "12h", true, now);
  if (!t.includes("·")) return t.replace(/^Today\s*/, "");
  const day = t.split("·")[0]!.trim();
  return day.replace(/^[A-Za-z]{3},\s*/, "");
}

export function loadRowSide(l: LoadSummary, now = Date.now()): { text: string; tone: "bad" | "quiet" } {
  if (l.status === "delivered") {
    const v = deliveredVerdict(l);
    const day = new Date(deliveredAt(l)).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return { text: `Delivered ${day}`, tone: v?.late ? "bad" : "quiet" };
  }
  if (l.status === "cancelled" || l.status === "declined") return { text: l.status === "cancelled" ? "Cancelled" : "Declined", tone: "quiet" };
  if (l.status === "invited") return { text: l.pickup.appointmentAt ? `Pickup ${shortStopTime(l.pickup, l.pickup.appointmentAt, now)}` : "Not started", tone: "quiet" };
  if (l.stale || l.sharingStopped) return { text: l.trackingMode === "vehicle" || l.truckTracker ? "No signal" : "Location off", tone: "bad" };
  if (l.eta) return { text: `ETA ${shortStopTime(etaStop(l), l.eta.at, now)}`, tone: l.eta.late ? "bad" : "quiet" };
  if (missedText(l, now)) return { text: "Missed appt", tone: "bad" };
  return l.delivery.appointmentAt ? { text: `Due ${shortStopTime(l.delivery, l.delivery.appointmentAt, now)}`, tone: "quiet" } : { text: "", tone: "quiet" };
}

/**
 * A driver's loads by month for the "All loads" screen, newest first: "December 2026" …
 * The search matches the load number, customer, either town or the driver (any part, any case).
 * A load sits in the month of its pickup appointment (else when it was made).
 */
export function loadsByMonth(loads: readonly LoadSummary[], search = ""): { title: string; data: LoadSummary[] }[] {
  const q = search.trim().toLowerCase();
  const hit = (l: LoadSummary) =>
    !q || [l.reference, l.customerName, l.driverName, stopTown(l.pickup), stopTown(l.delivery), l.pickup.address, l.delivery.address].some((v) => typeof v === "string" && v.toLowerCase().includes(q));
  const when = (l: LoadSummary) => Date.parse(l.pickup.appointmentAt ?? l.createdAt);
  const out: { title: string; data: LoadSummary[] }[] = [];
  for (const l of [...loads].filter(hit).sort((a, b) => when(b) - when(a))) {
    const title = new Date(when(l)).toLocaleDateString("en-US", { month: "long", year: "numeric" });
    const last = out[out.length - 1];
    if (last && last.title === title) last.data.push(l);
    else out.push({ title, data: [l] });
  }
  return out;
}
