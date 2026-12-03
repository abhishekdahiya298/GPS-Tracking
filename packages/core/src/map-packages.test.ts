import { describe, expect, it } from "vitest";
import { addonCharges, addonsFree, DEFAULT_ORG_MAP_SETTINGS, mapAccess, orgMapSettingsOf, overCap } from "./map-packages";

const platform = { truckRouting: "all" as const, hereKey: true, googleKey: true };

describe("mapAccess", () => {
  it("gives truck routing to everyone while the platform switch is on", () => {
    expect(mapAccess(platform, null)).toMatchObject({ truckRouting: true, google: false, mapPackage: "standard" });
  });
  it("follows the company's own choice, and needs the key", () => {
    expect(mapAccess({ ...platform, truckRouting: "selected" }, DEFAULT_ORG_MAP_SETTINGS).truckRouting).toBe(false);
    expect(mapAccess({ ...platform, truckRouting: "selected" }, { ...DEFAULT_ORG_MAP_SETTINGS, truckRouting: "on" }).truckRouting).toBe(true);
    expect(mapAccess(platform, { ...DEFAULT_ORG_MAP_SETTINGS, truckRouting: "off" }).truckRouting).toBe(false);
    expect(mapAccess({ ...platform, hereKey: false }, null)).toMatchObject({ truckRouting: false, truckRoutingReason: "no_key" });
    expect(mapAccess({ ...platform, truckRouting: "off" }, { ...DEFAULT_ORG_MAP_SETTINGS, truckRouting: "on" }).truckRouting).toBe(false);
  });
  it("Google only with the package and a key", () => {
    expect(mapAccess(platform, { ...DEFAULT_ORG_MAP_SETTINGS, mapPackage: "google" }).google).toBe(true);
    expect(mapAccess({ ...platform, googleKey: false }, { ...DEFAULT_ORG_MAP_SETTINGS, mapPackage: "google" }).google).toBe(false);
  });
});

describe("orgMapSettingsOf", () => {
  it("cleans stored values", () => {
    const s = orgMapSettingsOf({ mapPackage: "bing", truckRouting: "on", freeUntil: "2027-03-31", monthlyCaps: { "here.truck_route": 500, "evil.x": 1, "google.web_map_load": -5 }, prices: { truckRoutingMonthly: 999.6, nope: 1 } });
    expect(s).toEqual({ mapPackage: "standard", truckRouting: "on", freeUntil: "2027-03-31", monthlyCaps: { "here.truck_route": 500 }, prices: { truckRoutingMonthly: 1000 } });
    expect(orgMapSettingsOf(null)).toEqual(DEFAULT_ORG_MAP_SETTINGS);
  });
});

describe("caps and charges", () => {
  const s = { ...DEFAULT_ORG_MAP_SETTINGS, monthlyCaps: { "here.truck_route": 100 }, freeUntil: "2027-01-31", prices: { truckRoutingMonthly: 1000, "here.truck_route": 300 } };
  it("caps", () => {
    expect(overCap(s, "here", "truck_route", 99)).toBe(false);
    expect(overCap(s, "here", "truck_route", 100)).toBe(true);
    expect(overCap(s, "google", "web_map_load", 1e9)).toBe(false);
  });
  it("charges nothing while free, then the fee and usage", () => {
    const access = mapAccess(platform, s);
    const usage = [{ provider: "here" as const, item: "truck_route" as const, count: 2_000 }];
    expect(addonsFree(s, "2027-01-31")).toBe(true);
    expect(addonCharges(s, access, usage, "2027-01-31")).toEqual([]);
    const feb = addonCharges(s, access, usage, "2027-02-28");
    expect(feb.map((c) => c.cents)).toEqual([1000, 600]);
    // No prices set: nothing to charge.
    expect(addonCharges(DEFAULT_ORG_MAP_SETTINGS, access, usage, "2027-02-28")).toEqual([]);
  });
});
