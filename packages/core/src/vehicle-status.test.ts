import { describe, expect, it } from "vitest";
import { POWER_CUT_VOLTS } from "./freshness.js";
import { countFleet, fleetBucket, isDrivingOnOwnBattery, isVehiclePowerCut, phoneVehicleState, vehicleLiveState, type VehicleLiveInput } from "./vehicle-status.js";

const now = Date.parse("2026-12-09T04:30:00Z");
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const truck = (over: Partial<VehicleLiveInput> & { seen: number; speed?: number; ignition?: boolean | null; fixAge?: number }): VehicleLiveInput => ({
  towed: false,
  lastSeenAt: ago(over.seen),
  fix: { recordedAt: ago(over.fixAge ?? over.seen), speedKph: over.speed ?? 0, ignition: over.ignition ?? false },
  powerV: 12.6,
  ...over
});
const state = (d: VehicleLiveInput) => vehicleLiveState(d, now, 16_200);

describe("vehicleLiveState", () => {
  it("moving, idling and stopped while the tracker reports", () => {
    expect(state(truck({ seen: 1, speed: 90, ignition: true, powerV: 14.3 }))).toBe("moving");
    expect(state(truck({ seen: 1, speed: 0, ignition: true, powerV: 14.3 }))).toBe("idle");
    expect(state(truck({ seen: 1, speed: 0, ignition: false }))).toBe("stopped");
  });

  it("a parked truck stays Stopped between its 4-hourly reports", () => {
    expect(state(truck({ seen: 235 }))).toBe("stopped");
    expect(state(truck({ seen: 269 }))).toBe("stopped");
  });

  it("No signal only when a powered truck stops reporting", () => {
    expect(state(truck({ seen: 271 }))).toBe("offline"); // parked past 4 h 30 min
    expect(state(truck({ seen: 16, speed: 99, ignition: true, powerV: 14.3 }))).toBe("offline"); // was driving, silent 15 min
    expect(state(truck({ seen: 14, speed: 99, ignition: true, powerV: 14.3 }))).toBe("moving");
    expect(state(truck({ seen: 1500, speed: 99, ignition: true, powerV: 14.3 }))).toBe("offline"); // TRUCK-202, 8 Dec
  });

  it("Power cut when the truck's power is gone, reporting or silent", () => {
    expect(state(truck({ seen: 5, powerV: 5.7 }))).toBe("power_cut"); // still on its own battery
    expect(state(truck({ seen: 2880, powerV: 0 }))).toBe("power_cut"); // TRUCK-15: battery ran out 2 days ago
    expect(state(truck({ seen: 7200, powerV: 6.0 }))).toBe("power_cut"); // TRUCK-205: truck battery died
    expect(state(truck({ seen: 7200, powerV: 12.4 }))).toBe("offline");
    expect(state(truck({ seen: 7200, powerV: null }))).toBe("offline"); // voltage unknown: don't guess
  });

  it("a weak but working truck battery is not a power cut", () => {
    expect(state(truck({ seen: 5, powerV: 10.6 }))).toBe("stopped");
    expect(state(truck({ seen: 5, powerV: POWER_CUT_VOLTS }))).toBe("stopped");
  });

  it("never claims Moving from an old driving fix", () => {
    expect(state(truck({ seen: 1, fixAge: 120, speed: 80, ignition: true, powerV: 14 }))).toBe("stopped");
    expect(state(truck({ seen: 1, fixAge: 30, speed: 80, ignition: true, powerV: 14 }))).toBe("moving");
  });

  it("a moving truck is Moving even if a low voltage reading slips in", () => {
    expect(state(truck({ seen: 1, speed: 60, ignition: true, powerV: 7 }))).toBe("moving");
  });

  it("trailers: silent means unhooked, and no power is normal", () => {
    expect(state({ ...truck({ seen: 600, powerV: 0 }), towed: true })).toBe("parked");
    expect(state({ ...truck({ seen: 5, powerV: 0 }), towed: true })).toBe("stopped");
    expect(state({ ...truck({ seen: 1, speed: 90, powerV: 13.9 }), towed: true })).toBe("moving");
  });

  it("reports without any position yet count as stopped", () => {
    expect(state({ towed: false, lastSeenAt: ago(2), fix: null, powerV: 12.5 })).toBe("stopped");
  });
});

