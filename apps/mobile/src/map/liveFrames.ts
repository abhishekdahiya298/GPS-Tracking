import { liveImages } from "./liveImages";
export { framesInUse, liveFrame, liveState } from "./liveFrame";

/** Live 3D pictures: every vehicle body in every status colour, from 16 sides ("truck-idle-3"). */
export const fleetFrames: Record<string, number> = liveImages;
