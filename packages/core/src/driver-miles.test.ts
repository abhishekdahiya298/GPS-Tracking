import { describe, expect, it } from "vitest";
import { applyMileChanges, driverMiles, legLocked, milesRangeInZone, milesValue, statementTotals, typedDistanceMeters, type MileChange, type MilesLoad } from "./driver-miles";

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


describe("applyMileChanges", () => {
  const base = driverMiles([load("a", "2026-12-02T10:00:00Z", 30, 31, { routeDistanceM: 200_000 }), load("b", "2026-12-05T10:00:00Z", 33, 35)], range);
  let seq = 0;
  const ch = (over: Partial<MileChange>): MileChange => ({ id: `c${++seq}`, seq, loadId: "b", loadReference: "B", kind: "empty", fromLoadId: "a", action: "set", meters: 10_000, originalMeters: 0, reason: "r", by: "Mike", at: "2026-12-10T00:00:00Z", ...over });

  it("with no changes, totals and legs match the map distance", () => {
    const m = applyMileChanges(base, []);
    expect(m.totalM).toBe(base.totalM);
    expect(m.legs.every((l) => l.mapMeters === l.meters && !l.change && !l.removed)).toBe(true);
  });
  it("set replaces one leg's miles; the map distance stays for the statement", () => {
    const m = applyMileChanges(base, [ch({ meters: 10_000, reason: "drove from yard" })]);
    const e = m.legs.find((l) => l.kind === "empty")!;
    expect(e).toMatchObject({ meters: 10_000, removed: false, change: { reason: "drove from yard", action: "set" } });
    expect(e.mapMeters).toBe(base.legs.find((l) => l.kind === "empty")!.meters);
    expect(m.emptyM).toBe(10_000);
    expect(m.totalM).toBe(m.loadedM + 10_000);
  });
  it("remove takes a loaded leg out of miles and loads; the newest change wins; restore goes back", () => {
    const removed = applyMileChanges(base, [ch({ loadId: "a", kind: "loaded", action: "remove", meters: null })]);
    expect(removed.loads).toBe(1);
    expect(removed.loadedM).toBe(base.loadedM - 200_000);
    expect(removed.legs.find((l) => l.loadId === "a")!.removed).toBe(true);
    const back = applyMileChanges(base, [ch({ loadId: "a", kind: "loaded", action: "remove", meters: null, at: "2026-12-10T00:00:00Z" }), ch({ loadId: "a", kind: "loaded", action: "restore", meters: null, at: "2026-12-11T00:00:00Z" })]);
    expect(back.loads).toBe(2);
    expect(back.legs.find((l) => l.loadId === "a")!.change).toBeNull();
  });
  it("keeps changes whose leg is gone as stale, without applying them elsewhere", () => {
    const m = applyMileChanges(base, [ch({ loadId: "gone" })]);
    expect(m.staleChanges.map((c) => c.loadId)).toEqual(["gone"]);
    expect(m.totalM).toBe(base.totalM);
  });
  it("an empty-leg change only applies while the trip starts from the same load", () => {
    // Made when the empty miles to B came from another load: not applied, kept as stale.
    const m = applyMileChanges(base, [ch({ fromLoadId: "x" })]);
    expect(m.legs.find((l) => l.kind === "empty")!.change).toBeNull();
    expect(m.staleChanges).toHaveLength(1);
  });
  it("flags a set made when the map distance was different", () => {
    const m = applyMileChanges(base, [ch({ loadId: "a", kind: "loaded", fromLoadId: null, originalMeters: 150_000 })]);
    expect(m.legs.find((l) => l.loadId === "a")!.mapChangedSince).toBe(true);
  });
  it("orders by seq, not by time", () => {
    const m = applyMileChanges(base, [ch({ seq: 2, meters: 5_000, at: "2026-12-01T00:00:00Z" }), ch({ seq: 1, meters: 9_000, at: "2026-12-09T00:00:00Z" })]);
    expect(m.legs.find((l) => l.kind === "empty")!.meters).toBe(5_000);
  });
  it("marks legs in a closed (not reopened) period as locked", () => {
    const p = { id: "p", from: "2026-12-01T00:00:00Z", to: "2026-12-04T00:00:00Z", closedAt: "x", closedBy: null, reopenedAt: null };
    const m = applyMileChanges(base, [], [p]);
    expect(m.legs.filter((l) => l.locked).map((l) => l.loadId)).toEqual(["a"]);
    expect(legLocked("2026-12-02T00:00:00Z", [{ ...p, reopenedAt: "2026-12-12T00:00:00Z" }])).toBe(false);
  });
});

describe("statementTotals", () => {
  it("adds the rounded legs, so the total matches what a person adds up", () => {
    const legs = [{ kind: "loaded" as const, meters: 83_900, removed: false }, { kind: "empty" as const, meters: 66_800, removed: false }];
    // 52.13 + 41.51 = 93.6 → 94 if rounded at the end; legs show 52 + 42.
    expect(statementTotals(legs, "imperial")).toEqual({ loaded: 52, empty: 42, total: 94, loads: 1 });
    expect(statementTotals([{ kind: "loaded", meters: 0, removed: true }], "imperial").loads).toBe(0);
  });
});

describe("typedDistanceMeters", () => {
  it("reads whole or decimal miles and km, refuses nonsense", () => {
    expect(typedDistanceMeters("40", "imperial")).toBe(64_374);
    expect(typedDistanceMeters("1,250", "metric")).toBe(1_250_000);
    expect(typedDistanceMeters("-3", "imperial")).toBeNull();
    expect(typedDistanceMeters("abc", "imperial")).toBeNull();
    expect(typedDistanceMeters("20000", "imperial")).toBeNull();
  });
});

describe("milesRangeInZone", () => {
  // Thu Dec 17 2026, 03:00 UTC = Wed Dec 16, 19:00 in Los Angeles.
  const now = new Date("2026-12-17T03:00:00Z");
  it("uses the company's calendar, not UTC", () => {
    expect(milesRangeInZone("week", now, "America/Los_Angeles")).toEqual({ from: "2026-12-14T08:00:00.000Z", to: "2026-12-17T08:00:00.000Z" });
    expect(milesRangeInZone("month", now, "America/Toronto")).toEqual({ from: "2026-12-01T05:00:00.000Z", to: "2026-12-17T05:00:00.000Z" });
    expect(milesRangeInZone("last_month", now, "America/Toronto")).toEqual({ from: "2026-11-01T04:00:00.000Z", to: "2026-12-01T05:00:00.000Z" });
  });
});
