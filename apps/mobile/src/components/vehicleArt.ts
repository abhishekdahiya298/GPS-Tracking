import type { FleetState } from "../fleet/model";

/** Which colour of the 3D vehicle picture to draw: power cut and "no tracker yet" use the grey one, as on the website. */
export function vehicleArtState(state: Exclude<FleetState, "never_seen"> | undefined, showTypeArt?: boolean): "moving" | "idle" | "stopped" | "parked" | "offline" {
  if (!state) return showTypeArt ? "idle" : "offline";
  return state === "power_cut" ? "offline" : state;
}
