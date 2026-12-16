import { describe, expect, it } from "vitest";
import { keepSelection, loadCardText, loadRouteDrawing, matchesFilter, routeFitPadding } from "./loads-map-model";

const stop = (latitude: number, longitude: number, over: Record<string, unknown> = {}) => ({ name: null, address: "1 Main St, Toronto, ON M5J 1E3, Canada", latitude, longitude, radiusM: 300, appointmentAt: null, timeZone: "America/Toronto", ...over });
const toronto = stop(43.6532, -79.3832);
const montreal = stop(45.5019, -73.5674);
const kingston = { latitude: 44.2312, longitude: -76.486, accuracyM: 10, speedKph: 90, at: "2026-12-16T15:00:00.000Z" };
const india = { latitude: 30.9, longitude: 75.85, accuracyM: 10, speedKph: 0, at: "2026-12-16T15:00:00.000Z" };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a trimmed load for the pure helpers
const load = (over: Record<string, unknown> = {}): any => ({ status: "in_transit", stopIndex: 1, stale: false, sharingStopped: false, pickup: toronto, delivery: montreal, intermediateStops: [], lastPosition: kingston, eta: null, appointment: null, ...over });

describe("matchesFilter", () => {
  const moving = { motion: "moving" as const, look: "on_time" as const };
  const late = { motion: "stopped" as const, look: "late" as const };
  it("All keeps everything; Moving goes by motion; the others by the load's look", () => {
    expect(matchesFilter(late, "all")).toBe(true);
    expect(matchesFilter(moving, "moving")).toBe(true);
    expect(matchesFilter(late, "moving")).toBe(false);
    expect(matchesFilter(late, "late")).toBe(true);
    expect(matchesFilter(moving, "late")).toBe(false);
    expect(matchesFilter(moving, "off")).toBe(false);
  });
});

describe("keepSelection", () => {
  it("keeps the selected load while the filter still shows it and drops it when it does not", () => {
    expect(keepSelection("a", ["a", "b"])).toBe("a");
    expect(keepSelection("a", ["b"])).toBeNull();
    expect(keepSelection(null, ["b"])).toBeNull();
  });
});

describe("loadCardText", () => {
  it("a missed appointment: a short Late pill and the whole sentence as its own line", () => {
    const now = Date.parse("2026-12-16T06:30:00.000Z");
    const l = load({ delivery: { ...montreal, appointmentAt: "2026-12-05T05:30:00.000Z" }, appointment: { state: "missed", kind: "delivery", stopIndex: 1, appointmentAt: "2026-12-05T05:30:00.000Z", lateByMinutes: null, minutesAgo: 11 * 1440 + 60 } });
    const t = loadCardText(l, "late", { format: "12h", now });
    expect(t.pill).toBe("Late");
    expect(t.lateNote).toMatch(/^Missed .* appt · 11 d 1 h ago$/);
    expect(t.when).toMatch(/^Appt /);
  });
  it("late by the ETA says by how much", () => {
    const t = loadCardText(load({ eta: { target: "delivery", at: "2026-12-16T20:00:00.000Z", distanceM: 200_000, lateByMinutes: 125, late: true } }), "late", { format: "12h" });
    expect(t.lateNote).toBe("Late by 2 h 5 min");
    expect(t.when).toMatch(/^ETA /);
  });
  it("an on-time load has no red line", () => {
    const t = loadCardText(load(), "on_time");
    expect(t).toEqual({ pill: "In transit", lateNote: null, when: null });
  });
  it("a load not started says so, with its pickup time", () => {
    const t = loadCardText(load({ status: "invited", lastPosition: null, pickup: { ...toronto, appointmentAt: "2026-12-17T14:00:00.000Z" } }), "waiting", { format: "12h" });
    expect(t.pill).toBe("Not started");
    expect(t.when).toMatch(/^Pickup /);
  });
});

describe("loadRouteDrawing", () => {
  it("draws driven solid and the rest dashed, and fits the stops with the position", () => {
    const d = loadRouteDrawing(load(), { properties: { color: "#000" } });
    expect(d.features.map((f) => f.properties?.part)).toEqual(["driven", "togo"]);
    expect(d.features[0]!.properties?.color).toBe("#000");
    expect(d.fit).toHaveLength(3);
    expect(d.position?.onRoute).toBe(true);
  });
  it("uses the real trail for the driven part when it is loaded", () => {
    const d = loadRouteDrawing(load(), { trail: [[-79.38, 43.65, 1], [-78, 43.9, 2], [-76.49, 44.23, 3]] });
    expect((d.features[0]!.geometry as GeoJSON.MultiLineString).coordinates).toEqual([[[-79.38, 43.65], [-78, 43.9], [-76.49, 44.23]]]);
  });
  it("a last location in India: no line to it, the planned route dashed, the fit stays on the stops", () => {
    const d = loadRouteDrawing(load({ lastPosition: india }), { trail: [[75.8, 30.9, 1], [75.85, 30.9, 2]] });
    expect(d.position?.onRoute).toBe(false);
    expect(d.features.map((f) => f.properties?.part)).toEqual(["togo"]);
    expect((d.features[0]!.geometry as GeoJSON.MultiLineString).coordinates).toEqual([[[-79.3832, 43.6532], [-73.5674, 45.5019]]]);
    expect(d.fit).toEqual([[-79.3832, 43.6532], [-73.5674, 45.5019]]);
  });
  it("a delivered load draws no lines", () => {
    expect(loadRouteDrawing(load({ status: "delivered" })).features).toEqual([]);
  });
});

describe("routeFitPadding", () => {
  it("leaves room for the load card on the right and the legend on a desktop map", () => {
    const p = routeFitPadding({ width: 1000, height: 640, phone: false, cardOpen: true, legendOpen: true });
    expect(p.right).toBeGreaterThanOrEqual(330);
    expect(p.bottom).toBeGreaterThan(70);
    expect(p.left + p.right).toBeLessThanOrEqual(1000 - 160);
  });
  it("shrinks on a narrow map so there is still room to draw", () => {
    const p = routeFitPadding({ width: 420, height: 300, phone: false, cardOpen: true, legendOpen: true });
    expect(p.left + p.right).toBeLessThanOrEqual(260);
    expect(p.top + p.bottom).toBeLessThanOrEqual(140);
  });
  it("leaves the bottom sheet's height free on a phone", () => {
    expect(routeFitPadding({ width: 390, height: 760, phone: true, cardOpen: true, legendOpen: false, sheetHeight: 330 }).bottom).toBe(350);
  });
});
