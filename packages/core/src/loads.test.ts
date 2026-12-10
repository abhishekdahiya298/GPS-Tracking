import { describe, expect, it } from "vitest";
import { advanceRoute, deliveryPunctuality, orderedStops, loadDistance, estimateLoadEta, etaPositionFresh, driverWork, isLoadPositionStale, loadSignal, nextLoadStatus, reachedExtraStops, phoneLoadTurn, type LoadStatus, type LoadStop, type PhoneQueueLoad } from "./loads.js";

// Pickup in Toronto, delivery in Montreal (about 504 km apart in a straight line).
const pickup: LoadStop = { latitude: 43.6532, longitude: -79.3832, radiusM: 500 };
const delivery: LoadStop = { latitude: 45.5019, longitude: -73.5674, radiusM: 500 };
const at = (lat: number, lon: number, accuracyM: number | null = 20) => ({ latitude: lat, longitude: lon, accuracyM });
/** About `m` meters north of a stop. */
const north = (s: LoadStop, m: number, accuracyM: number | null = 20) => at(s.latitude + m / 111_195, s.longitude, accuracyM);

describe("nextLoadStatus", () => {
  it("walks the whole trip forward", () => {
    let s = nextLoadStatus("tracking", north(pickup, 5_000), pickup, delivery);
    expect(s).toEqual({ status: "tracking", events: [] });
    s = nextLoadStatus("tracking", north(pickup, 100), pickup, delivery);
    expect(s).toEqual({ status: "at_pickup", events: ["arrived_pickup"] });
    s = nextLoadStatus("at_pickup", north(pickup, 2_000), pickup, delivery);
    expect(s).toEqual({ status: "in_transit", events: ["departed_pickup"] });
    s = nextLoadStatus("in_transit", north(delivery, 300), pickup, delivery);
    expect(s).toEqual({ status: "at_delivery", events: ["arrived_delivery"] });
    s = nextLoadStatus("at_delivery", north(delivery, 1_000), pickup, delivery);
    expect(s).toEqual({ status: "delivered", events: ["departed_delivery", "delivered"] });
  });

  it("does not flap at the edge of a stop", () => {
    // Just outside the radius but within the exit margin (500 m × 1.2 = 600 m).
    expect(nextLoadStatus("at_pickup", north(pickup, 550), pickup, delivery).status).toBe("at_pickup");
    expect(nextLoadStatus("at_delivery", north(delivery, 580), pickup, delivery).status).toBe("at_delivery");
  });

  it("ignores imprecise positions but trusts trackers without an accuracy", () => {
    expect(nextLoadStatus("tracking", north(pickup, 0, 2_000), pickup, delivery).events).toEqual([]);
    expect(nextLoadStatus("tracking", north(pickup, 0, null), pickup, delivery).status).toBe("at_pickup");
  });

  it("records what was seen when a stage is skipped", () => {
    expect(nextLoadStatus("tracking", north(delivery, 0), pickup, delivery)).toEqual({ status: "at_delivery", events: ["arrived_delivery"] });
    expect(nextLoadStatus("at_pickup", north(delivery, 0), pickup, delivery)).toEqual({ status: "at_delivery", events: ["departed_pickup", "arrived_delivery"] });
  });

  it("never changes a load that is not being tracked", () => {
    for (const s of ["invited", "delivered", "cancelled", "declined"] as const) {
      expect(nextLoadStatus(s, north(pickup, 0), pickup, delivery)).toEqual({ status: s, events: [] });
    }
  });

  it("never goes backwards", () => {
    expect(nextLoadStatus("in_transit", north(pickup, 0), pickup, delivery).status).toBe("in_transit");
  });
});

