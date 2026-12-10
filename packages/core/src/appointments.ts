/**
 * Late and missed appointments, one rule for web, owner/broker app, driver app, alerts and pushes.
 *
 * 2026-12-10 (Rio Panjeta Trucking, load 4903116-1): the delivery appointment passed while the
 * load still read "In transit" in green, with no warning to the driver or the dispatcher. The ETA
 * only said "late" while a fresh estimate existed; a truck that stopped short of the stop, or whose
 * estimate was old, never turned late.
 *
 * - The stop the load is heading to (not reached yet) is the one that counts.
 * - Missed: now is past its appointment + LATE_GRACE_MINUTES. Shown as Late whatever the ETA says.
 * - Late: before that, the ETA is past the appointment + grace ("About 40 min late").
 * Pure: no I/O.
 */
import { isLoadEnded, LATE_GRACE_MINUTES, type IntermediateStop, type LoadStatus, type StopKind } from "./loads.js";
import { stopClockText, type StopPlace as Place } from "./stop-time.js";
import type { TimeFormat } from "./timezones.js";

type When = string | number | Date;
type StopPlace = Place & { appointmentAt?: string | Date | null };

export interface AppointmentLoad<S extends StopPlace = StopPlace> {
  status: LoadStatus;
  stopIndex?: number | null;
  pickup: S;
  delivery: S;
  intermediateStops?: readonly (S & { kind?: StopKind } | IntermediateStop)[] | null;
  /** The current estimate for the next stop, if any. */
  eta?: { at: When } | null;
}

export interface AppointmentStatus {
  /** Route index of the stop: 0 = first pickup, i = extra stop i, extras + 1 = final delivery. */
  stopIndex: number;
  kind: StopKind;
  appointmentAt: string;
  /** on_time: no sign of lateness yet; late: the ETA is past the appointment; missed: the appointment has passed. */
  state: "on_time" | "late" | "missed";
  /** Expected minutes after the appointment (missed: at least the minutes since it); null without an ETA before it passes. */
  lateByMinutes: number | null;
  /** Minutes since the appointment (missed only). */
  minutesAgo: number | null;
}

const ms = (v: When) => (v instanceof Date ? v.getTime() : typeof v === "number" ? v : Date.parse(v));

/**
 * The route index of the stop the load is heading to and hasn't reached, or null (ended, or at a
 * stop now). Two-stop loads: 0 before pickup, 1 after it.
 */
export function nextStopIndex(status: LoadStatus, stopIndex: number | null | undefined, extraCount: number): number | null {
  if (isLoadEnded(status) || status === "at_pickup" || status === "at_delivery") return null;
  if (status === "invited" || status === "tracking") return 0;
  const last = extraCount + 1;
  return Math.min(last, Math.max(1, stopIndex ?? last));
}

/** The stop at a route index with its kind. */
export function stopAtIndex<S extends StopPlace>(l: Pick<AppointmentLoad<S>, "pickup" | "delivery" | "intermediateStops">, index: number): { stop: StopPlace; kind: StopKind } | null {
  const extra = l.intermediateStops ?? [];
  if (index === 0) return { stop: l.pickup, kind: "pickup" };
  if (index === extra.length + 1) return { stop: l.delivery, kind: "delivery" };
  const s = extra[index - 1];
  return s ? { stop: s as StopPlace, kind: (s as { kind?: StopKind }).kind ?? "delivery" } : null;
}

/** Late or missed against the next stop's appointment; null when there's no next stop or it has no appointment. */
export function appointmentStatus(l: AppointmentLoad, now: When = Date.now()): AppointmentStatus | null {
  const index = nextStopIndex(l.status, l.stopIndex, l.intermediateStops?.length ?? 0);
  if (index === null) return null;
  const at = stopAtIndex(l, index);
  const appt = at?.stop.appointmentAt;
  if (!at || !appt) return null;
  const apptMs = ms(appt);
  const nowMs = ms(now);
  if (!Number.isFinite(apptMs) || !Number.isFinite(nowMs)) return null;
  const etaMs = l.eta ? ms(l.eta.at) : NaN;
  const etaLate = Number.isFinite(etaMs) ? Math.round((etaMs - apptMs) / 60_000) : null;
  const past = Math.round((nowMs - apptMs) / 60_000);
  const base = { stopIndex: index, kind: at.kind, appointmentAt: new Date(apptMs).toISOString() };
  if (past > LATE_GRACE_MINUTES) return { ...base, state: "missed", lateByMinutes: Math.max(past, etaLate ?? past), minutesAgo: past };
  if (etaLate !== null && etaLate > LATE_GRACE_MINUTES) return { ...base, state: "late", lateByMinutes: etaLate, minutesAgo: null };
  return { ...base, state: "on_time", lateByMinutes: etaLate, minutesAgo: null };
}

