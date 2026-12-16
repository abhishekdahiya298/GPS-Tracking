import { describe, expect, it } from "vitest";
import { loadProgress, loadRouteLines, progressLine, wholeDistance, type LoadProgressInput } from "./load-progress.js";

// Toronto → Montréal, about 504 km straight line.
const toronto = { latitude: 43.6532, longitude: -79.3832 };
const montreal = { latitude: 45.5019, longitude: -73.5674 };
const kingston = { latitude: 44.2312, longitude: -76.486 };
const ottawa = { latitude: 45.4215, longitude: -75.6972 };

const base = (over: Partial<LoadProgressInput> = {}): LoadProgressInput => ({ status: "tracking", pickup: toronto, delivery: montreal, routeDistanceM: 541_000, ...over });

describe("loadProgress, pickup → delivery", () => {
  it("starts at 0 with the whole road distance left", () => {
    const p = loadProgress(base());
    expect(p.totalM).toBe(541_000);
    expect(p.leftM).toBe(541_000);
    expect(p.doneM).toBe(0);
    expect(p.pct).toBe(0);
    expect(p.road).toBe(true);
    expect(p.stopCount).toBe(2);
    expect(p.stopNumber).toBe(1);
    expect(p.stops.map((s) => s.pct)).toEqual([0, 100]);
    expect(p.stops[0]!.current).toBe(true);
  });

  it("uses the estimate's distance to delivery, scaled to the road", () => {
    const p = loadProgress(base({ status: "in_transit", eta: { target: "delivery", distanceM: 200_000 * 1.3 } }));
    expect(p.leftM).toBeGreaterThan(200_000);
    expect(p.leftM).toBeLessThan(230_000);
    expect(p.doneM + p.leftM).toBeCloseTo(541_000, 3);
    expect(p.pct).toBeGreaterThan(55);
    expect(p.stopNumber).toBe(2);
    expect(p.stops[0]!.done).toBe(true);
  });

  it("measures from the last position when there is no estimate", () => {
    const p = loadProgress(base({ status: "in_transit", lastPosition: kingston }));
    expect(p.pct).toBeGreaterThan(30);
    expect(p.pct).toBeLessThan(60);
  });

  it("shows a sliver once under way, never past 100", () => {
    const start = loadProgress(base({ status: "in_transit", eta: { target: "delivery", distanceM: 10_000_000 } }));
    expect(start.pct).toBe(3);
    expect(start.leftM).toBe(541_000);
  });

  it("falls back to straight line × road factor without a route", () => {
    const p = loadProgress(base({ routeDistanceM: null }));
    expect(p.road).toBe(false);
    expect(p.totalM).toBeGreaterThan(600_000);
    expect(p.totalM).toBeLessThan(700_000);
  });

  it("is full when delivered", () => {
    const p = loadProgress(base({ status: "delivered" }));
    expect(p.pct).toBe(100);
    expect(p.leftM).toBe(0);
    expect(p.stops.every((s) => s.done && !s.current)).toBe(true);
    expect(p.stopNumber).toBe(2);
  });
});

describe("loadProgress, multi-stop", () => {
  const multi = (over: Partial<LoadProgressInput> = {}) =>
    loadProgress(base({ routeDistanceM: null, intermediateStops: [{ ...kingston, kind: "delivery" }, { ...ottawa, kind: "pickup" }], ...over }));

  it("places stops along the bar by leg length", () => {
    const p = multi();
    expect(p.stopCount).toBe(4);
    expect(p.stops.map((s) => s.kind)).toEqual(["pickup", "delivery", "pickup", "delivery"]);
    expect(p.stops[0]!.pct).toBe(0);
    expect(p.stops[3]!.pct).toBeCloseTo(100, 6);
    expect(p.stops[1]!.pct).toBeGreaterThan(30);
    expect(p.stops[1]!.pct).toBeLessThan(p.stops[2]!.pct);
  });

  it("counts done to the next stop with the estimate", () => {
    const p = multi({ status: "in_transit", stopIndex: 2, eta: { target: "delivery", distanceM: 10_000 } });
    expect(p.stopNumber).toBe(3);
    expect(p.stops[0]!.done && p.stops[1]!.done).toBe(true);
    expect(p.stops[2]!.current).toBe(true);
    expect(p.pct).toBeGreaterThan(p.stops[1]!.pct);
    expect(p.pct).toBeLessThan(p.stops[2]!.pct);
  });

  it("uses the server's total when it sent one", () => {
    const p = multi({ distance: { meters: 900_000 } });
    expect(p.totalM).toBe(900_000);
    expect(p.leftM).toBe(900_000);
  });

  it("keeps a bad stop index on the bar", () => {
    expect(multi({ stopIndex: 99 }).stopNumber).toBe(4);
    expect(multi({ stopIndex: -3 }).stopNumber).toBe(1);
  });
});

