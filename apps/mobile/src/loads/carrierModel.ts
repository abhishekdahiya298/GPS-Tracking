/**
 * Pure rules for the carrier's Driver + Load tab (canvas F3 Drivers, F2 Loads, O4, F4):
 * the filter chips with counts, the search, the "When" window, and the short lines on each card.
 * No React Native here, so it is unit-tested (carrierModel.test.ts).
 */
import { etaStop, stopTime } from "@rio-gps/core/stop-time";
import { loadMeaning, type ChipTone, type Meaning } from "../components/chipMeaning";
import { agoText, deliveredAt, deliveredVerdict, driverState, isEnded, licenceDays, type DriverItem, type LoadSummary } from "./model";
import { durationText } from "../trips/model";

/* ---------- Drivers (F3) ---------- */

export type DriverFilter = "all" | "driving" | "stopped" | "no_load" | "off" | "waiting" | "licence";

export interface ChipOption<K extends string> {
  key: K;
  label: string;
  count: number;
  meaning: Meaning;
  tone?: ChipTone;
}

/** True when the licence has expired or ends within 30 days. */
export function licenceDue(d: Pick<DriverItem, "licenseExpiresOn">, now = new Date()): boolean {
  const days = licenceDays(d.licenseExpiresOn, now);
  return days !== null && days <= 30;
}

function driverMatches(d: DriverItem, key: DriverFilter, now: number): boolean {
  if (key === "all") return true;
  if (key === "no_load") return d.link.state !== "pending" && !d.load;
  if (key === "licence") return licenceDue(d, new Date(now));
  const st = driverState(d, now).key;
  if (key === "driving") return st === "driving";
  if (key === "stopped") return st === "stopped";
  if (key === "off") return st === "no_signal" || st === "location_off";
  return st === "pending" || st === "signed_out";
}

const DRIVER_CHIPS: { key: DriverFilter; label: string; meaning: Meaning; tone?: ChipTone }[] = [
  { key: "all", label: "All", meaning: "all" },
  { key: "driving", label: "Driving", meaning: "driving" },
  { key: "stopped", label: "Stopped", meaning: "stopped" },
  { key: "no_load", label: "No load", meaning: "no_load" },
  { key: "off", label: "No signal or location off", meaning: "no_signal" },
  { key: "waiting", label: "Waiting for app", meaning: "waiting" },
  { key: "licence", label: "Licence due", meaning: "licence_due", tone: "bad" }
];

