import { expect, it } from "vitest";
import { framesInUse, liveFrame, liveState } from "./liveFrame";

it("picks the side facing the camera and turns the rest", () => {
  expect(liveFrame("car", 90, 90, "moving")).toEqual({ pin: "car-moving-0", rot: 90 });
  expect(liveFrame("truck", 91, 0, "idle")).toEqual({ pin: "truck-idle-4", rot: 1 });
  expect(liveFrame("trailer", 0, 90, "parked")).toEqual({ pin: "trailer-parked-12", rot: 90 });
  expect(liveFrame("tractor", 358, 0, "power_cut")).toEqual({ pin: "tractor-power_cut-0", rot: -2 });
});

it("colours the picture by status; unknown or never-seen vehicles are grey", () => {
  expect(liveState("stopped")).toBe("stopped");
  expect(liveState("never_seen")).toBe("offline");
  expect(liveState(undefined)).toBe("offline");
  expect(liveFrame("car", 0, 0).pin).toBe("car-offline-0");
});

it("loads only the pictures in use", () => {
  expect(framesInUse({ a: 1, b: 2, c: 3 }, ["a", "c", "missing"])).toEqual({ a: 1, c: 3 });
});
