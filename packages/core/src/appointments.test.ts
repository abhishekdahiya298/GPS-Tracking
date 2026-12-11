import { describe, expect, it } from "vitest";
import { appointmentStatus, appointmentWords, driverLateMessage, durationWords, etaWithAppointment, isAppointmentLate, lateAlertWords, lateWords, nextStopIndex, shouldAlertAppointment } from "./appointments.js";

// Rio Panjeta Trucking, load 4903116-1: delivery 1771 Oldmans Creek Road, Swedesboro NJ, Dec 10 10:30 AM EST.
const nj = { latitude: 39.74, longitude: -75.33, timeZone: null, appointmentAt: "2026-12-10T15:30:00Z" };
const pickup = { latitude: 43.65, longitude: -79.38, timeZone: null, appointmentAt: "2026-12-09T13:00:00Z" };
const load = { status: "in_transit" as const, stopIndex: 1, pickup, delivery: nj, intermediateStops: [] };
const at = (iso: string) => new Date(iso).getTime();

describe("nextStopIndex", () => {
  it("is the stop the load is heading to, or none at a stop or when ended", () => {
    expect(nextStopIndex("invited", 0, 0)).toBe(0);
    expect(nextStopIndex("tracking", 0, 2)).toBe(0);
    expect(nextStopIndex("in_transit", 1, 0)).toBe(1);
    expect(nextStopIndex("in_transit", 2, 2)).toBe(2);
    expect(nextStopIndex("in_transit", 0, 0)).toBe(1);
    expect(nextStopIndex("at_pickup", 0, 0)).toBeNull();
    expect(nextStopIndex("at_delivery", 1, 0)).toBeNull();
    expect(nextStopIndex("delivered", 1, 0)).toBeNull();
  });
});

describe("appointmentStatus", () => {
  it("is missed once the appointment + 15 min grace passes and the stop isn't reached, even with no ETA", () => {
    const a = appointmentStatus(load, at("2026-12-10T16:42:00Z"));
    expect(a).toMatchObject({ state: "missed", kind: "delivery", stopIndex: 1, minutesAgo: 72, lateByMinutes: 72 });
    expect(isAppointmentLate(a)).toBe(true);
    expect(appointmentWords(load, a, { now: at("2026-12-10T16:42:00Z") })).toBe("Missed 10:30 AM EST appt · 1 h 12 min ago");
  });
  it("names the day of a missed appointment that wasn't today at the stop", () => {
    const now = at("2026-12-11T17:00:00Z");
    expect(appointmentWords(load, appointmentStatus(load, now), { now })).toBe("Missed Thu, Dec 10 · 10:30 AM EST appt · 25 h 30 min ago");
  });
  it("keeps the larger of time since and ETA lateness when missed", () => {
    const a = appointmentStatus({ ...load, eta: { at: "2026-12-10T18:00:00Z" } }, at("2026-12-10T16:00:00Z"));
    expect(a).toMatchObject({ state: "missed", minutesAgo: 30, lateByMinutes: 150 });
  });
  it("is late before the appointment when the ETA is past it + grace", () => {
    const a = appointmentStatus({ ...load, eta: { at: "2026-12-10T16:10:00Z" } }, at("2026-12-10T14:00:00Z"));
    expect(a).toMatchObject({ state: "late", lateByMinutes: 40, minutesAgo: null });
    expect(appointmentWords(load, a)).toBe("About 40 min late");
  });
  it("is on time inside the grace, and says nothing without an ETA before the appointment", () => {
    expect(appointmentStatus({ ...load, eta: { at: "2026-12-10T15:44:00Z" } }, at("2026-12-10T14:00:00Z"))).toMatchObject({ state: "on_time", lateByMinutes: 14 });
    expect(appointmentStatus(load, at("2026-12-10T15:44:00Z"))).toMatchObject({ state: "on_time", lateByMinutes: null });
    expect(appointmentWords(load, appointmentStatus(load, at("2026-12-10T15:44:00Z")))).toBeNull();
  });
  it("never says late at a stop, once delivered, or without an appointment", () => {
    const now = at("2026-12-10T20:00:00Z");
    expect(appointmentStatus({ ...load, status: "at_delivery" }, now)).toBeNull();
    expect(appointmentStatus({ ...load, status: "delivered" }, now)).toBeNull();
    expect(appointmentStatus({ ...load, delivery: { ...nj, appointmentAt: null } }, now)).toBeNull();
  });
  it("uses the pickup before pickup, and the extra stop the load is heading to", () => {
    expect(appointmentStatus({ ...load, status: "tracking", stopIndex: 0 }, at("2026-12-09T14:00:00Z"))).toMatchObject({ state: "missed", kind: "pickup", stopIndex: 0, minutesAgo: 60 });
    const extra = { kind: "pickup" as const, name: null, address: "x", latitude: 40, longitude: -80, radiusM: 500, appointmentAt: "2026-12-10T12:00:00Z" };
    expect(appointmentStatus({ ...load, stopIndex: 1, intermediateStops: [extra] }, at("2026-12-10T13:00:00Z"))).toMatchObject({ state: "missed", kind: "pickup", stopIndex: 1 });
    expect(appointmentStatus({ ...load, stopIndex: 2, intermediateStops: [extra] }, at("2026-12-10T13:00:00Z"))).toMatchObject({ state: "on_time", kind: "delivery", stopIndex: 2 });
  });
});

