import { replayImages } from "../trips/replayImages";
export { liveFrame } from "./liveFrame";

export const fleetFrames: Record<string, number> = {
  ...replayImages.car, ...replayImages.tractor, ...replayImages.truck, ...replayImages.trailer
};
