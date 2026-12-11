/**
 * One live status for a vehicle with a GPS tracker, the same rule on every screen (Vehicles
 * list, vehicle page, dashboard, live map, phone app):
 *
 * - moving: last fix at 5 km/h or more, and still fresh
 * - idle: standing still with the ignition on
 * - stopped: standing still, ignition off (also: reporting, but the driving fix is old)
 * - power_cut: the truck's power to the tracker is gone (battery flat or switched off, wire
 *   loose). Shown while the tracker still reports on its own battery, and kept after it falls
 *   silent, because that silence is explained: it ran out of power. Never for trailers.
 * - parked: a trailer whose tracker went silent (unhooked: its power comes from the tractor)
 * - offline ("No signal"): a truck whose tracker stopped reporting while it still had truck
 *   power: a dead zone, or a tracker or SIM fault. The only status that means "we don't know".
 *
 * The caller handles "no tracker", "tracker switched off" and "never reported". A vehicle
 * followed by a driver's phone uses phoneVehicleState below, not these rules.
 */
import { DRIVER_FRESH_MS, DRIVER_MOVING_KPH } from "./driver-status.js";
import { DEFAULT_OFFLINE_SECONDS, DRIVING_KPH, POWER_CUT_VOLTS, fixAgeSeconds, isFixStale, isSilent, maxFixAgeFor } from "./freshness.js";

export type VehicleLiveState = "moving" | "idle" | "stopped" | "power_cut" | "parked" | "offline";

export interface VehicleLiveInput {
  /** Trailers: powered by the towing vehicle, so no power is normal for them. */
  towed: boolean;
  /** Last time the tracker reported anything (with or without a position). */
  lastSeenAt: string | Date;
  /** Newest position. */
  fix: { recordedAt: string | Date; speedKph: number | null; ignition: boolean | null } | null;
  /** Vehicle (external) voltage on the newest record, when the tracker reports it. */
  powerV?: number | null;
}

/** True when a truck's own power to the tracker is cut (never for trailers). */
export function isVehiclePowerCut(powerV: number | null | undefined, towed: boolean): boolean {
  return !towed && typeof powerV === "number" && Number.isFinite(powerV) && powerV < POWER_CUT_VOLTS;
}

/**
 * A truck's tracker that reports while driving but gets no power from the truck (under 8 V).
 * The engine is running, so the truck battery is not the cause: the tracker's power wire or
 * fuse is not connected. It runs on its own battery and goes silent within hours (TRUCK-08 and
 * TRUCK-15, Dec 2026: 211 and 213 driving reports at 0 V, then silent while the truck kept
 * driving). The status stays "Moving"; this is the warning to fix the wiring before it dies.
 */
export function isDrivingOnOwnBattery(d: VehicleLiveInput, nowMs: number, offlineSeconds: number = DEFAULT_OFFLINE_SECONDS): boolean {
  return isVehiclePowerCut(d.powerV, d.towed) && vehicleLiveState(d, nowMs, offlineSeconds) === "moving";
}

export function vehicleLiveState(d: VehicleLiveInput, nowMs: number, offlineSeconds: number = DEFAULT_OFFLINE_SECONDS): VehicleLiveState {
  const cut = isVehiclePowerCut(d.powerV, d.towed);
  if (isSilent(d.lastSeenAt, d.fix, nowMs, offlineSeconds)) return d.towed ? "parked" : cut ? "power_cut" : "offline";
  const speed = d.fix?.speedKph ?? 0;
  if (speed >= DRIVING_KPH) {
    // Reporting, but the driving fix is old (stored records uploading, or no GPS): never "Moving" from history.
    return d.fix && isFixStale(d.fix.recordedAt, nowMs, maxFixAgeFor(d.fix, offlineSeconds)) ? "stopped" : "moving";
  }
  if (cut) return "power_cut";
  return d.fix?.ignition === true ? "idle" : "stopped";
}

