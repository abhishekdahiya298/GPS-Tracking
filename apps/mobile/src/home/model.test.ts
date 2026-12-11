import { describe, expect, it } from "vitest";
import type { FleetDevice } from "../fleet/model";
import { firstName, fleetSummary, greeting, needsAttention, onTheMove } from "./model";

const NOW = new Date().toISOString();
const dev = (id: string, speedKph: number, over: Partial<FleetDevice> = {}): FleetDevice => ({
  deviceId: id, model: null, name: id, deviceStatus: "active", vehicle: null, connectivity: "online", lastSeenAt: NOW,
  location: { latitude: 43, longitude: -79, speedKph, headingDeg: 0, altitudeM: null, ignition: speedKph > 0, motion: speedKph > 0, recordedAt: NOW, receivedAt: NOW },
  ...over
});

describe("home screen", () => {
  it("greets by time of day", () => {
    expect([6, 13, 19, 2].map(greeting)).toEqual(["Good morning", "Good afternoon", "Good evening", "Hello"]);
  });
  it("uses the first name, and nothing for an email or a missing name", () => {
    expect(firstName("Deepak Kumar")).toBe("Deepak");
    expect(firstName("  RIO GPS Demo ")).toBe("RIO");
    expect(firstName("support@riogps.com")).toBe("");
    expect(firstName(null)).toBe("");
  });
  it("summarises the fleet into four groups whose shares add up", () => {
    const s = fleetSummary([dev("a", 90), dev("b", 80), dev("c", 0), dev("d", 0, { connectivity: "offline" })]);
    expect(s.total).toBe(4);
    expect(s.parts.map((p) => p.key)).toEqual(["moving", "idle", "stopped", "offline"]);
    expect(s.parts.find((p) => p.key === "moving")?.count).toBe(2);
    expect(s.parts.find((p) => p.key === "offline")?.count).toBe(1);
    expect(s.parts.reduce((sum, p) => sum + p.count, 0)).toBe(4);
    expect(s.parts.reduce((sum, p) => sum + p.share, 0)).toBeCloseTo(1);
  });
  it("counts vehicles with trackers only, like the website (drivers' phones are not vehicles)", () => {
    const fleet = [dev("t1", 90), dev("t2", 0), dev("p1", 95, { kind: "phone" }), dev("p2", 80, { kind: "phone" }), dev("t3", 0, { kind: "tracker", connectivity: "offline" })];
    const s = fleetSummary(fleet);
    expect(s.total).toBe(3);
    expect(s.parts.find((p) => p.key === "moving")?.count).toBe(1);
    expect(onTheMove(fleet, 5).map((d) => d.deviceId)).toEqual(["t1"]);
    expect(needsAttention([...fleet, dev("p3", 0, { kind: "phone", connectivity: "offline" })], (d) => d.deviceId).map((a) => a.count)).toEqual([1]);
  });
  it("copes with an empty fleet", () => {
    const s = fleetSummary([]);
    expect(s.total).toBe(0);
    expect(s.parts.every((p) => p.share === 0)).toBe(true);
    expect(onTheMove([], 3)).toEqual([]);
  });
  it("lists moving vehicles fastest first, up to the limit", () => {
    const list = onTheMove([dev("slow", 40), dev("parked", 0), dev("fast", 110), dev("mid", 70)], 2);
    expect(list.map((d) => d.deviceId)).toEqual(["fast", "mid"]);
  });
});

describe("needsAttention", () => {
  const mk = (id: string, connectivity: "online" | "offline" | "never_seen", hasLoc = true) =>
    ({ deviceId: id, model: null, name: id, deviceStatus: "active", connectivity, lastSeenAt: hasLoc ? (connectivity === "online" ? new Date().toISOString() : "2026-11-14T10:00:00Z") : null, vehicle: null, location: hasLoc ? { latitude: 1, longitude: 1, speedKph: 0, headingDeg: null, altitudeM: null, ignition: null, motion: null, recordedAt: "2026-11-14T10:00:00Z", receivedAt: "2026-11-14T10:00:00Z" } : null }) as FleetDevice;
  it("lists silent trackers by name", () => {
    const items = needsAttention([mk("A", "offline"), mk("B", "offline"), mk("C", "offline"), mk("D", "online")], (d) => d.deviceId);
    expect(items).toEqual([{ key: "offline", title: "3 vehicles not reporting", detail: "A, B and 1 more", count: 3 }]);
  });
  it("is empty when every tracker reports", () => {
    expect(needsAttention([mk("D", "online")], (d) => d.deviceId)).toEqual([]);
  });
});
