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
 * The caller handles "no tracker", "tracker switched off" and "never reported".
 */
import { DEFAULT_OFFLINE_SECONDS, DRIVING_KPH, POWER_CUT_VOLTS, isFixStale, isSilent, maxFixAgeFor } from "./freshness.js";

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

export const VEHICLE_LIVE_LABEL: Record<VehicleLiveState, string> = {
  moving: "Moving",
  idle: "Idling",
  stopped: "Stopped",
  power_cut: "Power cut",
  parked: "Parked (unhooked)",
  offline: "No signal"
};
