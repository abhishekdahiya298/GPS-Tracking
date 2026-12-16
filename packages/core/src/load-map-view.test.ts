import { describe, expect, it } from "vitest";
import { distanceToLineM, farFromRouteNote, guardedRouteLines, loadMapView, offRouteLimitM, OFF_ROUTE_FLOOR_M, positionOnRoute, splitAtAntimeridian } from "./load-map-view.js";

const toronto = { latitude: 43.6532, longitude: -79.3832 };
const montreal = { latitude: 45.5019, longitude: -73.5674 };
const kingston = { latitude: 44.2312, longitude: -76.486 };
const detroit = { latitude: 42.3314, longitude: -83.0458 };
const ludhiana = { latitude: 30.9, longitude: 75.85 };
const losAngeles = { latitude: 34.05, longitude: -118.24 };
const newYork = { latitude: 40.71, longitude: -74.0 };
const denver = { latitude: 39.74, longitude: -104.99 };
const miami = { latitude: 25.76, longitude: -80.19 };

describe("positionOnRoute", () => {
  it("a truck between the stops is on the route", () => {
    const r = positionOnRoute(kingston, [toronto, montreal])!;
    expect(r.onRoute).toBe(true);
    expect(r.distanceM).toBeLessThan(40_000);
  });
  it("a driver heading to the pickup from a few hours away is still on the trip", () => {
    expect(positionOnRoute(detroit, [toronto, montreal])!.onRoute).toBe(true);
  });
  it("a phone in India is not on a Toronto → Montréal trip", () => {
    const r = positionOnRoute(ludhiana, [toronto, montreal])!;
    expect(r.onRoute).toBe(false);
    expect(r.distanceM).toBeGreaterThan(10_000_000);
  });
  it("measures to the line between stops, not only to the stops", () => {
    // Denver is ~1,300 km from the nearest end of LA → New York but sits close to the line.
    expect(positionOnRoute(denver, [losAngeles, newYork])!.onRoute).toBe(true);
  });
  it("gives a long haul a wider limit, a short one the floor", () => {
    expect(offRouteLimitM([[-79.38, 43.65], [-73.57, 45.5]])).toBe(OFF_ROUTE_FLOOR_M);
    expect(offRouteLimitM([[-118.24, 34.05], [-74, 40.71]])).toBeGreaterThan(1_900_000);
    // Miami is ~1,750 km off LA → New York: inside the long haul's limit; off a short Ontario run.
    expect(positionOnRoute(miami, [losAngeles, newYork])!.onRoute).toBe(true);
    expect(positionOnRoute(miami, [toronto, montreal])!.onRoute).toBe(false);
  });
  it("is null with no usable position", () => {
    expect(positionOnRoute(null, [toronto, montreal])).toBeNull();
    expect(positionOnRoute({ latitude: NaN, longitude: 0 }, [toronto, montreal])).toBeNull();
  });
});

describe("distanceToLineM", () => {
  it("is zero-ish on the line and the corner distance past its end", () => {
    expect(distanceToLineM([-76.5, 44.6], [[-79.38, 43.65], [-73.57, 45.5]])).toBeLessThan(20_000);
    const past = distanceToLineM([-71.2, 46.8], [[-79.38, 43.65], [-73.57, 45.5]]);
    expect(past).toBeGreaterThan(200_000);
    expect(past).toBeLessThan(260_000);
  });
  it("takes the short way across the antimeridian", () => {
    expect(distanceToLineM([179.5, 0], [[-179.5, 0], [-170, 0]])).toBeLessThan(120_000);
  });
});