describe("estimateLoadEta", () => {
  const now = new Date("2026-11-02T12:00:00Z");
  it("estimates to delivery while in transit and flags late", () => {
    const e = estimateLoadEta("in_transit", pickup, now, { ...pickup, appointmentAt: null }, { ...delivery, appointmentAt: new Date("2026-11-02T18:00:00Z") })!;
    expect(e.target).toBe("delivery");
    expect(e.distanceM / 1000).toBeGreaterThan(640);
    expect(e.distanceM / 1000).toBeLessThan(670);
    // ~655 km at 80 km/h ≈ 8.2 h → about 20:10, more than two hours late.
    expect(e.lateByMinutes).toBeGreaterThan(120);
    expect(e.late).toBe(true);
  });

  it("estimates to pickup before arrival and is on time within the grace period", () => {
    const from = north(pickup, 10_000);
    const e = estimateLoadEta("tracking", from, now, { ...pickup, appointmentAt: new Date("2026-11-02T12:00:00Z") }, { ...delivery, appointmentAt: null })!;
    expect(e.target).toBe("pickup");
    // 13 km at 80 km/h ≈ 10 minutes: late by ~10, inside the 15-minute grace.
    expect(e.late).toBe(false);
  });

  it("has no estimate from a position on another continent, or from an old one", () => {
    const india = { latitude: 30.18, longitude: 77.28 };
    expect(estimateLoadEta("tracking", india, now, { ...pickup, appointmentAt: null }, { ...delivery, appointmentAt: null })).toBeNull();
    expect(etaPositionFresh(new Date(now.getTime() - 11 * 3_600_000), now)).toBe(true);
    expect(etaPositionFresh(new Date(now.getTime() - 48 * 3_600_000), now)).toBe(false);
  });

  it("has no estimate while at a stop or after the load ended", () => {
    for (const s of ["invited", "at_pickup", "at_delivery", "delivered"] as const) {
      expect(estimateLoadEta(s, pickup, now, { ...pickup, appointmentAt: null }, { ...delivery, appointmentAt: null })).toBeNull();
    }
  });
});

describe("isLoadPositionStale", () => {
  const now = new Date("2026-11-02T12:00:00Z");
  it("is stale without a position or after 30 minutes", () => {
    expect(isLoadPositionStale(null, now)).toBe(true);
    expect(isLoadPositionStale(new Date("2026-11-02T11:40:00Z"), now)).toBe(false);
    expect(isLoadPositionStale(new Date("2026-11-02T11:29:00Z"), now)).toBe(true);
  });
});

describe("loadSignal (driver card and load card agree)", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const at = (min: number) => ({ at: new Date(now.getTime() - min * 60_000) });
  const base = { status: "tracking" as const, trackingMode: "phone" as const, sharingStopped: false, startedAt: new Date(now.getTime() - 120 * 60_000) };

  it("a phone sending fresh positions is not location off, and its position counts (PO-4464)", () => {
    const r = loadSignal({ ...base, lastPosition: at(47), phone: { appState: "sharing", position: at(1) } }, now);
    expect(r.stale).toBe(false);
    expect(r.position?.at.getTime()).toBe(at(1).at.getTime());
  });

  it("a phone that checks in but is parked (old position) is not location off either", () => {
    expect(loadSignal({ ...base, lastPosition: at(90), phone: { appState: "sharing", position: at(90) } }, now).stale).toBe(false);
  });

  it("location off, silent or signed out phones make the load stale, even with a recent position", () => {
    for (const appState of ["location_off", "stale", "signed_out"] as const) {
      expect(loadSignal({ ...base, lastPosition: at(5), phone: { appState, position: at(5) } }, now).stale).toBe(true);
    }
  });

  it("without the phone (or no app), the load's own last position decides", () => {
    expect(loadSignal({ ...base, lastPosition: at(47) }, now).stale).toBe(true);
    expect(loadSignal({ ...base, lastPosition: at(5), phone: { appState: "no_app", position: null } }, now).stale).toBe(false);
    expect(loadSignal({ ...base, lastPosition: null, startedAt: new Date(now.getTime() - 10 * 60_000) }, now).stale).toBe(false);
  });

  it("truck loads ignore the phone", () => {
    const r = loadSignal({ ...base, trackingMode: "vehicle", lastPosition: at(47), phone: { appState: "sharing", position: at(1) } }, now);
    expect(r.stale).toBe(true);
    expect(r.position?.at.getTime()).toBe(at(47).at.getTime());
  });

  it("phone positions from before the load started, paused or finished loads don't count", () => {
    expect(loadSignal({ ...base, lastPosition: null, phone: { appState: "sharing", position: at(300) } }, now).position).toBeNull();
    const paused = loadSignal({ ...base, sharingStopped: true, lastPosition: at(47), phone: { appState: "location_off", position: at(1) } }, now);
    expect(paused).toEqual({ stale: false, position: at(47) });
    expect(loadSignal({ ...base, status: "delivered", lastPosition: at(47), phone: { appState: "sharing", position: at(1) } }, now).position).toEqual(at(47));
  });
});

