import { replayFrame } from "../trips/model";
import type { liveKind } from "./model";

/** Pick the camera-facing side of the model, then turn only the remaining angle. */
export function liveFrame(body: ReturnType<typeof liveKind>, heading: number, bearing: number) {
  const frame = replayFrame(heading, bearing);
  return { pin: body + "-" + frame.index, rot: frame.rotation };
}