describe("progressLine", () => {
  it("reads in the company's units", () => {
    const p = loadProgress(base({ status: "in_transit", eta: { target: "delivery", distanceM: 313_000 * 1.3 * (504_000 / 541_000) } }));
    expect(progressLine(p, "metric")).toMatch(/^\d+ of 541 km done$/);
    expect(progressLine(p, "imperial")).toMatch(/ of 336 mi done$/);
  });

  it("names the stop on multi-stop loads", () => {
    const p = loadProgress(base({ intermediateStops: [{ ...kingston, kind: "delivery" }, { ...ottawa, kind: "pickup" }], stopIndex: 1, distance: { meters: 541_000 } }));
    expect(progressLine(p, "metric")).toMatch(/^Stop 2 of 4 · \d+ of 541 km done$/);
  });

  it("says delivered loads are done", () => {
    expect(progressLine(loadProgress(base({ status: "delivered" })), "metric", "delivered")).toBe("541 km done");
  });

  it("leaves out distance when there is none", () => {
    const p = loadProgress(base({ pickup: toronto, delivery: toronto, routeDistanceM: null }));
    expect(progressLine(p, "metric")).toBeNull();
  });

  it("formats whole distances with a comma", () => {
    expect(wholeDistance(1_204_400, "metric")).toBe("1,204 km");
    expect(wholeDistance(-5, "imperial")).toBe("0 mi");
  });
});

describe("loadRouteLines (the lines a map draws for a load)", () => {
  const ll = (p: { latitude: number; longitude: number }): [number, number] => [p.longitude, p.latitude];
  const brampton = { latitude: 43.7315, longitude: -79.7624 };
  const two = { pickup: toronto, delivery: montreal };
  const multi = { pickup: toronto, delivery: montreal, intermediateStops: [kingston, ottawa] };

  it("no position yet: the whole planned route, nothing driven", () => {
    expect(loadRouteLines({ ...multi, status: "invited", stopIndex: 0 })).toEqual({ driven: null, togo: [ll(toronto), ll(kingston), ll(ottawa), ll(montreal)] });
    expect(loadRouteLines({ ...two, status: "in_transit", stopIndex: 1, position: null }).togo).toEqual([ll(toronto), ll(montreal)]);
  });

  it("heading to the pickup: the line goes to the pickup first, never straight to the delivery", () => {
    expect(loadRouteLines({ ...two, status: "tracking", stopIndex: 0, position: brampton })).toEqual({ driven: null, togo: [ll(brampton), ll(toronto), ll(montreal)] });
    expect(loadRouteLines({ ...multi, status: "at_pickup", stopIndex: 0, position: toronto }).togo).toEqual([ll(toronto), ll(toronto), ll(kingston), ll(ottawa), ll(montreal)]);
  });

  it("under way: the stops left behind are driven, the rest is still to go, in route order", () => {
    expect(loadRouteLines({ ...two, status: "in_transit", stopIndex: 1, position: kingston })).toEqual({ driven: [ll(toronto), ll(kingston)], togo: [ll(kingston), ll(montreal)] });
    const pos = { latitude: 44.9, longitude: -76.0 };
    expect(loadRouteLines({ ...multi, status: "in_transit", stopIndex: 2, position: pos })).toEqual({ driven: [ll(toronto), ll(kingston), ll(pos)], togo: [ll(pos), ll(ottawa), ll(montreal)] });
    expect(loadRouteLines({ ...multi, status: "at_delivery", stopIndex: 3, position: montreal })).toEqual({ driven: [ll(toronto), ll(kingston), ll(ottawa), ll(montreal)], togo: [ll(montreal), ll(montreal)] });
  });

  it("a load past its pickup is never drawn back to it, even when no stop index was sent", () => {
    expect(loadRouteLines({ ...two, status: "in_transit", position: kingston })).toEqual({ driven: [ll(toronto), ll(kingston)], togo: [ll(kingston), ll(montreal)] });
    expect(loadRouteLines({ ...two, status: "in_transit", stopIndex: 0, position: kingston }).togo).toEqual([ll(kingston), ll(montreal)]);
    expect(loadRouteLines({ ...multi, status: "in_transit", stopIndex: 9, position: kingston }).togo).toEqual([ll(kingston), ll(montreal)]);
  });

  it("an ended load has nothing left to go", () => {
    for (const status of ["delivered", "cancelled", "declined"]) expect(loadRouteLines({ ...two, status, stopIndex: 1, position: montreal })).toEqual({ driven: null, togo: [] });
  });
});
