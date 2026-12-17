import { describe, expect, it } from "vitest";
import { SEEN_COPY } from "./alert-meta";

describe("Mark all as seen copy (bug 17)", () => {
  it("says seen is shared by the team, not 'since you last looked'", () => {
    expect(SEEN_COPY.newCount(3)).toBe("3 new alerts not yet marked as seen by your team");
    expect(SEEN_COPY.newCount(1)).toBe("1 new alert not yet marked as seen by your team");
    expect(SEEN_COPY.button).toContain("for the team");
    expect(Object.values(SEEN_COPY).join(" ")).not.toContain("you last looked");
  });
});

import { alertMapHref, describeAlert } from "./alert-meta";

describe("driver phone alerts", () => {
  const base = { id: 1, type: "driver_location_off", ruleName: "Location off while driving", vehicleName: "TRUCK-06", deviceId: null, vehicleId: null, occurredAt: "2026-12-17T16:00:00Z", latitude: null, longitude: null, acknowledgedAt: null, details: { driverId: "d1", driverName: "DONTE" } };
  const u = { fmtSpeed: (k: number) => `${k} km/h` } as unknown as Parameters<typeof describeAlert>[1];
  it("names the driver and opens the driver's page", () => {
    expect(describeAlert(base as unknown as Parameters<typeof describeAlert>[0], u)).toBe("DONTE turned location off while driving (TRUCK-06)");
    expect(alertMapHref(base as unknown as Parameters<typeof alertMapHref>[0])).toBe("/drivers/d1");
  });
  it("says how long a phone has been quiet", () => {
    const e = { ...base, type: "driver_no_signal", details: { ...base.details, silentMinutes: 45 } };
    expect(describeAlert(e as unknown as Parameters<typeof describeAlert>[0], u)).toContain("no signal for 45 min");
  });
});