describe("load distance", () => {
  const toronto = { latitude: 43.6453, longitude: -79.3806 };
  const montreal = { latitude: 45.5048, longitude: -73.5566 };
  it("uses the road route when there is one, else straight line × road factor marked estimated", async () => {
    const { loadDistance, formatLoadDistance } = await import("./loads.js");
    expect(loadDistance(541_000, toronto, montreal)).toEqual({ meters: 541_000, estimated: false });
    const est = loadDistance(null, toronto, montreal);
    expect(est.estimated).toBe(true);
    expect(est.meters).toBeGreaterThan(600_000);
    expect(formatLoadDistance({ meters: 663_000, estimated: false }, "imperial")).toBe("412 mi");
    expect(formatLoadDistance({ meters: 663_000, estimated: true }, "metric")).toBe("about 663 km");
    expect(formatLoadDistance(null, "metric")).toBeNull();
  });
});

it("keeps repeat deliveries separate and estimates every leg", () => {
  const extra = { ...pickup, ...north(pickup, 100000), kind: "delivery" as const };
  const route = orderedStops(pickup, [extra], delivery);
  expect(advanceRoute("tracking", 0, north(delivery, 0), route).events).toEqual([]);
  expect(advanceRoute("at_delivery", 1, north(extra, 1000, 501), route).index).toBe(1);
  expect(advanceRoute("at_delivery", 1, north(extra, 550), route).events).toEqual([]);
  expect(advanceRoute("at_delivery", 1, north(delivery, 0), route)).toEqual({
    index: 2, status: "at_delivery", events: ["departed_delivery", "arrived_delivery"]
  });
  expect(loadDistance(123, pickup, delivery, [extra])).toEqual({
    estimated: true, meters: loadDistance(null, pickup, extra).meters + loadDistance(null, extra, delivery).meters
  });
});

describe("reachedExtraStops", () => {
  it("nothing is reached before the first pickup", () => {
    expect(reachedExtraStops("invited", 0, 3)).toBe(0);
    expect(reachedExtraStops("tracking", 0, 3)).toBe(0);
    expect(reachedExtraStops("at_pickup", 0, 3)).toBe(0);
  });
  it("on the way to extra stop 2, extra stop 1 is reached", () => {
    expect(reachedExtraStops("in_transit", 2, 3)).toBe(1);
  });
  it("at extra stop 2, stops 1 and 2 are reached", () => {
    expect(reachedExtraStops("at_delivery", 2, 3)).toBe(2);
    expect(reachedExtraStops("at_pickup", 2, 3)).toBe(2);
  });
  it("on the way to the final delivery, every extra stop is reached", () => {
    expect(reachedExtraStops("in_transit", 4, 3)).toBe(3);
    expect(reachedExtraStops("at_delivery", 4, 3)).toBe(3);
  });
  it("no extra stops: nothing to keep, new ones can be added", () => {
    expect(reachedExtraStops("in_transit", 1, 0)).toBe(0);
  });
  it("unknown position keeps every extra stop", () => {
    expect(reachedExtraStops("in_transit", undefined, 2)).toBe(2);
  });
});

describe("deliveryPunctuality", () => {
  const appt = "2026-12-01T15:00:00Z";
  it("on time within the grace, late after it", () => {
    expect(deliveryPunctuality("delivered", "2026-12-01T15:15:00Z", appt)).toEqual({ late: false, lateByMinutes: 15 });
    expect(deliveryPunctuality("delivered", "2026-12-01T14:00:00Z", appt)).toEqual({ late: false, lateByMinutes: -60 });
    expect(deliveryPunctuality("delivered", "2026-12-01T15:16:00Z", appt)).toEqual({ late: true, lateByMinutes: 16 });
  });
  it("judges the arrival at the delivery when known, not when it left (bugs-edge E-04)", () => {
    // Arrived 30 min early, unloaded four hours: on time.
    expect(deliveryPunctuality("delivered", "2026-12-01T19:00:00Z", appt, "2026-12-01T14:30:00Z")).toEqual({ late: false, lateByMinutes: -30 });
    expect(deliveryPunctuality("delivered", "2026-12-01T15:20:00Z", appt, "2026-12-01T15:20:00Z")).toEqual({ late: true, lateByMinutes: 20 });
    // No arrival recorded (marked delivered by hand): when it ended.
    expect(deliveryPunctuality("delivered", "2026-12-01T15:16:00Z", appt, null)).toEqual({ late: true, lateByMinutes: 16 });
  });
  it("nothing to say without delivery or appointment", () => {
    expect(deliveryPunctuality("in_transit", "2026-12-01T15:16:00Z", appt)).toBeNull();
    expect(deliveryPunctuality("delivered", null, appt)).toBeNull();
    expect(deliveryPunctuality("delivered", "2026-12-01T15:16:00Z", null)).toBeNull();
  });
});

