import { describe, expect, it } from "vitest";
import { drivingOnOwnBattery } from "./fleet-status";

const now = Date.parse("2026-12-10T19:00:00Z");
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const dev = (o: { speed: number; powerV: number | null; seen?: number; type?: string; connectivity?: string }) => ({
  connectivity: o.connectivity ?? "online",
  lastSeenAt: ago(o.seen ?? 1),
  location: { speedKph: o.speed, ignition: false, recordedAt: ago(o.seen ?? 1) },
  vehicle: { type: o.type ?? "truck" },
  powerV: o.powerV
});
const opts = { nowMs: now, offlineSeconds: 16_200 };

describe("drivingOnOwnBattery (dashboard: No truck power)", () => {
  it("a truck driving with 0 V to its tracker", () => {
    expect(drivingOnOwnBattery(dev({ speed: 104, powerV: 0 }), opts)).toBe(true);
  });
  it("not with power, not standing, not a trailer, not silent, not unknown voltage", () => {
    expect(drivingOnOwnBattery(dev({ speed: 104, powerV: 14.2 }), opts)).toBe(false);
    expect(drivingOnOwnBattery(dev({ speed: 0, powerV: 0 }), opts)).toBe(false);
    expect(drivingOnOwnBattery(dev({ speed: 90, powerV: 0, type: "trailer" }), opts)).toBe(false);
    expect(drivingOnOwnBattery(dev({ speed: 90, powerV: 0, seen: 60, connectivity: "offline" }), opts)).toBe(false);
    expect(drivingOnOwnBattery(dev({ speed: 90, powerV: null }), opts)).toBe(false);
  });
});
