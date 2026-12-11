import { describe, expect, it } from "vitest";
import { isCarrierPlan } from "./fuel-receipts";

describe("isCarrierPlan (fuel receipts, truck documents)", () => {
  it("carrier plans qualify", () => {
    expect(isCarrierPlan({ menu: "carrier" }, ["gps"])).toBe(true);
    expect(isCarrierPlan({ loadsInMenu: false }, [])).toBe(true);
  });
  it("full plans with fleet (GPS) qualify: RIO Complete, GPS + Loads", () => {
    expect(isCarrierPlan({ menu: "full" }, ["gps", "loads"])).toBe(true);
    expect(isCarrierPlan({}, ["gps"])).toBe(true);
  });
  it("broker plans and full plans without GPS never do", () => {
    expect(isCarrierPlan({ menu: "broker" }, ["gps", "loads"])).toBe(false);
    expect(isCarrierPlan({ menu: "full" }, ["loads"])).toBe(false);
    expect(isCarrierPlan({ menu: "full" }, null)).toBe(false);
  });
});
