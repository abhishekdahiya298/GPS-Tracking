import { DEFAULT_OFFLINE_SECONDS } from "@rio-gps/core/freshness";
import { isVehiclePowerCut, trackerLiveState } from "@rio-gps/core/vehicle-status";

/**
 * Presentation state of a vehicle/device, shared by dashboard, map and lists.
 * Pure (no server imports) so client components can use it.
 */
/**
 * moving: travelling. idle: engine on, standing still. stopped: standing still with the
 * engine off (or no ignition signal). power_cut: the truck's power to the tracker is gone
 * (reporting on its own battery, or silent after it ran out). offline ("No signal" to users):
 * a powered truck's tracker silent past the allowance for its state (4 h 30 min parked, 15 min
 * when it was driving). The rule itself is packages/core vehicle-status.ts.
 * parked: a trailer whose tracker went silent. A trailer tracker is powered by the tractor,
 * so silence normally means it was unhooked and parked, not that something is wrong.
 */
export type FleetState = "moving" | "idle" | "stopped" | "power_cut" | "parked" | "offline" | "never_seen";

/** Vehicle types whose tracker is powered by the towing vehicle (silent = unhooked). */
export function isTowed(type: string | null | undefined) {
  return type === "trailer";
}

export const MOVING_KPH = 5;

export interface FleetStateOptions {
  /** Current time; defaults to Date.now(). */
  nowMs?: number;
  /** Silence allowed for a parked tracker (server offlineThresholdSeconds). */
  offlineSeconds?: number;
}

/**
 * A truck driving while its tracker gets no truck power (core isDrivingOnOwnBattery): the power
 * wire or fuse is off and the tracker will die on its own battery within hours.
 */
export function drivingOnOwnBattery(d: Parameters<typeof fleetState>[0], opts: FleetStateOptions = {}): boolean {
  return isVehiclePowerCut(d.powerV, isTowed(d.vehicle?.type)) && fleetState(d, opts) === "moving";
}

export function fleetState(
  d: {
    connectivity: string;
    lastSeenAt?: string | null;
    location: { speedKph: number | null; ignition: boolean | null; recordedAt?: string } | null;
    vehicle?: { type: string } | null;
    powerV?: number | null;
  },
  opts: FleetStateOptions = {}
): FleetState {
  const nowMs = opts.nowMs ?? Date.now();
  const offlineSeconds = opts.offlineSeconds ?? DEFAULT_OFFLINE_SECONDS;
  if (d.connectivity === "never_seen") return "never_seen";
  // Without lastSeenAt the server's connectivity flag decides: online counts as seen just now,
  // offline as silent long ago.
  const lastSeenAt = d.lastSeenAt ?? (d.connectivity === "online" ? new Date(nowMs) : d.connectivity === "offline" ? new Date(0).toISOString() : null);
  if (!lastSeenAt) return "never_seen";
  // One rule (core trackerLiveState): a tracker that reports without a GPS position is Stopped,
  // not No signal, the same as the live map chips and the Vehicles list.
  return trackerLiveState(
    {
      towed: isTowed(d.vehicle?.type),
      lastSeenAt,
      fix: d.location ? { recordedAt: d.location.recordedAt ?? lastSeenAt, speedKph: d.location.speedKph, ignition: d.location.ignition } : null,
      powerV: d.powerV,
      serverSilent: d.connectivity === "offline"
    },
    nowMs,
    offlineSeconds
  );
}

export const FLEET_STATE_META: Record<FleetState, { label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" | "parked"; color: string }> = {
  moving: { label: "Moving", tone: "success", color: "#0f5c2c" },
  idle: { label: "Idling", tone: "warning", color: "#8f3d06" },
  stopped: { label: "Stopped", tone: "danger", color: "#9c1818" },
  power_cut: { label: "Power cut", tone: "warning", color: "#8a5a00" },
  parked: { label: "Parked (unhooked)", tone: "parked", color: "#5a1fc0" },
  offline: { label: "No signal", tone: "neutral", color: "#6b7280" },
  never_seen: { label: "No data yet", tone: "neutral", color: "#9ca3af" }
};
