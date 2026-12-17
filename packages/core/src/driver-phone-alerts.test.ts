import { describe, expect, it } from "vitest";
import { DEFAULT_DRIVER_ALERT_SETTINGS as S, driverAlertDecision, driverHealthChanges, normalizeDriverAlertSettings, wasWorking } from "./driver-phone-alerts";

const at = new Date("2026-12-17T16:00:00Z");
const min = (m: number) => new Date(at.getTime() - m * 60_000);
const facts = (o: Partial<{ truckLive: boolean; onPhoneLoad: boolean; lastMovingAt: Date | null }> = {}) => ({ truckLive: false, onPhoneLoad: false, lastMovingAt: min(3), ...o });

describe("driverAlertDecision", () => {
  it("alerts and reminds a driver who was moving with no live tracker", () => {
    expect(driverAlertDecision("driver_location_off", S, facts(), at)).toEqual({ alert: true, remindDriver: true });
    expect(driverAlertDecision("driver_no_signal", S, facts(), at)).toEqual({ alert: true, remindDriver: true });
  });
  it("never reminds about the battery", () => {
    expect(driverAlertDecision("driver_low_battery", S, facts(), at)).toEqual({ alert: true, remindDriver: false });
  });
  it("leaves a stopped or at-home driver alone", () => {
    expect(driverAlertDecision("driver_location_off", S, facts({ lastMovingAt: min(40) }), at).alert).toBe(false);
    expect(driverAlertDecision("driver_location_off", S, facts({ lastMovingAt: null }), at).alert).toBe(false);
  });
  it("tracker first: a live truck tracker means no phone alert", () => {
    expect(driverAlertDecision("driver_no_signal", S, facts({ truckLive: true }), at).alert).toBe(false);
  });
  it("a phone-followed load already raises its own alert", () => {
    expect(driverAlertDecision("driver_location_off", S, facts({ onPhoneLoad: true }), at).alert).toBe(false);
  });
  it("follows the company's switches", () => {
    expect(driverAlertDecision("driver_no_signal", { ...S, noSignal: false }, facts(), at).alert).toBe(false);
    expect(driverAlertDecision("driver_location_off", { ...S, remindDriver: false }, facts(), at)).toEqual({ alert: true, remindDriver: false });
  });
});

describe("wasWorking", () => {
  it("counts movement within 15 minutes before the moment", () => {
    expect(wasWorking({ lastMovingAt: min(15) }, at)).toBe(true);
    expect(wasWorking({ lastMovingAt: min(16) }, at)).toBe(false);
  });
});

describe("driverHealthChanges", () => {
  const ok = { permission: "always", locationEnabled: true, batteryPct: 80, charging: false };
  it("fires on the edge only", () => {
    expect(driverHealthChanges(ok, { ...ok, locationEnabled: false }, 20)).toEqual(["driver_location_off"]);
    expect(driverHealthChanges({ ...ok, locationEnabled: false }, { ...ok, locationEnabled: false }, 20)).toEqual([]);
    expect(driverHealthChanges(ok, { ...ok, permission: "off" }, 20)).toEqual(["driver_location_off"]);
  });
  it("uses the company's battery mark and ignores charging", () => {
    expect(driverHealthChanges(ok, { ...ok, batteryPct: 20 }, 20)).toEqual(["driver_low_battery"]);
    expect(driverHealthChanges(ok, { ...ok, batteryPct: 25 }, 20)).toEqual([]);
    expect(driverHealthChanges(ok, { ...ok, batteryPct: 10, charging: true }, 20)).toEqual([]);
  });
});

describe("normalizeDriverAlertSettings", () => {
  it("fills defaults and clamps", () => {
    expect(normalizeDriverAlertSettings(null)).toEqual(S);
    expect(normalizeDriverAlertSettings({ batteryPct: 99, noSignalMinutes: 1 })).toMatchObject({ batteryPct: 50, noSignalMinutes: 15 });
  });
});