/** The F3 filter chips with how many drivers each would show. */
export function driverChips(drivers: DriverItem[], now = Date.now()): ChipOption<DriverFilter>[] {
  return DRIVER_CHIPS.map((c) => ({ ...c, count: drivers.filter((d) => driverMatches(d, c.key, now)).length }));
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
 * Where the driver is now, for the card: the full address (or coordinates until it arrives),
 * "Last seen: …" once the position is not live, and how long ago.
 */
export function whereLine(d: Pick<DriverItem, "where" | "app" | "vehicle" | "load" | "link">, address: string | null, now = Date.now()): { text: string; ago: string; source: "tracker" | "phone" } | null {
  if (!d.where) return null;
  const key = driverState(d, now).key;
  const place = address ?? `${d.where.latitude.toFixed(4)}, ${d.where.longitude.toFixed(4)}`;
  const stale = key === "no_signal" || key === "location_off" || key === "signed_out";
  return { text: stale ? `Last seen: ${place}` : place, ago: agoText(d.where.at, now), source: d.where.source };
}

/* ---------- Loads (F2) ---------- */

export type CarrierLoadFilter = "all" | "road" | "at_pickup" | "needs_driver" | "later" | "delivered" | "paperwork";

const needsDriver = (l: LoadSummary) => !isEnded(l.status) && !l.driverName && !l.vehicle;

function loadMatches(l: LoadSummary, key: CarrierLoadFilter): boolean {
  switch (key) {
    case "all":
      return l.status !== "cancelled" && l.status !== "declined";
    case "road":
      return (l.status === "tracking" || l.status === "in_transit" || l.status === "at_delivery") && !needsDriver(l);
    case "at_pickup":
      return l.status === "at_pickup";
    case "needs_driver":
      return needsDriver(l);
    case "later":
      return l.status === "invited" && !needsDriver(l);
    case "delivered":
      return l.status === "delivered";
    case "paperwork":
      return (l.paperwork?.missing ?? 0) > 0 && l.status !== "cancelled" && l.status !== "declined";
  }
}

const LOAD_CHIPS: { key: CarrierLoadFilter; label: string; meaning: Meaning; tone?: ChipTone }[] = [
  { key: "all", label: "All loads", meaning: "open" },
  { key: "road", label: "On the road", meaning: "in_transit" },
  { key: "at_pickup", label: "At pickup", meaning: "at_pickup" },
  { key: "needs_driver", label: "Needs a driver", meaning: "needs_driver" },
  { key: "later", label: "Starts later", meaning: "starts_later" },
  { key: "delivered", label: "Delivered", meaning: "delivered" },
  { key: "paperwork", label: "Paperwork missing", meaning: "paperwork_missing" }
];

/** The F2 filter chips; the plain "All loads" chip has no status colour. */
export function loadChips(loads: LoadSummary[]): ChipOption<CarrierLoadFilter>[] {
  return LOAD_CHIPS.map((c) => ({ ...c, tone: c.key === "all" ? "quiet" : c.tone, count: loads.filter((l) => loadMatches(l, c.key)).length }));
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

/** Active loads always; finished ones when they were delivered (ended) in the window, like the broker list. */
export function inWhen(l: Pick<LoadSummary, "status" | "updatedAt" | "createdAt" | "endedAt">, when: When, now: number, timeZone: string): boolean {
  if (when === "any" || !isEnded(l.status)) return true;
  return new Date(deliveredAt(l)).getTime() >= whenStart(when, now, timeZone);
}

/**
 * The line beside the progress bar: "Stop 2 of 4 · ETA 4:05 PM EST" with "On time" or "25 min late"
 * after it, "Stop 1 of 2 · at pickup", "no ETA, location is off", "Pickup Fri 8:00 AM", "Delivered 10:12 AM".
 */
export function loadLine(l: LoadSummary): { text: string; after: { label: string; tone: ChipTone } | null } {
  const count = (l.intermediateStops?.length ?? 0) + 2;
  const index = l.status === "delivered" ? count - 1 : typeof l.stopIndex === "number" ? Math.min(count - 1, Math.max(0, l.stopIndex)) : l.status === "in_transit" || l.status === "at_delivery" ? count - 1 : 0;
  const stop = `Stop ${index + 1} of ${count}`;
  if (l.status === "delivered") {
    const v = deliveredVerdict(l);
    const after = !v ? null : v.late ? { label: `${durationText(Math.round(v.lateByMinutes))} late`, tone: "bad" as const } : { label: "On time", tone: "good" as const };
    return { text: `Delivered ${stopTime(l.delivery, deliveredAt(l), "12h", true)}`, after };
  }
  if (l.status === "cancelled" || l.status === "declined") return { text: l.status === "cancelled" ? "Cancelled" : "Declined", after: null };
  if (l.status === "invited") {
    const at = l.pickup.appointmentAt;
    return { text: at ? `Pickup ${stopTime(l.pickup, at)}` : "Not started", after: null };
  }
  if (l.stale || l.sharingStopped) return { text: `${stop} · no ETA, ${l.trackingMode === "vehicle" ? "no signal" : "location is off"}`, after: null };
  if (l.status === "at_pickup" || l.status === "at_delivery") return { text: `${stop} · at ${l.status === "at_pickup" ? "pickup" : "delivery"}`, after: null };
  if (!l.eta) return { text: stop, after: null };
  const eta = `${stop} · ETA ${stopTime(etaStop(l), l.eta.at, "12h", true)}`;
  if (l.eta.late) return { text: eta, after: { label: l.eta.lateByMinutes != null ? `${durationText(Math.round(l.eta.lateByMinutes))} late` : "Late", tone: "bad" } };
  return { text: eta, after: l.eta.lateByMinutes != null ? { label: "On time", tone: "good" } : null };
}

/** The status pill of a load on the carrier's lists (F2): one word, its icon and colour. */
export function carrierLoadPill(l: LoadSummary): { label: string; meaning: Meaning } {
  if (needsDriver(l)) return { label: "Needs a driver", meaning: "needs_driver" };
  const m = loadMeaning(l);
  const label: Partial<Record<Meaning, string>> = {
    delivered: "Delivered",
    cancelled: "Cancelled",
    declined: "Declined",
    location_off: l.sharingStopped ? "Sharing stopped" : "Location off",
    no_signal: "No signal",
    waiting: "Waiting for driver",
    starts_later: "Starts later",
    late: "Late",
    at_pickup: "At pickup",
    at_delivery: "At delivery",
    to_pickup: "To pickup",
    in_transit: "In transit"
  };
  return { label: label[m] ?? "In transit", meaning: m };
}