describe("isDrivingOnOwnBattery (tracker not wired to truck power)", () => {
  it("a truck driving with 0 V to the tracker: the wiring, not the battery", () => {
    const d = truck({ seen: 1, speed: 104, ignition: false, powerV: 0 });
    expect(state(d)).toBe("moving");
    expect(isDrivingOnOwnBattery(d, now, 16_200)).toBe(true);
  });
  it("not with truck power, not when standing (that is Power cut), not for trailers, not when silent", () => {
    expect(isDrivingOnOwnBattery(truck({ seen: 1, speed: 104, ignition: true, powerV: 14.2 }), now, 16_200)).toBe(false);
    expect(isDrivingOnOwnBattery(truck({ seen: 1, speed: 0, powerV: 0 }), now, 16_200)).toBe(false);
    expect(isDrivingOnOwnBattery(truck({ seen: 1, speed: 90, powerV: 0, towed: true }), now, 16_200)).toBe(false);
    expect(isDrivingOnOwnBattery(truck({ seen: 60, speed: 90, powerV: 0 }), now, 16_200)).toBe(false);
  });
  it("unknown voltage never warns", () => {
    expect(isDrivingOnOwnBattery(truck({ seen: 1, speed: 90, powerV: null }), now, 16_200)).toBe(false);
  });
});

describe("isVehiclePowerCut", () => {
  it("needs a real reading below the limit, on a truck", () => {
    expect(isVehiclePowerCut(0, false)).toBe(true);
    expect(isVehiclePowerCut(7.9, false)).toBe(true);
    expect(isVehiclePowerCut(8, false)).toBe(false);
    expect(isVehiclePowerCut(null, false)).toBe(false);
    expect(isVehiclePowerCut(undefined, false)).toBe(false);
    expect(isVehiclePowerCut(0, true)).toBe(false);
  });
});

describe("phoneVehicleState (a truck followed by its driver's phone)", () => {
  const phone = (checkIn: number, fixAge: number | null, speed = 0) => phoneVehicleState({ lastCheckInAt: ago(checkIn), fix: fixAge === null ? null : { recordedAt: ago(fixAge), speedKph: speed } }, now);
  it("moving only from a position of the last 10 minutes", () => {
    expect(phone(0, 0, 104)).toBe("moving");
    expect(phone(2, 2, 106)).toBe("moving");
    expect(phone(9, 9, 60)).toBe("moving");
  });
  it("an older driving position with the phone still checking in is Stopped, not No signal (TRUCK-201, 9 Dec)", () => {
    expect(phone(18, 18, 106)).toBe("stopped");
    expect(phone(1, 25, 106)).toBe("stopped"); // parked phone: checks in, no new position
    expect(phone(5, 5, 0)).toBe("stopped");
    expect(phone(3, null)).toBe("stopped");
  });
  it("No signal after 30 minutes without a check-in (same as the Drivers page)", () => {
    expect(phone(29, 29, 7)).toBe("stopped");
    expect(phone(31, 31, 7)).toBe("offline");
    expect(phone(136, 136, 7.4)).toBe("offline"); // TRUCK-04
  });
});

describe("countFleet (dashboard tiles and map chips)", () => {
  it("counts trackers only, parked as stopped and never-seen as no signal", () => {
    const c = countFleet([
      { state: "moving" },
      { state: "offline" },
      { state: "never_seen" },
      { state: "parked" },
      { state: "stopped" },
      { kind: "phone", state: "offline" },
      { kind: "phone", state: "moving" }
    ]);
    expect(c).toEqual({ all: 5, moving: 1, idle: 0, stopped: 2, power_cut: 0, offline: 2 });
    expect(fleetBucket("power_cut")).toBe("power_cut");
  });
});
