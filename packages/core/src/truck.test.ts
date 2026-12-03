import { describe, expect, it } from "vitest";
import { decodeFlexPolyline, DEFAULT_TRUCK, formatHeight, formatWeight, hereTruckParams, readHereRoute, truckProfileOf } from "./truck";

describe("decodeFlexPolyline", () => {
  it("decodes HERE's reference example", () => {
    const pts = decodeFlexPolyline("BFoz5xJ67i1B1B7PzIhaxL7Y");
    expect(pts).toEqual([
      [50.10228, 8.69821],
      [50.10201, 8.69567],
      [50.10063, 8.6915],
      [50.09878, 8.68752]
    ]);
  });
  it("skips a third dimension", () => {
    expect(decodeFlexPolyline("BlBoz5xJ67i1BU1B7PUzIhaUxL7YU")).toHaveLength(4);
  });
  it("rejects garbage", () => {
    expect(() => decodeFlexPolyline("!!")).toThrow();
  });
});

describe("truck profile", () => {
  it("fills gaps from the standard truck and clamps typos", () => {
    expect(truckProfileOf(null)).toEqual(DEFAULT_TRUCK);
    const t = truckProfileOf({ heightCm: 4110, grossWeightKg: "20000", hazmat: ["flammable", "flammable", "bogus"] });
    expect(t).toMatchObject({ heightCm: 500, grossWeightKg: 20_000, hazmat: ["flammable"], axleCount: 5 });
  });
  it("formats for people", () => {
    expect(formatHeight(411, "imperial")).toBe("13 ft 6 in");
    expect(formatHeight(411, "metric")).toBe("4.11 m");
    expect(formatWeight(36_287, "imperial")).toBe("80,000 lb");
  });
  it("builds HERE parameters in cm and kg", () => {
    const p = hereTruckParams({ latitude: 43.65, longitude: -79.38 }, { latitude: 45.5, longitude: -73.55 }, { ...DEFAULT_TRUCK, hazmat: ["flammable", "corrosive"] });
    expect(p.get("transportMode")).toBe("truck");
    expect(p.get("vehicle[height]")).toBe("411");
    expect(p.get("vehicle[grossWeight]")).toBe("36287");
    expect(p.get("vehicle[shippedHazardousGoods]")).toBe("flammable,corrosive");
    expect(p.get("origin")).toBe("43.650000,-79.380000");
  });
});

describe("readHereRoute", () => {
  it("adds up sections and turns notices into plain warnings", () => {
    const r = readHereRoute({
      routes: [
        {
          sections: [
            { polyline: "BFoz5xJ67i1B1B7PzIhaxL7Y", summary: { length: 1000, duration: 90 }, notices: [{ code: "violatedVehicleRestriction", severity: "critical" }] },
            { summary: { length: 500, duration: 30 }, notices: [{ code: "x", severity: "info" }] }
          ]
        }
      ]
    })!;
    expect(r).toMatchObject({ distanceM: 1500, durationS: 120 });
    expect(r.line[0]).toEqual([8.69821, 50.10228]);
    expect(r.warnings).toHaveLength(1);
    expect(readHereRoute({ routes: [] })).toBeNull();
  });
});