describe("driverWork (Change driver line)", () => {
  it("says on PO only for an accepted load, Request sent for one still waiting", () => {
    expect(driverWork({ reference: "PO-4461", status: "in_transit" })).toEqual({ state: "on_load", text: "on PO-4461" });
    expect(driverWork({ reference: "PO-4462", status: "invited" })).toEqual({ state: "request", text: "Request sent · PO-4462" });
    expect(driverWork(null, { reference: "PO-4462" })).toEqual({ state: "request", text: "Request sent · PO-4462" });
    expect(driverWork({ reference: "PO-4461", status: "tracking" }, { reference: "PO-4462" }).text).toBe("on PO-4461");
    expect(driverWork({ reference: "PO-4400", status: "delivered" })).toEqual({ state: "free", text: "free now" });
    expect(driverWork(null, null)).toEqual({ state: "free", text: "free now" });
  });
});

describe("phoneLoadTurn (bugs-matrix W-7)", () => {
  const T = (h: number) => new Date(Date.UTC(2026, 11, 10, 12) + h * 3_600_000);
  const l = (id: string, status: LoadStatus, over: Partial<PhoneQueueLoad> = {}): PhoneQueueLoad => ({ id, status, trackingMode: "phone", taken: true, pickupAppointmentAt: null, createdAt: T(-48), ...over });

  it("tracks the load under way; tomorrow's and next March's wait", () => {
    const r = phoneLoadTurn([l("now", "in_transit"), l("tomorrow", "invited", { pickupAppointmentAt: T(20) }), l("march", "tracking", { pickupAppointmentAt: T(2000) })]);
    expect([...r.now]).toEqual(["now"]);
    expect([...r.later].sort()).toEqual(["march", "tomorrow"]);
  });

  it("with nothing under way, the soonest pickup starts (the driver app's Today choice)", () => {
    const r = phoneLoadTurn([l("march", "invited", { pickupAppointmentAt: T(2000) }), l("tomorrow", "invited", { pickupAppointmentAt: T(20) }), l("done", "delivered")]);
    expect([...r.now]).toEqual(["tomorrow"]);
    expect([...r.later]).toEqual(["march"]);
  });

  it("one the driver started goes before one that hasn't (the driver starts it)", () => {
    const r = phoneLoadTurn([l("soon", "invited", { pickupAppointmentAt: T(2) }), l("started", "tracking", { pickupAppointmentAt: T(30) })]);
    expect([...r.now]).toEqual(["started"]);
    expect([...r.later]).toEqual(["soon"]);
  });

  it("without appointments, the oldest load goes first", () => {
    const r = phoneLoadTurn([l("b", "invited", { createdAt: T(-1) }), l("a", "invited", { createdAt: T(-5) })]);
    expect([...r.now]).toEqual(["a"]);
  });

  it("a truck load under way for the same driver keeps phone loads waiting", () => {
    const r = phoneLoadTurn([l("truck", "in_transit", { trackingMode: "vehicle" }), l("phone", "invited", { pickupAppointmentAt: T(1) })]);
    expect(r.now.size).toBe(0);
    expect([...r.later]).toEqual(["phone"]);
  });

  it("a request not answered yet is neither tracked nor waiting", () => {
    const r = phoneLoadTurn([l("req", "invited", { taken: false, pickupAppointmentAt: T(-1) }), l("own", "invited", { pickupAppointmentAt: T(5) })]);
    expect([...r.now]).toEqual(["own"]);
    expect(r.later.size).toBe(0);
  });

  it("two loads under way both track (both picked up)", () => {
    const r = phoneLoadTurn([l("a", "in_transit"), l("b", "at_pickup")]);
    expect([...r.now].sort()).toEqual(["a", "b"]);
  });
});