describe("words", () => {
  it("durations and late rounding", () => {
    expect(durationWords(40)).toBe("40 min");
    expect(durationWords(72)).toBe("1 h 12 min");
    expect(durationWords(120)).toBe("2 h");
    expect(durationWords(60 * 50)).toBe("2 d 2 h");
    expect(lateWords(38)).toBe("About 40 min late");
    expect(lateWords(1)).toBe("About 5 min late");
  });
  it("the driver's push names the stop's own time and zone", () => {
    const a = appointmentStatus({ ...load, eta: { at: "2026-12-10T16:10:00Z" } }, at("2026-12-10T14:00:00Z"))!;
    expect(driverLateMessage("4903116-1", nj, a, { now: at("2026-12-10T14:00:00Z") })).toEqual({
      title: "Load 4903116-1: running late",
      body: "Delivery appointment at 10:30 AM EST — you're running about 40 min late. Call dispatch if needed."
    });
    const m = appointmentStatus(load, at("2026-12-10T16:42:00Z"))!;
    expect(driverLateMessage("4903116-1", nj, m, { now: at("2026-12-10T16:42:00Z") }).title).toBe("Load 4903116-1: appointment missed");
    expect(driverLateMessage("4903116-1", nj, m, { now: at("2026-12-10T16:42:00Z") }).body).toBe("Delivery appointment at 10:30 AM EST — you're running about 1 h 10 min late. Call dispatch if needed.");
  });
});

describe("etaWithAppointment", () => {
  it("turns the ETA late once the appointment is missed, else leaves it", () => {
    const eta = { at: "2026-12-10T15:20:00Z", lateByMinutes: -10, late: false };
    const missed = appointmentStatus({ ...load, eta }, at("2026-12-10T16:42:00Z"));
    expect(etaWithAppointment(eta, missed)).toEqual({ ...eta, late: true, lateByMinutes: 72 });
    const fine = appointmentStatus({ ...load, eta }, at("2026-12-10T15:00:00Z"));
    expect(etaWithAppointment(eta, fine)).toBe(eta);
    expect(etaWithAppointment(null, missed)).toBeNull();
  });
});

describe("shouldAlertAppointment", () => {
  it("alerts late and freshly missed appointments, not ones missed long ago or on time", () => {
    expect(shouldAlertAppointment(appointmentStatus(load, at("2026-12-10T16:42:00Z")))).toBe(true);
    expect(shouldAlertAppointment(appointmentStatus({ ...load, eta: { at: "2026-12-10T16:10:00Z" } }, at("2026-12-10T14:00:00Z")))).toBe(true);
    expect(shouldAlertAppointment(appointmentStatus(load, at("2026-12-12T16:42:00Z")))).toBe(false);
    expect(shouldAlertAppointment(appointmentStatus(load, at("2026-12-10T15:40:00Z")))).toBe(false);
    expect(shouldAlertAppointment(null)).toBe(false);
  });
});

describe("lateAlertWords", () => {
  it("says what the alert means in the stop's zone", () => {
    const occurredAt = "2026-12-10T16:42:00Z";
    expect(lateAlertWords({ target: "delivery", missed: true, minutesAgo: 72, lateByMinutes: 72, appointmentAt: nj.appointmentAt, timeZone: "America/New_York" }, occurredAt)).toBe("Missed the delivery appointment at 10:30 AM EST · 1 h 12 min ago");
    expect(lateAlertWords({ target: "delivery", lateByMinutes: 38, appointmentAt: nj.appointmentAt, timeZone: "America/New_York" }, "2026-12-10T14:00:00Z")).toBe("About 40 min late for the delivery appointment at 10:30 AM EST");
    // Alerts raised before 2026-12-10 carry no appointment: still readable.
    expect(lateAlertWords({ target: "pickup", lateByMinutes: 25 }, occurredAt)).toBe("About 25 min late for the pickup appointment");
    expect(lateAlertWords({}, occurredAt)).toBeNull();
  });
});
