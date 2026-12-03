import { describe, expect, it } from "vitest";
import { estimateMonthCost, mapPrice, shareOfCost } from "./map-usage";

describe("map usage prices", () => {
  it("knows the free allowances", () => {
    expect(mapPrice("google", "web_map_load")).toEqual({ freePerMonth: 10_000, centsPer1000: 700 });
    expect(mapPrice("here", "truck_route").freePerMonth).toBe(5_000);
    expect(mapPrice("osm", "address_search").centsPer1000).toBe(0);
    expect(mapPrice("google", "place_search").centsPer1000).toBe(0);
  });

  it("bills only what's over the free allowance", () => {
    const lines = estimateMonthCost([
      { provider: "google", item: "web_map_load", count: 12_000 },
      { provider: "here", item: "truck_route", count: 4_000 },
      { provider: "geoapify", item: "address_search", count: 80_000 }
    ]);
    expect(lines[0]).toMatchObject({ free: 10_000, billable: 2_000, cents: 1_400 });
    expect(lines[1]).toMatchObject({ billable: 0, cents: 0 });
    expect(lines[2]!.cents).toBe(0);
  });

  it("splits the bill by each company's share", () => {
    const lines = estimateMonthCost([{ provider: "google", item: "web_map_load", count: 20_000 }]);
    expect(lines[0]!.cents).toBe(7_000);
    expect(shareOfCost([{ provider: "google", item: "web_map_load", count: 5_000 }], lines)).toBe(1_750);
    expect(shareOfCost([{ provider: "here", item: "truck_route", count: 5 }], lines)).toBe(0);
  });
});
