// Test matrix (2026-12-10): stop times across time zones, on every app surface that renders them.
//
// The reported case: company zone Pacific, delivery in Newark NJ (Eastern) at 10:30 AM EST. The
// driver app showed 10:30 AM, the owner app 7:30 AM (the Pacific clock), with no zone label and no
// late warning. Every surface must show a stop's time in the stop's own zone, with the zone named,
// and agree on late. The phone here is in Pacific (TZ below), like the owner's phone in the report.
//
// Known failures were marked it.fails with the bug id from the matrix bug list (bugs-matrix.md);
// all of them are fixed now (M-1, M-3 by #188; M-2 on fix/matrix-bugs).
process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import { stopTime } from "@rio-gps/core/stop-time";
import { arrivalLine, deliveredWords, etaWords, loadPill, stopClock, upNextLine, type DriverLoad } from "../driver/model";
import { brokerChipsOf, dayTime, progressText, routeLine } from "./brokerModel";
import { carrierLoadPill, loadLine } from "./carrierModel";
import { etaText, stopTimes, time, type LoadSummary, type LoadEvent } from "./model";

const NOW = Date.parse("2026-12-10T18:00:00Z"); // 10:00 AM Pacific, 1:00 PM Eastern
const APPT = "2026-12-11T15:30:00.000Z"; // 10:30 AM EST in Newark = 7:30 AM PST
const PAST = "2026-12-10T16:00:00.000Z"; // 11:00 AM EST today, 2 h ago
const DST = "2027-03-14T14:30:00.000Z"; // 10:30 AM EDT on the spring-forward day

const FONTANA = { name: "Fontana Cross-dock", address: "13000 Santa Ana Ave, Fontana, CA 92337", latitude: 34.0922, longitude: -117.435, radiusM: 500 };
const NEWARK = { name: "Newark Receiving", address: "1 Port St, Newark, NJ 07114", latitude: 40.6895, longitude: -74.1745, radiusM: 500 };
const CHICAGO = { name: "Chicago Rail Yard", address: "3500 S Kedzie Ave, Chicago, IL 60632", latitude: 41.81, longitude: -87.68, radiusM: 500 };

function owner(over: Partial<LoadSummary> = {}): LoadSummary {
  return {
    id: "l1", reference: "MTZ-1001", status: "in_transit", carrierName: null, customerName: null, cancelReason: null, routeDistanceM: null,
    driverName: "Carlos Mendez", driverPhone: "+13105550181", trackingMode: "vehicle", vehicle: { id: "v1", name: "Truck 701" },
    intermediateStops: [], stopIndex: 1,
    pickup: { ...FONTANA, appointmentAt: "2026-12-08T22:00:00.000Z", timeZone: null },
    delivery: { ...NEWARK, appointmentAt: APPT, timeZone: null },
    lastPosition: { latitude: 40.27, longitude: -76.88, accuracyM: 10, speedKph: 97, at: new Date(NOW - 60_000).toISOString() },
    sharingStopped: false, stale: false, eta: null, hasShipperLink: true, endedAt: null, delivered: null,
    createdAt: "2026-12-08T00:00:00.000Z", updatedAt: new Date(NOW).toISOString(), ...over
  } as LoadSummary;
}

function driver(over: Partial<DriverLoad> = {}): DriverLoad {
  return {
    id: "l1", reference: "MTZ-1001", status: "in_transit", notes: null, intermediateStops: [], stopIndex: 1,
    pickup: { name: FONTANA.name, address: FONTANA.address, lat: FONTANA.latitude, lon: FONTANA.longitude, appointmentAt: "2026-12-08T22:00:00.000Z" },
    delivery: { name: NEWARK.name, address: NEWARK.address, lat: NEWARK.latitude, lon: NEWARK.longitude, appointmentAt: APPT },
    deliveredAt: null, byPhone: false, vehicleId: "v1", vehicle: { id: "v1", name: "Truck 701" }, units: "imperial",
    lastPosition: { latitude: 40.27, longitude: -76.88, speedKph: 97, at: new Date(NOW - 60_000).toISOString() }, eta: null, stale: false, ...over
  } as DriverLoad;
}

const hhmm = (s: string | null | undefined) => (s ?? "").match(/\d{1,2}:\d{2}\s?[AP]M/)?.[0] ?? null;

describe("matrix: the phone is in Pacific", () => {
  it("runs with the Pacific clock (sanity)", () => {
    expect(new Date(APPT).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })).toBe("7:30 AM");
  });
});

