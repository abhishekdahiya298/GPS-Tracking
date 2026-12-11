import { describe, expect, it } from "vitest";
import { appointmentUtc, fcfsWindowText, missingHour, stopAbbr, stopClockText, stopDocTime, stopHour, stopSlots, stopTime, stopWhen, stopZone, viewerTime } from "./stop-time.js";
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

describe("one stop-time format everywhere (2026-12-10, Swedesboro NJ appointment read 10:30 in one app, 7:30 in the other)", () => {
  const nj = { latitude: 39.74, longitude: -75.33 }; // 1771 Oldmans Creek Road, Swedesboro NJ
  const appt = "2026-12-10T15:30:00Z"; // Dec 10 10:30 AM EST
  it("always names the stop's zone and its day", () => {
    expect(stopZone(nj)).toBe("America/New_York");
    expect(stopWhen(nj, appt, { now: "2026-12-09T15:00:00Z" })).toBe("Thu, Dec 10 · 10:30 AM EST");
    expect(stopWhen(nj, appt, { now: "2026-12-10T12:00:00Z" })).toBe("Today · 10:30 AM EST");
    expect(stopTime(nj, appt, "12h", false, "2026-12-09T15:00:00Z")).toBe("Thu, Dec 10 · 10:30 AM EST");
    // Short: no date on the stop's own today, the full form on any other day.
    expect(stopTime(nj, appt, "12h", true, "2026-12-10T12:00:00Z")).toBe("10:30 AM EST");
    expect(stopTime(nj, appt, "12h", true, "2026-12-11T12:00:00Z")).toBe("Thu, Dec 10 · 10:30 AM EST");
    expect(stopHour(nj, appt, "24h")).toBe("10:30 EST");
  });
  it("decides 'today' in the stop's zone, not the viewer's", () => {
    // 11 PM in Los Angeles on Dec 9 is already Dec 10 in New Jersey.
    const now = "2026-12-10T07:00:00Z";
    expect(stopWhen(nj, "2026-12-10T13:00:00Z", { now })).toBe("Today · 8:00 AM EST");
    expect(stopWhen({ timeZone: "America/Los_Angeles" }, "2026-12-10T13:00:00Z", { now })).toBe("Thu, Dec 10 · 5:00 AM PST");
    // Midnight boundary: 11:59 PM PST on Dec 9 is "Wed, Dec 9" in Vancouver and Dec 10 in Newark.
    expect(stopWhen({ timeZone: "America/Los_Angeles" }, "2026-12-10T07:59:00Z", { now: "2026-12-12T00:00:00Z" })).toBe("Wed, Dec 9 · 11:59 PM PST");
    expect(stopWhen(nj, "2026-12-10T07:59:00Z", { now: "2026-12-12T00:00:00Z" })).toBe("Thu, Dec 10 · 2:59 AM EST");
  });
  it("switches EDT/EST and PDT/PST with daylight saving, and shows the year when it isn't this year", () => {
    expect(stopWhen(nj, "2026-11-01T05:30:00Z", { now: "2026-10-01T00:00:00Z" })).toBe("Sun, Nov 1 · 1:30 AM EDT");
    expect(stopWhen(nj, "2026-11-01T06:30:00Z", { now: "2026-10-01T00:00:00Z" })).toBe("Sun, Nov 1 · 1:30 AM EST");
    expect(stopWhen({ timeZone: "America/Los_Angeles" }, "2026-03-08T10:30:00Z", { now: "2026-03-01T00:00:00Z" })).toBe("Sun, Mar 8 · 3:30 AM PDT");
    expect(stopWhen(nj, "2027-01-02T12:00:00Z", { now: "2026-12-10T12:00:00Z" })).toBe("Sat, Jan 2, 2027 · 7:00 AM EST");
  });
  it("adds the viewer's clock only as a second line, and only when it differs", () => {
    expect(viewerTime(nj, appt, "America/Los_Angeles")).toBe("7:30 AM PST your time");
    expect(viewerTime(nj, appt, "America/Toronto")).toBeNull();
    expect(viewerTime(nj, appt, "America/Detroit")).toBeNull();
    expect(viewerTime(nj, "2026-12-10T06:30:00Z", "America/Los_Angeles")).toBe("Wed, Dec 9 · 10:30 PM PST your time");
    expect(viewerTime(nj, appt, null)).toBeNull();
    expect(viewerTime(nj, "not a date", "America/Los_Angeles")).toBeNull();
  });
  it("never throws on a bad instant", () => {
    expect(stopWhen(nj, "garbage")).toBe("");
    expect(stopClockText(nj, "garbage")).toBe("");
  });
});

describe("stopDocTime: documents read later (bugs-edge E-05)", () => {
  const newark = { latitude: 40.7357, longitude: -74.1724 };
  const at = "2026-12-10T15:25:00Z";
  it("always has the full date with the year, never Today, in the stop's zone", () => {
    expect(stopDocTime(newark, at)).toBe("Thu, Dec 10, 2026 · 10:25 AM EST");
    expect(stopDocTime({ timeZone: "America/Los_Angeles" }, at, "24h")).toBe("Thu, Dec 10, 2026 · 07:25 PST");
    expect(stopDocTime(newark, "not a date")).toBe("");
  });
});

describe("no appointment (FCFS) open hours", () => {
  const toronto = { latitude: 43.65, longitude: -79.38 };
  const now = "2026-12-09T17:00:00Z";
  it("same day: one date, both clock times, one zone", () => {
    expect(fcfsWindowText(toronto, "2026-12-11T12:00:00Z", "2026-12-11T20:00:00Z", { now })).toBe("Fri, Dec 11 · open 7:00 AM – 3:00 PM EST");
  });
  it("today, and no closing time", () => {
    expect(fcfsWindowText(toronto, "2026-12-09T12:00:00Z", null, { now })).toBe("Today · opens 7:00 AM EST");
  });
  it("closing after midnight names both days", () => {
    expect(fcfsWindowText(toronto, "2026-12-11T12:00:00Z", "2026-12-12T07:00:00Z", { now })).toBe("Fri, Dec 11 · 7:00 AM EST – Sat, Dec 12 · 2:00 AM EST");
  });
  it("no time at all", () => {
    expect(fcfsWindowText(toronto, null, null)).toBe("No appointment (FCFS)");
  });
});
