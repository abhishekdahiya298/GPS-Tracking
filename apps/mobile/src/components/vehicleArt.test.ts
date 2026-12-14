import { expect, it } from "vitest";
import { vehicleArtState } from "./vehicleArt";

it("draws the vehicle's own 3D picture in every case, like the website", () => {
  expect(vehicleArtState("moving")).toBe("moving");
  expect(vehicleArtState("parked")).toBe("parked");
  // Power cut has no picture of its own: the grey one, not the old flat drawing.
  expect(vehicleArtState("power_cut")).toBe("offline");
  // No tracker yet: grey picture of its type.
  expect(vehicleArtState(undefined)).toBe("offline");
  expect(vehicleArtState(undefined, true)).toBe("idle");
});