describe("matrix: 10:30 AM Eastern delivery reads 10:30 AM EST everywhere", () => {
  it("core stopTime (the shared formatter)", () => {
    expect(stopTime(NEWARK, APPT)).toMatch(/10:30\s?AM EST/);
  });

  it("driver app: arrival line, appointment clock", () => {
    const line = arrivalLine(driver(), { ...driver().delivery, kind: "delivery" }, NOW);
    expect(line?.text).toMatch(/Appointment .*10:30\s?AM EST/);
    expect(stopClock(driver().delivery, APPT, NOW)).toMatch(/10:30\s?AM EST/);
  });

  it("owner app (carrier): load line before an ETA names the appointment's stop zone", () => {
    const text = etaText(owner());
    expect(text).toMatch(/10:30\s?AM EST/);
    expect(text).not.toMatch(/7:30/);
  });

  it("owner app (carrier): card line with an ETA in the stop's zone", () => {
    const l = owner({ eta: { target: "delivery", at: "2026-12-10T20:30:00.000Z", distanceM: 240_000, lateByMinutes: -1260, late: false } });
    expect(loadLine(l, NOW).text).toMatch(/ETA 3:30\s?PM EST/);
  });

  it("broker app: list and summary progress line in the stop's zone", () => {
    const l = owner({ eta: { target: "delivery", at: "2026-12-10T20:30:00.000Z", distanceM: 240_000, lateByMinutes: -1260, late: false } });
    expect(progressText(l, NOW, true).text).toMatch(/3:30\s?PM EST/);
    expect(hhmm(progressText(l, NOW).text)).toBe("3:30 PM");
  });

  // M-1 (fixed by #188): the short broker list line and dayTime name the zone, so "3:30 PM" next to
  // a Pacific phone clock never reads as Pacific.
  it("broker app: short progress line names the zone [M-1]", () => {
    const l = owner({ eta: { target: "delivery", at: "2026-12-10T20:30:00.000Z", distanceM: 240_000, lateByMinutes: -1260, late: false } });
    expect(progressText(l, NOW).text).toMatch(/3:30\s?PM EST/);
  });

  it("broker app: dayTime names the zone [M-1]", () => {
    expect(dayTime(APPT, { ...NEWARK, timeZone: null }, new Date(NOW))).toMatch(/10:30\s?AM EST/);
  });

  it("owner app: stop timeline (arrived/left) in the stop's zone when the zone is passed", () => {
    const ev = [{ type: "arrived_delivery", at: APPT }, { type: "departed_delivery", at: "2026-12-11T16:10:00.000Z" }] as LoadEvent[];
    expect(stopTimes(ev, "delivery", "America/New_York", new Date(NOW))).toBe("Arrived Fri, Dec 11 · 10:30 AM EST · Left Fri, Dec 11 · 11:10 AM EST");
  });

  // M-2: time() and stopTimes() need the zone (a type error without it), so no caller can fall
  // back to the phone's clock without a label; every time they print names its zone.
  it("owner app: time() and stopTimes() always name the zone [M-2]", () => {
    const ev = [{ type: "arrived_delivery", at: APPT }] as LoadEvent[];
    // @ts-expect-error the stop's zone is required
    expect(stopTimes(ev, "delivery")).toMatch(/[AP]M [A-Z]{2,4}T?$/);
    expect(stopTimes(ev, "delivery", "America/New_York", new Date(NOW))).toMatch(/10:30 AM EST$/);
    // @ts-expect-error the zone is required
    expect(time(APPT)).toMatch(/[AP]M [A-Z]{2,4}T?$/);
  });

  it("every surface agrees on the clock for the same instant", () => {
    const l = owner({ status: "invited", stopIndex: 0, pickup: { ...NEWARK, appointmentAt: APPT, timeZone: null } });
    const d = driver({ status: "invited", stopIndex: 0, pickup: { ...driver().delivery, appointmentAt: APPT } });
    const seen = {
      core: hhmm(stopTime(NEWARK, APPT)),
      driverUpNext: hhmm(upNextLine(d, NOW)),
      carrierLine: hhmm(loadLine(l).text),
      brokerLong: hhmm(progressText(l, NOW, true).text),
      brokerShort: hhmm(progressText(l, NOW).text),
      ownerEta: hhmm(etaText(l))
    };
    expect(seen).toEqual({ core: "10:30 AM", driverUpNext: "10:30 AM", carrierLine: "10:30 AM", brokerLong: "10:30 AM", brokerShort: "10:30 AM", ownerEta: "10:30 AM" });
  });
});

