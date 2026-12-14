import { expect, it } from "vitest";
import { liveFrame } from "./liveFrame";

it("uses the visible side of the vehicle and keeps its nose on the reported heading", () => {
  expect(liveFrame("car", 90, 90)).toEqual({ pin: "car-0", rot: 90 });
  expect(liveFrame("truck", 91, 0)).toEqual({ pin: "truck-4", rot: 1 });
  expect(liveFrame("trailer", 0, 90)).toEqual({ pin: "trailer-12", rot: 90 });
  expect(liveFrame("tractor", 358, 0)).toEqual({ pin: "tractor-0", rot: -2 });
});
