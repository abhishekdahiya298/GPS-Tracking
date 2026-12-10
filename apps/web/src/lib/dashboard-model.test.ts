import { describe, expect, it } from "vitest";
import { fleetMovingText, loadsSummaryText } from "./dashboard-model";

describe("dashboard header copy", () => {
  it("says how many tracked vehicles are moving, not 'on the road'", () => {
    expect(fleetMovingText(0, 12)).toBe("0 of 12 vehicles moving");
    expect(fleetMovingText(1, 1)).toBe("1 of 1 vehicle moving");
  });

  it("active loads with the Loads page's 'on the road' count", () => {
    const loads = [...Array.from({ length: 11 }, () => ({ status: "in_transit" as const })), { status: "invited" as const }];
    expect(loadsSummaryText({ active: 12, loads, counts: { attention: 0 } })).toBe("12 active loads (11 on the road)");
    expect(loadsSummaryText({ active: 1, loads: [{ status: "tracking" as const }], counts: { attention: 1 } })).toBe("1 active load (1 on the road) · 1 needs attention");
    expect(loadsSummaryText({ active: 0, loads: [], counts: { attention: 0 } })).toBe("0 active loads");
  });
});
