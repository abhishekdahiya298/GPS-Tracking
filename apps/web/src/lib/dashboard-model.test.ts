import { describe, expect, it } from "vitest";
import { fleetMovingText, loadsSummaryText, tripsSinceText } from "./dashboard-model";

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

describe("tripsSinceText (U-6: screen-reader line under recent trips)", () => {
  const from = new Date("2026-12-09T21:04:45.273Z");

  it("reads the start of the 24-hour window in the company zone and clock, never an ISO timestamp", () => {
    expect(tripsSinceText(from, "America/Toronto")).toBe("Trips in the last 24 hours, since Dec 9, 4:04 PM EST");
    expect(tripsSinceText(from, "America/Toronto", "24h")).toBe("Trips in the last 24 hours, since Dec 9, 16:04 EST");
    expect(tripsSinceText(from.toISOString(), "America/Chicago")).toBe("Trips in the last 24 hours, since Dec 9, 3:04 PM CST");
  });

  it("follows the company zone, not the server's", () => {
    const text = tripsSinceText(from, "Asia/Kolkata");
    expect(text).toContain("Dec 10, 2:34 AM");
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
});
