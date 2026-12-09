import { expect, it } from "vitest";
import { appointmentUtc, missingHour, stopAbbr, stopSlots, stopTime, stopZone } from "./stop-time.js";
import { wallTimeToUtc } from "./timezones.js";

it("uses the stop's local time across US zones, including Arizona in summer", () => {
  const utc = "2026-07-05T18:00:00Z";
  for (const [lat, lon, zone, hour] of [
    [40.71, -74.01, "America/New_York", "14:00"],
    [41.88, -87.63, "America/Chicago", "13:00"],
    [39.74, -104.99, "America/Denver", "12:00"],
    [33.45, -112.07, "America/Phoenix", "11:00"],
    [34.05, -118.24, "America/Los_Angeles", "11:00"]
  ] as const) {
    expect(stopZone({ lat, lon })).toBe(zone);
    expect(stopTime({ lat, lon }, utc, "24h")).toContain(hour);
    expect(wallTimeToUtc("2026-07-05T" + hour, zone).getTime()).toBe(Date.parse(utc));
  }
});

it("handles short and long days and distinguishes repeated local times", () => {
  const zone = "America/New_York";
  expect(missingHour({ timeZone: zone }, "2026-03-08T02:30", "UTC")).toBe(true);
  expect(appointmentUtc("2026-11-01T01:30", zone, "2026-11-01T06:30:00Z").toISOString()).toBe("2026-11-01T06:30:00.000Z");
  expect(stopSlots("2026-03-08", zone)).toHaveLength(46);
  const fall = stopSlots("2026-11-01", zone);
  expect(fall).toHaveLength(50);
  expect(stopTime({ timeZone: zone }, fall[2]!)).not.toEqual(stopTime({ timeZone: zone }, fall[4]!));
});

it("never throws on a bad saved zone or a half-typed time (the edit form used to go blank)", () => {
  // Unknown zone: falls back to the address, then to the default.
  expect(stopZone({ latitude: 40.71, longitude: -74.01, timeZone: "Not/AZone" } as never)).toBe("America/New_York");
  expect(stopZone({ timeZone: "Not/AZone" }, "America/Chicago")).toBe("America/Chicago");
  // Unreadable wall time: a label, not a crash.
  expect(() => stopAbbr({ timeZone: "America/New_York" }, "2026-12-", "UTC")).not.toThrow();
  expect(stopAbbr({ timeZone: "America/New_York" }, "2026-12-", "UTC")).toMatch(/^E[SD]T$/);
});
