import { FCFS_LABEL, FCFS_TAG, fcfsWindowText, stopTime, etaStop, viewerTime, type StopPlace } from "@rio-gps/core/stop-time";
import { appointmentStatus, appointmentWords, isAppointmentLate, type AppointmentStatus } from "@rio-gps/core/appointments";
import { deliveryPunctuality, LOAD_SIGNAL_WORDS, loadLook as coreLoadLook, loadSignalNote, loadTint, type LoadDistance, type LoadLook } from "@rio-gps/core/loads";
import { driverLastSeen, driverStatus, sinceText } from "@rio-gps/core/driver-status";
import { durationText } from "../trips/model";
/**
 * Loads for owners and brokers (web /api/loads): the shapes the server sends, and the plain words
 * the screens show for them. No React here, so it is unit-tested.
 */

export type LoadStatus = "invited" | "tracking" | "at_pickup" | "in_transit" | "at_delivery" | "delivered" | "cancelled" | "declined";

export interface LoadStop {
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  appointmentAt: string | null;
  /** Chosen on the web; null = from the address. */
  timeZone?: string | null;
  /** No appointment (first come, first served): appointmentAt is when the place opens, windowEndAt when it closes. Servers since 3.1. */
  fcfs?: boolean;
  windowEndAt?: string | null;
}

