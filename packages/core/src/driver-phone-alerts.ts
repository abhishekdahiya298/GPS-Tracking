/**
 * When a driver's phone deserves an alert (owner's rule, 2026-12-17):
 *
 * - The truck's tracker comes first. While it reports, the phone doesn't matter: no alert.
 * - A load that follows the phone already raises its own load alerts: no second alert here.
 * - Otherwise only a driver who is working matters: moving in the last 15 minutes. A driver who is
 *   stopped or at home is left alone.
 * - Each alert can be switched off by the company; the battery mark and the silence time are theirs.
 * - The driver gets one automatic reminder ("turn location back on" / "open RIO GPS") when the
 *   company keeps that on; after that the office uses "Ask to turn on location".
 */
import type { DriverAlertType } from "./alerts.js";

export interface DriverAlertSettings {
  locationOff: boolean;
  noSignal: boolean;
  lowBattery: boolean;
  /** Battery at or below this (and not charging) is low. */
  batteryPct: number;
  /** Minutes without a check-in before No signal. */
  noSignalMinutes: number;
  /** Send the driver one automatic reminder. */
  remindDriver: boolean;
  /** Also email the team (push and the Alerts page always get it). */
  email: boolean;
}

export const DEFAULT_DRIVER_ALERT_SETTINGS: DriverAlertSettings = {
  locationOff: true,
  noSignal: true,
  lowBattery: true,
  batteryPct: 20,
  noSignalMinutes: 30,
  remindDriver: true,
  email: false
};

export const DRIVER_ALERT_LIMITS = { batteryPct: { min: 5, max: 50 }, noSignalMinutes: { min: 15, max: 240 } } as const;

/** A driver counts as working when the phone saw this speed within WORKING_WINDOW_MS. */
export const WORKING_KPH = 5;
export const WORKING_WINDOW_MS = 15 * 60_000;

export interface DriverPhoneFacts {
  /** The driver's truck tracker reports now. */
  truckLive: boolean;
  /** A load in progress follows this phone (load alerts cover it). */
  onPhoneLoad: boolean;
  /** Newest phone fix with speed >= WORKING_KPH. */
  lastMovingAt: Date | null;
}

/** Working = moving within the window before `at` (the moment the problem started). */
export function wasWorking(f: Pick<DriverPhoneFacts, "lastMovingAt">, at: Date): boolean {
  return f.lastMovingAt !== null && at.getTime() - f.lastMovingAt.getTime() <= WORKING_WINDOW_MS && f.lastMovingAt.getTime() <= at.getTime() + 60_000;
}

/** Whether `type`, which just happened at `at`, should alert the company; and whether to remind the driver. */
export function driverAlertDecision(type: DriverAlertType, s: DriverAlertSettings, f: DriverPhoneFacts, at: Date): { alert: boolean; remindDriver: boolean } {
  const on = type === "driver_location_off" ? s.locationOff : type === "driver_no_signal" ? s.noSignal : s.lowBattery;
  if (!on || f.truckLive || f.onPhoneLoad || !wasWorking(f, at)) return { alert: false, remindDriver: false };
  return { alert: true, remindDriver: s.remindDriver && type !== "driver_low_battery" };
}

export interface PhoneHealthNow {
  permission: string | null;
  locationEnabled: boolean | null;
  batteryPct: number | null;
  charging: boolean | null;
}

const locOff = (h: PhoneHealthNow) => h.permission === "off" || h.locationEnabled === false;
const lowBat = (h: PhoneHealthNow, pct: number) => h.batteryPct !== null && h.batteryPct <= pct && h.charging !== true;

/** Edge-triggered: location went off, or the battery crossed the company's mark. */
export function driverHealthChanges(prev: PhoneHealthNow | null, next: PhoneHealthNow, batteryPct: number): ("driver_location_off" | "driver_low_battery")[] {
  const out: ("driver_location_off" | "driver_low_battery")[] = [];
  if (locOff(next) && !(prev && locOff(prev))) out.push("driver_location_off");
  if (lowBat(next, batteryPct) && !(prev && lowBat(prev, batteryPct))) out.push("driver_low_battery");
  return out;
}

/** The reminder the driver's phone gets (plain words; the app opens its location help). */
export function driverReminder(type: "driver_location_off" | "driver_no_signal", company: string): { title: string; body: string } {
  return type === "driver_location_off"
    ? { title: "Turn your location back on", body: `${company} can't see your truck. Tap to turn location on for RIO GPS.` }
    : { title: "RIO GPS stopped sharing", body: `${company} can't see you. Open RIO GPS and set location to "Allow all the time".` };
}

/** Clamp and fill a saved settings value (older rows, bad input). */
export function normalizeDriverAlertSettings(v: Partial<DriverAlertSettings> | null | undefined): DriverAlertSettings {
  const d = DEFAULT_DRIVER_ALERT_SETTINGS;
  const clamp = (n: unknown, lo: number, hi: number, dflt: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt);
  const bool = (b: unknown, dflt: boolean) => (typeof b === "boolean" ? b : dflt);
  return {
    locationOff: bool(v?.locationOff, d.locationOff),
    noSignal: bool(v?.noSignal, d.noSignal),
    lowBattery: bool(v?.lowBattery, d.lowBattery),
    batteryPct: clamp(v?.batteryPct, DRIVER_ALERT_LIMITS.batteryPct.min, DRIVER_ALERT_LIMITS.batteryPct.max, d.batteryPct),
    noSignalMinutes: clamp(v?.noSignalMinutes, DRIVER_ALERT_LIMITS.noSignalMinutes.min, DRIVER_ALERT_LIMITS.noSignalMinutes.max, d.noSignalMinutes),
    remindDriver: bool(v?.remindDriver, d.remindDriver),
    email: bool(v?.email, d.email)
  };
}
