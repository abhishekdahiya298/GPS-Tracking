import { describe, expect, it } from "vitest";
import { driverStatus, sinceText } from "./driver-status.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

describe("driverStatus", () => {
  it("drives with a fresh fix at speed", () => {
    expect(driverStatus({ appState: "sharing", lastReportAt: ago(1), position: { at: ago(2), speedKph: 90 } }, NOW).key).toBe("driving");
  });
  it("a parked phone that still checks in is stopped, not no signal", () => {
    const s = driverStatus({ appState: "sharing", lastReportAt: ago(3), position: { at: ago(140), speedKph: 0 } }, NOW);
    expect(s).toMatchObject({ key: "stopped", since: ago(140) });
  });
  it("an old fix with a high last speed is stopped (the speed is history)", () => {
    expect(driverStatus({ appState: "sharing", lastReportAt: ago(5), position: { at: ago(30), speedKph: 100 } }, NOW).key).toBe("stopped");
  });
  it("no signal only when the phone stopped checking in", () => {
    expect(driverStatus({ appState: "stale", lastReportAt: ago(200), position: { at: ago(210), speedKph: 0 } }, NOW)).toMatchObject({ key: "no_signal", since: ago(200) });
  });
  it("location off, signed out and no app keep their own words", () => {
    expect(driverStatus({ appState: "location_off", lastReportAt: ago(1), position: null }, NOW).label).toBe("Location off");
    expect(driverStatus({ appState: "signed_out", lastReportAt: null, position: null }, NOW).label).toBe("Signed out");
    expect(driverStatus({ appState: "no_app", lastReportAt: null, position: null }, NOW).label).toBe("Waiting for app");
  });
});

describe("driverStatus with a reporting truck tracker", () => {
  it("a live truck is never no signal, even when the phone went quiet", () => {
    const s = driverStatus({ appState: "stale", lastReportAt: ago(233), position: { at: ago(240), speedKph: 0 }, truck: { moving: false, at: ago(1) } }, NOW);
    expect(s).toMatchObject({ key: "stopped", since: ago(1), source: "tracker" });
  });
  it("a moving truck makes the driver driving", () => {
    expect(driverStatus({ appState: "sharing", lastReportAt: ago(1), position: null, truck: { moving: true, at: ago(0) } }, NOW)).toMatchObject({ key: "driving", source: "tracker" });
  });
  it("the truck wins over phone states too (no app, location off)", () => {
    expect(driverStatus({ appState: "no_app", lastReportAt: null, position: null, truck: { moving: true, at: ago(0) } }, NOW).key).toBe("driving");
    expect(driverStatus({ appState: "location_off", lastReportAt: ago(1), position: null, truck: { moving: false, at: ago(5) } }, NOW).key).toBe("stopped");
  });
  it("without a reporting truck the phone decides", () => {
    expect(driverStatus({ appState: "stale", lastReportAt: ago(200), position: null, truck: null }, NOW)).toMatchObject({ key: "no_signal", source: "phone" });
  });
});

describe("sinceText", () => {
  it.each([
    [0, "just now"],
    [12, "12 min"],
    [75, "1 h 15 min"],
    [120, "2 h"],
    [600, "10 h"],
    [3000, "2 d"]
  ])("%i min", (min, text) => expect(sinceText(ago(min), NOW)).toBe(text));
});