describe("loadMapView", () => {
  it("fits the stops and an on-route position", () => {
    const v = loadMapView({ stops: [toronto, montreal], position: kingston });
    expect(v.fit).toEqual([[toronto.longitude, toronto.latitude], [montreal.longitude, montreal.latitude], [kingston.longitude, kingston.latitude]]);
    expect(v.position?.onRoute).toBe(true);
  });
  it("keeps the fit on the route when the last position is in India", () => {
    const v = loadMapView({ stops: [toronto, montreal], position: ludhiana });
    expect(v.position?.onRoute).toBe(false);
    expect(v.fit.every(([lon]) => lon < -70 && lon > -85)).toBe(true);
  });
  it("adds the planned route's box when the route arrives", () => {
    const route: [number, number][] = [[-79.38, 43.65], [-78.0, 42.9], [-75, 45.9], [-73.57, 45.5]];
    const v = loadMapView({ stops: [toronto, montreal], route });
    expect(v.fit).toContainEqual([-79.38, 42.9]);
    expect(v.fit).toContainEqual([-73.57, 45.9]);
  });
  it("leaves far-away trail points out and breaks the line there", () => {
    const v = loadMapView({
      stops: [toronto, montreal],
      trail: [[-79.3, 43.7, 1], [-78.5, 43.9, 2], [75.85, 30.9, 3], [75.9, 30.95, 4], [-76.5, 44.2, 5], [-75.5, 44.9, 6], [75.8, 30.9, 7]]
    });
    expect(v.trail).toEqual([
      [[-79.3, 43.7], [-78.5, 43.9]],
      [[-76.5, 44.2], [-75.5, 44.9]]
    ]);
  });
  it("draws no trail from a single near point", () => {
    expect(loadMapView({ stops: [toronto, montreal], trail: [[-79.3, 43.7, 1], [75.85, 30.9, 2]] }).trail).toEqual([]);
  });
});

describe("guardedRouteLines", () => {
  const load = { status: "in_transit", pickup: toronto, delivery: montreal, stopIndex: 1 };
  it("draws driven and still-to-go through an on-route position", () => {
    const g = guardedRouteLines({ ...load, position: kingston });
    expect(g.driven).toEqual([[[toronto.longitude, toronto.latitude], [kingston.longitude, kingston.latitude]]]);
    expect(g.togo).toEqual([[[kingston.longitude, kingston.latitude], [montreal.longitude, montreal.latitude]]]);
  });
  it("draws only the planned route when the position is across the world", () => {
    const g = guardedRouteLines({ ...load, position: ludhiana });
    expect(g.position?.onRoute).toBe(false);
    expect(g.driven).toEqual([]);
    expect(g.togo).toEqual([[[toronto.longitude, toronto.latitude], [montreal.longitude, montreal.latitude]]]);
  });
  it("draws nothing for an ended load", () => {
    const g = guardedRouteLines({ ...load, status: "delivered", position: kingston });
    expect(g.driven).toEqual([]);
    expect(g.togo).toEqual([]);
  });
});

describe("splitAtAntimeridian", () => {
  it("leaves an ordinary line whole", () => {
    expect(splitAtAntimeridian([[-79, 43], [-73, 45]])).toEqual([[[-79, 43], [-73, 45]]]);
  });
  it("cuts a line that crosses ±180 into two short pieces", () => {
    const parts = splitAtAntimeridian([[170, 10], [-170, 20]]);
    expect(parts).toEqual([
      [[170, 10], [180, 15]],
      [[-180, 15], [-170, 20]]
    ]);
  });
  it("cuts westward crossings too", () => {
    const parts = splitAtAntimeridian([[-175, 0], [175, 0]]);
    expect(parts[0]).toEqual([[-175, 0], [-180, 0]]);
    expect(parts[1]).toEqual([[180, 0], [175, 0]]);
  });
});

describe("farFromRouteNote", () => {
  it("names the town when we know one", () => {
    expect(farFromRouteNote({ distanceM: 2_000_000, unit: "km", near: { name: "Miami", region: "FL", country: "US", km: 0.5, dir: "N", inside: true } })).toBe("Last location is far from this route (in Miami, FL).");
    expect(farFromRouteNote({ distanceM: 2_000_000, unit: "km", near: { name: "Miami", region: "FL", country: "US", km: 1, dir: "N", inside: false } })).toBe("Last location is far from this route (near Miami, FL).");
    expect(farFromRouteNote({ distanceM: 2_000_000, unit: "mi", near: { name: "Miami", region: "FL", country: "US", km: 16, dir: "W", inside: false } })).toBe("Last location is far from this route (10 mi W of Miami, FL).");
  });
  it("says how far in the company's unit when no town is known", () => {
    expect(farFromRouteNote({ distanceM: 11_640_000, unit: "km" })).toBe("Last location is far from this route (about 11,600 km away).");
    expect(farFromRouteNote({ distanceM: 11_640_000, unit: "mi" })).toBe("Last location is far from this route (about 7,200 mi away).");
  });
});
