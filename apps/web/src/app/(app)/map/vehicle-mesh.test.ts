import { describe, expect, it } from "vitest";
import { VEHICLE_TYPES } from "@/lib/schemas/vehicle";
import { vehicleMesh } from "./vehicle-mesh";

describe("live vehicle geometry", () => {
  it.each(VEHICLE_TYPES)("builds complete, lit triangles on the ground for %s", (type) => {
    const { vertices, length } = vehicleMesh(type);
    expect(vertices.length % 27).toBe(0);
    expect(vertices.every(Number.isFinite)).toBe(true);
    let floor = Infinity;
    let roof = 0;
    let painted = false;
    for (let i = 0; i < vertices.length; i += 9) {
      floor = Math.min(floor, vertices[i + 2]!);
      roof = Math.max(roof, vertices[i + 2]!);
      painted ||= vertices[i + 6] === -1;
      if (!Math.hypot(vertices[i + 3]!, vertices[i + 4]!, vertices[i + 5]!)) throw new Error("Degenerate face");
    }
    expect(floor).toBeCloseTo(0);
    expect(roof).toBeGreaterThan(1.5);
    expect(length).toBeGreaterThan(roof);
    expect(painted).toBe(true);
  });
  it("keeps a solo tractor shorter than a complete rig", () => {
    expect(vehicleMesh("semi").length).toBeLessThan(vehicleMesh("truck").length);
  });
});
