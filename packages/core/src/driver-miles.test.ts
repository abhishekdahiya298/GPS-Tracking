import { describe, expect, it } from "vitest";
import { driverMiles, milesValue, type MilesLoad } from "./driver-miles";

// Points on one meridian: 1° of latitude ≈ 111.2 km straight, × 1.3 on the road estimate.
const at = (lat: number) => ({ latitude: lat, longitude: -90 });
const load = (id: string, startAt: string, p: number, d: number, over: Partial<MilesLoad> = {}): MilesLoad => ({ id, reference: id.toUpperCase(), status: "delivered", pickup: at(p), delivery: at(d), startAt, ...over });
const range = { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z" };

describe("driverMiles", () => {
  it("counts loaded miles per load and empty miles from one delivery to the next pickup", () => {
    // A: 30→31 (road 200 km). B: picks up at 33 (2° empty), drops at 35.
    const m = driverMiles([load("b", "2026-12-05T10:00:00Z", 33, 35), load("a", "2026-12-02T10:00:00Z", 30, 31, { routeDistanceM: 200_000 })], range);
    expect(m.loads).toBe(2);
    expect(m.legs.map((l) => `${l.kind}:${l.reference}`)).toEqual(["loaded:A", "empty:B", "loaded:B"]);
    expect(m.legs[0]).toMatchObject({ meters: 200_000, estimated: false });
    expect(m.legs[1]!.fromReference).toBe("A");
    expect(Math.round(m.legs[1]!.meters / 1000)).toBe(289); // 2° × 111.2 km × 1.3
    expect(m.totalM).toBe(m.loadedM + m.emptyM);
    expect(m.emptyPct).toBe(Math.round((m.emptyM / m.totalM) * 100));
    expect(m.estimated).toBe(true);
  });

  it("starts the first empty leg at the last load before the range, and counts only loads in it", () => {
    const m = driverMiles([load("old", "2026-11-28T10:00:00Z", 30, 31), load("new", "2026-12-03T10:00:00Z", 32, 33)], range);
    expect(m.loads).toBe(1);
    expect(m.legs.map((l) => l.kind)).toEqual(["empty", "loaded"]);
    expect(m.legs[0]!.fromReference).toBe("OLD");
  });

  it("cancelled, declined and never-accepted loads count no miles and don't break the empty leg", () => {
    const m = driverMiles(
      [load("a", "2026-12-02T00:00:00Z", 30, 31), load("x", "2026-12-03T00:00:00Z", 40, 41, { status: "cancelled" }), load("y", "2026-12-03T06:00:00Z", 40, 41, { status: "invited" }), load("b", "2026-12-04T00:00:00Z", 31, 32)],
      range
    );
    expect(m.loads).toBe(2);
    expect(m.legs.find((l) => l.kind === "empty")!.fromReference).toBe("A");
    expect(m.legs.find((l) => l.kind === "empty")!.meters).toBe(0); // B picks up where A delivered
  });

  it("goes through every stop of a multi-stop load", () => {
    const m = driverMiles([load("a", "2026-12-02T00:00:00Z", 30, 30, { middle: [at(31)] })], range);
    expect(Math.round(m.loadedM / 1000)).toBe(289); // 30→31→30
  });

  it("is all zero with no loads", () => {
    expect(driverMiles([], range)).toMatchObject({ loadedM: 0, emptyM: 0, totalM: 0, loads: 0, emptyPct: 0, legs: [] });
  });
});

describe("milesValue", () => {
  it("rounds to whole miles or km", () => {
    expect(milesValue(160_934, "imperial")).toBe(100);
    expect(milesValue(160_934, "metric")).toBe(161);
  });
});