/** True when the load should read Late (missed, or the ETA is past the appointment). */
export const isAppointmentLate = (a: AppointmentStatus | null | undefined): boolean => a?.state === "late" || a?.state === "missed";

/** "40 min", "1 h 12 min", "3 h", "2 d 4 h". */
export function durationWords(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  }
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
}

/** "About 40 min late" (rounded to 5 minutes, at least 5). */
export function lateWords(minutes: number): string {
  const m = Math.max(5, Math.round(minutes / 5) * 5);
  return `About ${durationWords(m)} late`;
}

/**
 * The line a load shows for its appointment:
 * - missed: "Missed 10:30 AM EST appt · 1 h 12 min ago" (with the day when it wasn't today at the stop)
 * - late: "About 40 min late"
 * - on time with an ETA: "On time"; otherwise null.
 */
export function appointmentWords(l: Pick<AppointmentLoad, "pickup" | "delivery" | "intermediateStops">, a: AppointmentStatus | null | undefined, o: { format?: TimeFormat; now?: When } = {}): string | null {
  if (!a) return null;
  if (a.state === "missed") {
    const stop = stopAtIndex(l, a.stopIndex)?.stop ?? null;
    return `Missed ${stopClockText(stop, a.appointmentAt, { format: o.format, now: o.now ?? Date.now() })} appt · ${durationWords(a.minutesAgo ?? 0)} ago`;
  }
  if (a.state === "late") return lateWords(a.lateByMinutes ?? 0);
  return a.lateByMinutes !== null ? "On time" : null;
}

/**
 * The driver's one-time push when a stop runs late or its appointment passes:
 * "Delivery appointment at 10:30 AM EST — you're running about 40 min late. Call dispatch if needed."
 */
export function driverLateMessage(reference: string, stop: StopPlace | null, a: AppointmentStatus, o: { format?: TimeFormat; now?: When } = {}): { title: string; body: string } {
  const what = a.kind === "pickup" ? "Pickup" : "Delivery";
  const when = stopClockText(stop, a.appointmentAt, { format: o.format, now: o.now ?? Date.now() });
  const by = lateWords(a.lateByMinutes ?? a.minutesAgo ?? 0).replace(/^About/, "about");
  return {
    title: a.state === "missed" ? `Load ${reference}: appointment missed` : `Load ${reference}: running late`,
    body: `${what} appointment at ${when} — you're running ${by}. Call dispatch if needed.`
  };
}

/**
 * The wire ETA with the appointment rule applied: once the appointment is missed the ETA reads
 * late by at least the time since it, so apps that only look at `eta.late` (older store builds)
 * turn red too.
 */
export function etaWithAppointment<E extends { lateByMinutes: number | null; late: boolean }>(eta: E | null, a: AppointmentStatus | null): E | null {
  if (!eta || a?.state !== "missed") return eta;
  return { ...eta, late: true, lateByMinutes: Math.max(eta.lateByMinutes ?? 0, a.lateByMinutes ?? 0) };
}

/**
 * Alerts and the driver's push for a missed appointment go out only this soon after it: a load left
 * open for days (or every open load on the day this rule shipped) shouldn't page anyone about last
 * week's appointment. Screens still say Missed.
 */
export const MISSED_ALERT_MAX_MINUTES = 12 * 60;

/** Late or missed and still worth an alert (core rule for the company's alert and the driver's push). */
export function shouldAlertAppointment(a: AppointmentStatus | null | undefined): a is AppointmentStatus {
  if (!a || !isAppointmentLate(a)) return false;
  return a.state !== "missed" || (a.minutesAgo ?? 0) <= MISSED_ALERT_MAX_MINUTES;
}

/**
 * The words of a "load_late" alert from its details (web Alerts, app Alerts):
 * "Missed the delivery appointment at 10:30 AM EST · 1 h 12 min ago" or
 * "About 40 min late for the delivery appointment at 10:30 AM EST". `occurredAt` decides "today"
 * for the appointment's date. Null when the details carry no lateness.
 */
export function lateAlertWords(d: Record<string, unknown> | null | undefined, occurredAt: When, format: TimeFormat = "12h"): string | null {
  if (!d) return null;
  const target = typeof d.target === "string" ? d.target : null;
  const appt = typeof d.appointmentAt === "string" ? d.appointmentAt : null;
  const zone = typeof d.timeZone === "string" ? d.timeZone : null;
  const clock = appt && zone ? stopClockText({ timeZone: zone }, appt, { format, now: occurredAt }) : null;
  const what = `${target ? `the ${target}` : "the"} appointment${clock ? ` at ${clock}` : ""}`;
  if (d.missed === true && typeof d.minutesAgo === "number") return `Missed ${what} · ${durationWords(d.minutesAgo)} ago`;
  if (typeof d.lateByMinutes === "number") return `${lateWords(d.lateByMinutes)} for ${what}`;
  return null;
}