export interface LoadSummary {
  id: string;
  reference: string;
  status: LoadStatus;
  carrierName: string | null;
  customerName: string | null;
  /** The number the driver gives at the shipper (older servers leave it out). */
  pickupNumber?: string | null;
  deliveryNumber?: string | null;
  /** Pickup → delivery (older servers leave it out). */
  distance?: LoadDistance;
  cancelReason: string | null;
  routeDistanceM: number | null;
  driverName: string | null;
  driverPhone: string | null;
  /** Team load: the second driver; both are equal (servers since 3.1). */
  coDriverName?: string | null;
  coDriverPhone?: string | null;
  trackingMode: "phone" | "vehicle";
  /** Phone loads whose driver drives a truck with a RIO tracker: that truck (tracker first, phone as backup). */
  truckTracker?: string;
  vehicle: { id: string; name: string } | null;
  intermediateStops?: import("@rio-gps/core/loads").IntermediateStop[];
  stopIndex?: number;
  pickup: LoadStop;
  delivery: LoadStop;
  lastPosition: { latitude: number; longitude: number; accuracyM: number | null; speedKph: number | null; at: string } | null;
  sharingStopped: boolean;
  stale: boolean;
  eta: { target: "pickup" | "delivery"; at: string; distanceM: number; lateByMinutes: number | null; late: boolean } | null;
  hasShipperLink: boolean;
  /** `fuelCount`: the driver's fuel receipts on the load (carrier plans only; left out for brokers). */
  paperwork?: { requiredDone: number; requiredCount: number; missing: number; docs: number; fuelCount?: number };
  /** When it was delivered (or cancelled); older servers leave it out of lists. */
  endedAt?: string | null;
  /** Delivered: on time or late against the delivery appointment (server, LATE_GRACE_MINUTES); null without one. */
  delivered?: { late: boolean; lateByMinutes: number } | null;
  /** Late for the next stop, also when the position is stale (servers since 2026-12-10). */
  late?: boolean;
  /** A phone load waiting its turn: the driver is on another load (servers since 2026-12-10). */
  startsLater?: boolean;
  /** Archived: off the everyday lists, under "Archived" (servers since 3.1). */
  archivedAt?: string | null;
  /** It never started, so it can be deleted for good; any other load is archived (servers since 3.1). */
  canDelete?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** When a finished load was delivered: the server's endedAt (older servers: the last change). */
export const deliveredAt = (l: Pick<LoadSummary, "endedAt" | "updatedAt">): string => l.endedAt ?? l.updatedAt;

/** On time or late for a delivered load (null: not delivered, or no delivery appointment). */
export function deliveredVerdict(l: Pick<LoadSummary, "status" | "endedAt" | "updatedAt" | "delivered" | "delivery">): { late: boolean; lateByMinutes: number } | null {
  if (l.delivered !== undefined) return l.status === "delivered" ? l.delivered : null;
  return deliveryPunctuality(l.status, deliveredAt(l), l.delivery.appointmentAt);
}

export interface LoadEvent {
  stopIndex?: number;
  type: string;
  at: string;
  actorName: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface LoadDetail extends LoadSummary {
  notes: string | null;
  inviteSentAt: string | null;
  acceptedAt: string | null;
  endedAt: string | null;
  createdByName: string | null;
  events: LoadEvent[];
  /** [lon, lat, epoch ms], oldest first. */
  trail: [number, number, number][];
  smsAvailable: boolean;
}

export const ENDED: readonly LoadStatus[] = ["delivered", "cancelled", "declined"];
export const isEnded = (s: LoadStatus): boolean => ENDED.includes(s);

/** How a load stands, for the chip and the coloured edge of its card. */
export type Tone = "good" | "brand" | "warn" | "bad" | "neutral";
export interface LoadState {
  label: string;
  tone: Tone;
  /** Needs someone to act: location off, late, sharing stopped. */
  attention: boolean;
  /** Under a Late pill: the location problem too ("Location off"), said as a second line; else null. */
  note: string | null;
}

type ApptFields = Partial<Pick<LoadSummary, "pickup" | "delivery" | "intermediateStops" | "stopIndex">>;

/**
 * The next stop's appointment, worked out on the phone (core appointmentStatus) so it turns late the
 * minute it passes, between refreshes: on time, late (ETA past it) or missed (passed, not reached).
 */
export function loadAppointment(l: Pick<LoadSummary, "status" | "eta"> & ApptFields, now = Date.now()): AppointmentStatus | null {
  if (!l.pickup || !l.delivery) return null;
  return appointmentStatus({ status: l.status, stopIndex: l.stopIndex, pickup: l.pickup, delivery: l.delivery, intermediateStops: l.intermediateStops, eta: l.eta }, now);
}

/** Late: the ETA says so, or the appointment passed and the stop isn't reached. */
export const isLoadLate = (l: Pick<LoadSummary, "status" | "eta"> & ApptFields, now = Date.now()): boolean => Boolean(l.eta?.late) || isAppointmentLate(loadAppointment(l, now));

/** "Missed 10:30 AM EST appt · 1 h 12 min ago" when the next stop's appointment passed; else null. */
export function missedText(l: Pick<LoadSummary, "status" | "eta"> & ApptFields, now = Date.now()): string | null {
  const a = loadAppointment(l, now);
  return a?.state === "missed" && l.pickup && l.delivery ? appointmentWords({ pickup: l.pickup, delivery: l.delivery, intermediateStops: l.intermediateStops }, a, { now }) : null;
}

/**
 * The one dashboard rule (core loadLook), the same as the website's: a missed appointment or a late
 * ETA is Late even with the location off; no position yet (not stale) waits for the first location.
 */
export function loadLook(l: Pick<LoadSummary, "status" | "stale" | "sharingStopped" | "eta"> & Partial<Pick<LoadSummary, "startsLater" | "lastPosition">> & ApptFields, now = Date.now()): LoadLook {
  return coreLoadLook({
    status: l.status,
    startsLater: l.startsLater,
    stale: l.stale,
    sharingStopped: l.sharingStopped,
    // Older callers may leave the position out: then it doesn't count as missing.
    hasPosition: l.lastPosition !== null,
    late: isLoadLate(l, now),
    missed: loadAppointment(l, now)?.state === "missed"
  });
}

/**
 * The wash behind a load's card (core loadTint): one rule for the carrier's and the broker's cards,
 * the same as the website's rows, so the card's background always agrees with its status pill.
 * `needsDriver`: the carrier's "Needs a driver" (nobody is on the load yet).
 */
export function loadCardTint(l: Pick<LoadSummary, "status" | "stale" | "sharingStopped" | "eta" | "trackingMode"> & Partial<Pick<LoadSummary, "startsLater" | "lastPosition">> & ApptFields, now = Date.now(), needsDriver = false): Tone {
  return loadTint({
    status: l.status,
    startsLater: l.startsLater,
    stale: l.stale,
    sharingStopped: l.sharingStopped,
    hasPosition: l.lastPosition !== null,
    late: isLoadLate(l, now),
    missed: loadAppointment(l, now)?.state === "missed",
    trackingMode: l.trackingMode,
    needsDriver
  });
}

/** The location side said on its own ("Location off", "No signal", "Sharing stopped", "Waiting for first location"), or null. */
export function signalNote(l: Pick<LoadSummary, "status" | "stale" | "sharingStopped" | "trackingMode"> & Partial<Pick<LoadSummary, "startsLater" | "lastPosition">>): string | null {
  const n = loadSignalNote({ status: l.status, startsLater: l.startsLater, stale: l.stale, sharingStopped: l.sharingStopped, hasPosition: l.lastPosition !== null, trackingMode: l.trackingMode });
  return n ? LOAD_SIGNAL_WORDS[n] : null;
}

export function loadState(l: Pick<LoadSummary, "status" | "stale" | "sharingStopped" | "eta" | "trackingMode" | "driverName" | "vehicle"> & Partial<Pick<LoadSummary, "startsLater" | "lastPosition">> & ApptFields, now = Date.now()): LoadState {
  if (l.status === "delivered") return { label: "Delivered", tone: "neutral", attention: false, note: null };
  if (l.status === "cancelled") return { label: "Cancelled", tone: "neutral", attention: false, note: null };
  if (l.status === "declined") return { label: "Declined", tone: "bad", attention: true, note: null };
  const look = loadLook(l, now);
  const note = signalNote(l);
  // Late wins the pill, like the website (2026-12-11); a location problem is then the second line.
  if (look === "late") {
    // The appointment passed and the stop isn't reached: Late, never a green "In transit" (2026-12-10).
    if (loadAppointment(l, now)?.state === "missed" || !l.eta?.late) return { label: "Late", tone: "bad", attention: true, note };
    // How late, like the load page: "About 25 min late".
    return { label: l.eta.lateByMinutes != null ? `About ${durationText(Math.round(l.eta.lateByMinutes))} late` : "Late", tone: "bad", attention: true, note };
  }
  if (l.sharingStopped) return { label: "Sharing stopped", tone: "bad", attention: true, note: null };
  if (l.stale) return { label: l.trackingMode === "vehicle" ? "No signal" : "Location off", tone: "bad", attention: true, note: null };
  if (l.status === "invited") return { label: l.trackingMode === "phone" ? "Waiting for driver" : "Not started", tone: "warn", attention: false, note: null };
  if (look === "waiting" && note) return { label: note, tone: "warn", attention: false, note: null };
  if (l.status === "at_pickup") return { label: "At pickup", tone: "brand", attention: false, note: null };
  if (l.status === "at_delivery") return { label: "At delivery", tone: "brand", attention: false, note: null };
  if (l.status === "tracking") return { label: "To pickup", tone: "good", attention: false, note: null };
  return { label: "In transit", tone: "good", attention: false, note: null };
}

/** Short place name: the stop's name, or the start of its address. */
export const stopName = (s: Pick<LoadStop, "name" | "address">): string => s.name?.trim() || s.address.split(",")[0]!.trim();

/** The town of a stop's address: "Mississauga" from "6300 Kennedy Rd, Mississauga, ON L5T 2Z1, Canada". */
export function stopTown(s: Pick<LoadStop, "address" | "name">): string {
  const parts = s.address
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => !/^(canada|united states|usa|us|mexico|méxico)$/i.test(p));
  // The province or state ("ON", "ON L5T 2Z1", "MI 48226") comes right after the town.
  const region = parts.findIndex((p, i) => i > 0 && /^[A-Z]{2}(\s+[A-Z0-9][A-Z0-9 -]{2,8})?$/.test(p));
  if (region >= 1) return parts[region - 1]!.replace(/^\d+\s+/, "");
  if (parts.length >= 2) return parts[parts.length - 1]!.replace(/\s+[A-Z]\d[A-Z].*$/, "");
  return stopName(s);
}

/**
 * With a zone: "3:40 PM EST" today there, "Wed, Dec 9 · 3:40 PM EST" on any other day (core
 * stopTime: the zone is always named).
 */
export function time(iso: string, tz: string, now = new Date()): string {
  // Always a named zone (bugs-matrix M-2): the stop's, or the company's for times that aren't at a
  // stop. Never the phone's own clock without a label.
  return stopTime({ timeZone: tz }, iso, "12h", true, now);
}

/** "ETA 3:40 PM", or the appointment when there is no ETA yet. */
export function etaText(l: Pick<LoadSummary, "eta" | "status" | "intermediateStops" | "stopIndex" | "pickup" | "delivery" | "updatedAt"> & { endedAt?: string | null }, _tz?: string, now = Date.now()): string {
  if (l.status === "delivered") return `Delivered ${stopTime(l.delivery, l.endedAt ?? l.updatedAt, "12h", false, now)}`;
  if (isEnded(l.status)) return "";
  const missed = missedText(l, now);
  if (missed) return missed;
  if (l.eta) return `ETA ${stopTime(etaStop(l), l.eta.at, "12h", true, now)}`;
  const next = l.intermediateStops?.[(l.stopIndex ?? 0) - 1] ?? (l.status === "invited" || l.status === "tracking" || l.status === "at_pickup" ? l.pickup : l.delivery);
  if (next.appointmentAt) return `${next === l.pickup ? "Pickup" : "Appt"} ${stopTime(next, next.appointmentAt, "12h", false, now)}`;
  return "";
}

/**
 * An appointment line for a stop: "Appt Thu, Dec 10 · 10:30 AM EST", and when the viewer's zone
 * reads differently a second line "7:30 AM PST your time" (never instead of the stop's time).
 */
export function apptWhen(prefix: string, stop: StopPlace, at: string, viewerZone?: string | null, now = Date.now()): string {
  const yours = viewerTime(stop, at, viewerZone);
  return `${prefix ? `${prefix} ` : ""}${stopTime(stop, at, "12h", false, now)}${yours ? `\n${yours}` : ""}`;
}

/**
 * When a stop expects the truck: its appointment, or for a "no appointment (FCFS)" stop its open
 * hours ("Fri, Dec 11 · open 7:00 AM – 3:00 PM EST"). Null when no time was given.
 */
export function stopExpects(prefix: string, stop: StopPlace & { appointmentAt?: string | null; fcfs?: boolean; windowEndAt?: string | null }, viewerZone?: string | null, now = Date.now()): string | null {
  if (stop.fcfs) return `${FCFS_TAG}${stop.appointmentAt ? `\n${fcfsWindowText(stop, stop.appointmentAt, stop.windowEndAt, { now })}` : ""}`;
  return stop.appointmentAt ? apptWhen(prefix, stop, stop.appointmentAt, viewerZone, now) : null;
}

export interface StopEnd {
  /** The town: "Toronto". */
  place: string;
  /** "Fri, Dec 11 · 5:25 AM EST" in the stop's own zone, the open hours of an FCFS stop, or null with no time. */
  when: string | null;
}

/** One stop's appointment for a card: always in the stop's zone, with the zone's letters. */
export function stopEndWhen(stop: StopPlace & { appointmentAt?: string | null; fcfs?: boolean; windowEndAt?: string | null }, now = Date.now()): string | null {
  if (stop.fcfs) return stop.appointmentAt ? fcfsWindowText(stop, stop.appointmentAt, stop.windowEndAt, { now }) : FCFS_LABEL;
  return stop.appointmentAt ? stopTime(stop, stop.appointmentAt, "12h", false, now) : null;
}

/**
 * The first pickup and the final delivery of a load, for the green "Pickup" and red "Delivery"
 * markers on cards: the town and the appointment under it ("Fri, Dec 11 · 5:25 AM EST").
 */
export function stopEnds(l: Pick<LoadSummary, "pickup" | "delivery">, now = Date.now()): { pickup: StopEnd; delivery: StopEnd } {
  return {
    pickup: { place: stopTown(l.pickup), when: stopEndWhen(l.pickup, now) },
    delivery: { place: stopTown(l.delivery), when: stopEndWhen(l.delivery, now) }
  };
}

/** Who moves it: "Arjun Singh · Truck 101", "Arjun · Maple Haul", or "No driver yet". */
export function whoText(l: Pick<LoadSummary, "driverName" | "vehicle" | "carrierName">, broker: boolean): string {
  const parts = [l.driverName, broker ? l.carrierName : l.vehicle?.name].filter((p): p is string => !!p && p.trim().length > 0);
  return parts.length ? parts.join(" · ") : "No driver yet";
}

export const minutesAgo = (iso: string, now = Date.now()): number => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));