describe("matrix: an explicit stop time zone wins over the address", () => {
  it("delivery with timeZone America/Chicago on an Eastern address", () => {
    const l = owner({ status: "invited", stopIndex: 0, pickup: { ...NEWARK, appointmentAt: APPT, timeZone: "America/Chicago" } });
    expect(loadLine(l).text).toMatch(/9:30\s?AM CST/);
  });

  it("driver app: explicit zone on the delivery", () => {
    const d = driver({ delivery: { ...driver().delivery, timeZone: "America/Chicago" } as DriverLoad["delivery"] });
    expect(stopClock(d.delivery, APPT, NOW)).toMatch(/9:30\s?AM CST/);
  });
});

describe("matrix: DST and multi-stop", () => {
  it("spring-forward day: 10:30 AM EDT on every surface", () => {
    expect(stopTime(NEWARK, DST)).toMatch(/10:30\s?AM EDT/);
    const d = driver({ status: "invited", stopIndex: 0, delivery: { ...driver().delivery, appointmentAt: DST } });
    expect(arrivalLine(d, { ...d.delivery, kind: "delivery" }, NOW)?.text).toMatch(/10:30\s?AM EDT/);
  });

  it("multi-stop: the ETA is for the middle stop (Chicago) in Central time", () => {
    const extra = [{ kind: "delivery" as const, name: CHICAGO.name, address: CHICAGO.address, latitude: CHICAGO.latitude, longitude: CHICAGO.longitude, radiusM: 500, appointmentAt: "2026-12-11T00:00:00.000Z" }];
    const l = owner({ intermediateStops: extra, stopIndex: 1, eta: { target: "delivery", at: "2026-12-10T23:00:00.000Z", distanceM: 200_000, lateByMinutes: -60, late: false } });
    expect(loadLine(l, NOW).text).toMatch(/ETA 5:00\s?PM CST/);
    expect(progressText(l, NOW, true).text).toMatch(/5:00\s?PM CST/);
    expect(routeLine(l).extra).toBe("+1 stop");
  });
});

describe("matrix: late agrees across apps", () => {
  // In transit, fresh position, no ETA yet, the delivery appointment passed 2 h ago.
  const passed = () => owner({ delivery: { ...NEWARK, appointmentAt: PAST, timeZone: null } });
  const passedDriver = () => driver({ delivery: { ...driver().delivery, appointmentAt: PAST } });

  it("driver app says Late", () => {
    expect(loadPill(passedDriver(), true, NOW).label).toBe("Late");
    expect(etaWords(passedDriver(), { ...passedDriver().delivery, kind: "delivery" }, NOW)?.late).toBe(true);
  });

  // M-3 (fixed by #188): the owner and broker apps call a missed appointment late without an ETA too.
  it("owner app (carrier) pill says Late too [M-3]", () => {
    expect(carrierLoadPill(passed()).label).toBe("Late");
  });

  it("owner app (carrier) card line warns late [M-3]", () => {
    expect(loadLine(passed()).after?.tone).toBe("bad");
  });

  it("broker app chips count it as late [M-3]", () => {
    expect(brokerChipsOf(passed())).toContain("late");
  });

  it("with a late ETA every app says late", () => {
    const eta = { target: "delivery" as const, at: "2026-12-10T22:00:00.000Z", distanceM: 480_000, lateByMinutes: 240, late: true };
    expect(loadLine(owner({ delivery: { ...NEWARK, appointmentAt: "2026-12-10T18:00:00.000Z", timeZone: null }, eta })).after?.tone).toBe("bad");
    expect(progressText(owner({ eta }), NOW).after?.tone).toBe("bad");
    expect(carrierLoadPill(owner({ eta })).label).toBe("Late");
    expect(loadPill(driver({ eta }), true, NOW).label).toBe("Late");
  });

  it("delivered an hour late: same verdict and clock in driver and owner apps", () => {
    const ended = "2026-12-09T16:30:00.000Z"; // 11:30 AM EST, appointment 10:30 AM EST
    const appt = "2026-12-09T15:30:00.000Z";
    const o = owner({ status: "delivered", endedAt: ended, delivered: { late: true, lateByMinutes: 60 }, delivery: { ...NEWARK, appointmentAt: appt, timeZone: null } });
    const d = driver({ status: "delivered", deliveredAt: ended, delivery: { ...driver().delivery, appointmentAt: appt } });
    const dw = deliveredWords(d);
    expect(hhmm(dw.when)).toBe("11:30 AM");
    expect(dw.late).toBe(true);
    expect(hhmm(loadLine(o).text)).toBe("11:30 AM");
    expect(loadLine(o).after?.tone).toBe("bad");
    expect(hhmm(progressText(o, NOW).text)).toBe("11:30 AM");
  });
});

describe("matrix: plain time() helper", () => {
  it("with a zone: the stop's clock", () => {
    expect(time(APPT, "America/New_York", new Date(NOW))).toBe("Fri, Dec 11 · 10:30 AM EST");
  });
});