/**
 * The status of one GPS tracker as every screen shows it (dashboard tiles, donut and map chips,
 * Vehicles list SQL, live map, phone app): vehicleLiveState, plus "never_seen" for a tracker that
 * has not reported yet. A tracker that reports but has no GPS position yet is NOT "No signal":
 * it is reporting, so it is Stopped (or Power cut), like the Vehicles list. Until 2026-12-10 the
 * dashboard tiles counted it as No signal while the map chips counted it as Stopped.
 *
 * `serverSilent`: the server's own connectivity flag said "not reporting" (its threshold can be
 * longer than the caller's); a live state then becomes the silent one.
 */
export function trackerLiveState(
  d: { towed: boolean; lastSeenAt: string | Date | null | undefined; fix: VehicleLiveInput["fix"]; powerV?: number | null; serverSilent?: boolean },
  nowMs: number,
  offlineSeconds: number = DEFAULT_OFFLINE_SECONDS
): VehicleLiveState | "never_seen" {
  if (!d.lastSeenAt) return "never_seen";
  const state = vehicleLiveState({ towed: d.towed, lastSeenAt: d.lastSeenAt, fix: d.fix, powerV: d.powerV }, nowMs, offlineSeconds);
  if (d.serverSilent && (state === "moving" || state === "idle" || state === "stopped")) return d.towed ? "parked" : isVehiclePowerCut(d.powerV, d.towed) ? "power_cut" : "offline";
  return state;
}

/** A phone that hasn't checked in for this long is "No signal" (the Drivers page uses the same 30 minutes). */
export const PHONE_SILENT_SECONDS = 30 * 60;

/**
 * A vehicle followed by its driver's phone instead of a tracker. The tracker rules don't fit a
 * phone: it reports irregularly, saves battery when parked (checks in without a new position)
 * and has no ignition or vehicle voltage. Same rule as the Drivers page (driver-status.ts):
 * moving = a position from the last 10 minutes at 5 km/h or more; stopped = the phone still
 * checks in; offline ("No signal") = no check-in for 30 minutes.
 */
export function phoneVehicleState(d: { lastCheckInAt: string | Date; fix: { recordedAt: string | Date; speedKph: number | null } | null }, nowMs: number): "moving" | "stopped" | "offline" {
  if (fixAgeSeconds(d.lastCheckInAt, nowMs) > PHONE_SILENT_SECONDS) return "offline";
  if (d.fix && (d.fix.speedKph ?? 0) >= DRIVER_MOVING_KPH && fixAgeSeconds(d.fix.recordedAt, nowMs) * 1000 < DRIVER_FRESH_MS) return "moving";
  return "stopped";
}

export const VEHICLE_LIVE_LABEL: Record<VehicleLiveState, string> = {
  moving: "Moving",
  idle: "Idling",
  stopped: "Stopped",
  power_cut: "Power cut",
  parked: "Parked (unhooked)",
  offline: "No signal"
};

/** The five groups the dashboard tiles, donut and live map chips count by (they always sum to "all"). */
export type FleetBucket = "moving" | "idle" | "stopped" | "power_cut" | "offline";

/** Parked (unhooked) trailers count as Stopped; never-reported trackers count as No signal. */
export function fleetBucket(state: VehicleLiveState | "never_seen"): FleetBucket {
  if (state === "parked") return "stopped";
  if (state === "never_seen") return "offline";
  return state;
}

/**
 * One count for the dashboard tiles and the "Fleet live map" chips, so they always agree:
 * GPS trackers only. A driver's phone is a driver (Drivers page rule), not a vehicle.
 */
export function countFleet(items: readonly { kind?: string | null; state: VehicleLiveState | "never_seen" }[]): Record<FleetBucket | "all", number> {
  const out: Record<FleetBucket | "all", number> = { all: 0, moving: 0, idle: 0, stopped: 0, power_cut: 0, offline: 0 };
  for (const i of items) {
    if (i.kind === "phone") continue;
    out.all++;
    out[fleetBucket(i.state)]++;
  }
  return out;
}
