import { replayFrame } from "../trips/model";
import type { FleetState } from "../fleet/model";
import type { liveKind } from "./model";

/** The colour group of a Live 3D picture: one per status shown on the map. */
export const liveState = (s: FleetState | undefined): "moving" | "idle" | "stopped" | "power_cut" | "parked" | "offline" => (!s || s === "never_seen" ? "offline" : s);

/** Pick the camera-facing side of the model in the vehicle's status colour, then turn only the remaining angle. */
export function liveFrame(body: ReturnType<typeof liveKind>, heading: number, bearing: number, state?: FleetState) {
  const frame = replayFrame(heading, bearing);
  return { pin: body + "-" + liveState(state) + "-" + frame.index, rot: frame.rotation };
}

/** Only the pictures the map is drawing now: loading all of them at once would waste the phone's memory. */
export function framesInUse<T>(all: Record<string, T>, pins: Iterable<string>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const pin of pins) if (all[pin] !== undefined) out[pin] = all[pin];
  return out;
}