export function agoText(iso: string, now = Date.now()): string {
  const m = minutesAgo(iso, now);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

/** The list filters on the Loads tab. */
export type LoadFilter = "active" | "attention" | "waiting" | "done";
export const LOAD_FILTERS: { key: LoadFilter; label: string }[] = [
  { key: "active", label: "Active" },
  { key: "attention", label: "Needs you" },
  { key: "waiting", label: "Not started" },
  { key: "done", label: "Done" }
];

export function filterLoads(loads: LoadSummary[], f: LoadFilter, q = ""): LoadSummary[] {
  const s = q.trim().toLowerCase();
  const hit = (l: LoadSummary) =>
    !s || [l.reference, l.customerName, l.carrierName, l.driverName, l.vehicle?.name, l.pickup.address, l.pickup.name, ...(l.intermediateStops ?? []).flatMap(stop => [stop.name, stop.address]), l.delivery.address, l.delivery.name].some((v) => v?.toLowerCase().includes(s));
  return loads.filter((l) => {
    if (!hit(l)) return false;
    if (f === "done") return isEnded(l.status);
    if (isEnded(l.status)) return false;
    if (f === "attention") return loadState(l).attention;
    if (f === "waiting") return l.status === "invited";
    return true;
  });
}

export function countLoads(loads: LoadSummary[]): Record<LoadFilter, number> & { onTime: number; late: number; off: number } {
  const open = loads.filter((l) => !isEnded(l.status));
  const states = open.map(loadState);
  return {
    active: open.length,
    attention: states.filter((s) => s.attention).length,
    waiting: open.filter((l) => l.status === "invited").length,
    done: loads.length - open.length,
    onTime: open.filter((l, i) => l.status !== "invited" && !states[i]!.attention).length,
    late: open.filter((l) => loadLook(l) === "late").length,
    off: open.filter((l) => l.stale || l.sharingStopped).length
  };
}

/** Delivered today (local day of the phone). */
export function deliveredToday(loads: LoadSummary[], now = new Date()): number {
  const day = now.toDateString();
  return loads.filter((l) => l.status === "delivered" && new Date(l.updatedAt).toDateString() === day).length;
}

/** Plain words for each timeline event (web load page uses the same). */
const EVENT_WORDS: Record<string, string> = {
  created: "Load created",
  invite_sent: "Invite sent",
  accepted: "Driver accepted",
  declined: "Driver declined",
  arrived_pickup: "Arrived at pickup",
  departed_pickup: "Left pickup",
  arrived_delivery: "Arrived at delivery",
  departed_delivery: "Left delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
  sharing_stopped: "Driver stopped sharing",
  sharing_resumed: "Driver resumed sharing"
};
export const eventText = (type: string): string => EVENT_WORDS[type] ?? type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/**
 * "Arrived 9:02 AM · Left 9:48 AM EST" for one stop, from the timeline, in the stop's zone (named,
 * like the "Appt … EST" next to it).
 */
export function stopTimes(events: LoadEvent[], stop: "pickup" | "delivery", tz: string, now = new Date()): string | null {
  const arrived = events.find((e) => e.type === `arrived_${stop}`);
  const left = events.find((e) => e.type === `departed_${stop}`);
  // Each time in the stop's zone, named: "Arrived 9:02 AM EST · Left 9:48 AM EST".
  const parts = [arrived ? `Arrived ${time(arrived.at, tz, now)}` : null, left ? `Left ${time(left.at, tz, now)}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** Driver list rows on the owner app (web /api/drivers). */
export interface DriverItem {
  id: string;
  name: string;
  phone: string | null;
  licenseNumber: string | null;
  licenseExpiresOn: string | null;
  status: "active" | "inactive";
  /** Set when the driver has a picture (servers since 3.1): GET drivers/{id}/photo?v={photoVersion}. */
  photoVersion?: number | null;
  vehicle: { id: string; name: string; type: string; licensePlate: string | null; deviceId: string | null; moving: boolean; speedKph: number | null; lastSeenAt: string | null; live?: { moving: boolean; at: string } | null } | null;
  link: { state: "pending" | "active" | "declined" | "left"; at: string | null };
  /** The load the driver is on: accepted, or following the truck (servers before 2026-12-10 also sent a waiting one). */
  load: LoadSummary | null;
  /** A load sent to the driver and not accepted yet (servers from 2026-12-10). */
  request?: { id: string; reference: string; sentAt: string | null } | null;
  where: { latitude: number; longitude: number; at: string; source: "tracker" | "phone"; phoneOff: boolean } | null;
  app: { state: "sharing" | "stale" | "location_off" | "signed_out" | "no_app"; speedKph?: number | null; batteryPct: number | null; charging: boolean | null; lastReportAt: string | null; locationAskedAt: string | null; canNotify: boolean };
}

/** Days until the licence expires (negative: expired), or null with no date. */
export function licenceDays(expiresOn: string | null, now = new Date()): number | null {
  if (!expiresOn) return null;
  const [y, m, d] = expiresOn.split("-").map(Number);
  if (!y || !m || !d) return null;
  const end = Date.UTC(y, m - 1, d);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((end - today) / 86_400_000);
}

export function licenceChip(expiresOn: string | null, now = new Date()): { label: string; tone: Tone } {
  const d = licenceDays(expiresOn, now);
  if (d === null) return { label: "No licence date", tone: "neutral" };
  if (d < 0) return { label: "Licence expired", tone: "bad" };
  if (d <= 30) return { label: `Licence ${d} d left`, tone: "warn" };
  return { label: "Licence OK", tone: "good" };
}

const withTail = (label: string, tail: string | null) => (tail ? `${label} · ${tail}` : label);

/** What the driver is doing, for the driver list. */
/**
 * One status per driver, the website's rule (core driverStatus): the truck's tracker while it
 * reports, otherwise the phone. Driving, Stopped (with how long), Location off, No signal (the
 * phone stopped checking in), Signed out, Waiting for app. A parked phone that still checks in is
 * Stopped, never No signal; a driver in a reporting truck is never No signal.
 */
export function driverState(d: Pick<DriverItem, "app" | "vehicle" | "load" | "link" | "where">, now = Date.now(), fmtSpeed: (kph: number) => string = (k) => `${Math.round(k)} km/h`): { label: string; tone: Tone; key: string } {
  if (d.link.state === "pending") return { label: "Waiting for app", tone: "warn", key: "pending" };
  const st = driverStatus(
    {
      appState: d.app.state,
      lastReportAt: d.app.lastReportAt,
      position: d.where?.source === "phone" ? { at: d.where.at, speedKph: d.app.speedKph ?? null } : null,
      truck: d.vehicle?.live ?? null
    },
    now
  );
  const speed = st.source === "tracker" ? d.vehicle?.speedKph : d.app.speedKph;
  const since = sinceText(st.since, now);
  const label =
    st.key === "driving" ? (speed ? `Driving · ${fmtSpeed(speed)}` : "Driving")
    : st.key === "stopped" ? (since ? `${st.label} · ${since}` : st.label)
    : st.key === "no_signal" || st.key === "location_off" ? withTail(st.label, driverLastSeen(st, d.where?.at ?? null, now))
    : st.label;
  const tone: Tone = st.key === "driving" ? "good" : st.key === "stopped" || st.key === "location_off" ? "bad" : st.key === "no_signal" ? "neutral" : "warn";
  return { label, tone, key: st.key };
}

/**
 * The free-trial reminder, only in the trial's last days (same rule as the website: quiet while
 * the trial is new, a reminder in the last `trialReminderDays`, default 5).
 */
export function trialNotice(plan: { trialEndsAt: string | null; trialReminderDays?: number } | null, now: number = Date.now()): { days: number; text: string } | null {
  const end = plan?.trialEndsAt ? Date.parse(plan.trialEndsAt) : NaN;
  if (!Number.isFinite(end) || end <= now) return null;
  const days = Math.ceil((end - now) / 86_400_000);
  if (days > (plan?.trialReminderDays ?? 5)) return null;
  return { days, text: days === 1 ? "Your free trial ends tomorrow" : `Your free trial ends in ${days} days` };
}

/**
 * True when the text jumped by a whole stop at once (pasted from a rate confirmation: site, street,
 * town, often with a ZIP), not typed letter by letter. Then the full address search runs straight
 * away, like on the website. The phone joins pasted lines with spaces in a one-line box.
 */
export function pastedStop(prev: string, next: string): boolean {
  const added = next.trim().length - prev.trim().length;
  return added >= 12 && /\d/.test(next) && /[a-z]{3}/i.test(next);
}
