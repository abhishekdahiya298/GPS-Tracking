import { describe, expect, it } from "vitest";
import { displayOverrides, fleetZoom, vehiclePixels } from "./map-display";
import { edgeRows } from "./fleet-model";

describe("live map display", () => {
  it("inherits company settings unless a valid override is present", () => {
    expect(displayOverrides(null)).toEqual({});
    expect(displayOverrides({ size: "huge", cluster: "false", labels: 1, zones: 0 })).toEqual({});
    expect(displayOverrides({ size: "Small", follow: false, nearby: true, unrelated: true })).toEqual({
      size: "Small", follow: false, nearby: true
    });
  });

  it("keeps icons compact at overview zoom and emphasizes the selection on the road", () => {
    const road = vehiclePixels("Auto", 16, true, 6);
    expect(road).toBeGreaterThan(vehiclePixels("Auto", 16, false, 6));
    expect(road).toBeGreaterThan(vehiclePixels("Auto", 6, true, 6));
    expect(road).toBe(vehiclePixels("Auto", 22, true, 6));
    expect(road).toBeGreaterThan(vehiclePixels("Small", 16, true, 6));
    expect(road).toBeLessThan(vehiclePixels("Large", 16, true, 6));
    expect(road).toBeGreaterThan(vehiclePixels("Auto", 16, true, 12));
  });

  it("keeps dense clusters until street zoom and reveals selected vehicles above it", () => {
    const dense = fleetZoom(false);
    expect(dense.clusterMaxZoom).toBeGreaterThan(fleetZoom(true).clusterMaxZoom);
    expect(dense.clusterMaxZoom + 1).toBeLessThanOrEqual(15.5);
    expect(dense.names).toBeGreaterThan(dense.icons);
    expect(fleetZoom(true).icons).toBe(0);
  });

  it("fits only the nearest shortcuts in the space above an open details card", () => {
    const vehicles = Array.from({ length: 240 }, (_, id) => ({ id, p: { y: -100 - id } }));
    const shown = edgeRows(vehicles, 66, 174);
    expect(shown.map(v => v.id)).toEqual([2, 1, 0]);
    expect(shown.map(v => v.y)).toEqual([66, 104, 142]);
  });
});
