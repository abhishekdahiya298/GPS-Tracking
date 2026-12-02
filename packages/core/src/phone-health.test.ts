import { describe, expect, it } from "vitest";
import { phoneHealthAlerts } from "./alerts";

const on = { permission: "always", locationEnabled: true, batteryPct: 80, charging: false };

describe("phoneHealthAlerts", () => {
  it("fires once when location goes off (permission or switch)", () => {
    expect(phoneHealthAlerts(on, { ...on, permission: "off" })).toEqual(["load_location_off"]);
    expect(phoneHealthAlerts(on, { ...on, locationEnabled: false })).toEqual(["load_location_off"]);
    expect(phoneHealthAlerts({ ...on, permission: "off" }, { ...on, permission: "off" })).toEqual([]);
  });
  it("fires once when the battery drops to 15 % and not while charging", () => {
    expect(phoneHealthAlerts(on, { ...on, batteryPct: 15 })).toEqual(["load_low_battery"]);
    expect(phoneHealthAlerts({ ...on, batteryPct: 14 }, { ...on, batteryPct: 12 })).toEqual([]);
    expect(phoneHealthAlerts(on, { ...on, batteryPct: 10, charging: true })).toEqual([]);
    expect(phoneHealthAlerts(on, { ...on, batteryPct: null })).toEqual([]);
  });
  it("a first report that is already off or low counts", () => {
    expect(phoneHealthAlerts(null, { ...on, permission: "off", batteryPct: 5 })).toEqual(["load_location_off", "load_low_battery"]);
  });
});
