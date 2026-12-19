import { describe, expect, it } from "vitest";
import { manualStage, manualStageChoices, manualStagesFor, advanceRoute, awaitingFirstLocation, deliveryPunctuality, orderedStops, loadDistance, estimateLoadEta, etaPositionFresh, driverWork, isLoadPositionStale, loadLook, loadSignal, loadSignalNote, nextLoadStatus, reachedExtraStops, reachedStopChange, phoneLoadTurn, canArchiveLoad, canDeleteLoad, endedLoadLockedFields, fcfsWindowProblem, isLoadDriverPhone, loadDriverPhones, stopDeadline, type LoadStatus, type LoadStop, type PhoneQueueLoad, loadTint } from "./loads.js";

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

  it("tracker first: the driver's truck tracker keeps a phone load live while the phone is quiet (owner 2026-12-19)", () => {
    const quiet = { appState: "location_off" as const, position: at(90) };
    // Truck reporting: not location off, and the truck's newer position is the load's.
    expect(loadSignal({ ...base, lastPosition: at(60), phone: { ...quiet, truck: { position: at(2) } } }, now)).toEqual({ stale: false, position: at(2) });
    // Truck silent too: the phone rule decides (location off).
    expect(loadSignal({ ...base, lastPosition: at(60), phone: { ...quiet, truck: { position: at(200) } } }, now).stale).toBe(true);
    // A truck position from before the load started doesn't count.
    expect(loadSignal({ ...base, startedAt: new Date(now.getTime() - 1 * 60_000), lastPosition: null, phone: { appState: "location_off", position: null, truck: { position: at(10) } } }, now)).toEqual({ stale: true, position: null });
    // No truck: unchanged.
    expect(loadSignal({ ...base, lastPosition: at(60), phone: { ...quiet, truck: null } }, now).stale).toBe(true);
  });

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

  it("a signed-in phone with no report since the load started waits for its first location, like the driver app (2026-12-11)", () => {
    const fresh = { ...base, startedAt: new Date(now.getTime() - 2 * 60_000), lastPosition: null };
    expect(loadSignal({ ...fresh, phone: { appState: "stale", position: null } }, now)).toEqual({ stale: false, position: null });
    // An old position from before the load doesn't count as a report for it.
    expect(loadSignal({ ...fresh, phone: { appState: "stale", position: at(600) } }, now).stale).toBe(false);
    // Still nothing LOAD_STALE_MINUTES after the start: stale, as in the driver app.
    expect(loadSignal({ ...fresh, startedAt: new Date(now.getTime() - 31 * 60_000), phone: { appState: "stale", position: null } }, now).stale).toBe(true);
    // Location turned off or signed out is off at once.
    expect(loadSignal({ ...fresh, phone: { appState: "location_off", position: null } }, now).stale).toBe(true);
    expect(loadSignal({ ...fresh, phone: { appState: "signed_out", position: null } }, now).stale).toBe(true);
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
  expect(loadDistance(null, pickup, delivery, [extra])).toEqual({
    estimated: true, meters: loadDistance(null, pickup, extra).meters + loadDistance(null, extra, delivery).meters
  });
  // The road route through all stops wins (owner 2026-12-18: a 3-stop load showed straight line × 1.3).
  expect(loadDistance(4_410_000, pickup, delivery, [extra])).toEqual({ estimated: false, meters: 4_410_000 });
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

describe("loadLook / loadSignalNote (web, owner app and broker app agree, 2026-12-11)", () => {
  const base = { status: "in_transit", stale: false, sharingStopped: false, hasPosition: true, late: false, missed: false };
  it("late (ETA or missed) wins over location off, no signal and paused", () => {
    expect(loadLook({ ...base, stale: true, late: true })).toBe("late");
    expect(loadLook({ ...base, sharingStopped: true, late: true })).toBe("late");
    expect(loadLook({ ...base, stale: true, late: true, missed: true })).toBe("late");
    expect(loadLook({ ...base, stale: true })).toBe("off");
    expect(loadLook({ ...base, sharingStopped: true })).toBe("off");
    expect(loadLook(base)).toBe("on_time");
  });
  it("not started waits, unless its appointment was missed", () => {
    expect(loadLook({ ...base, status: "invited", late: true })).toBe("waiting");
    expect(loadLook({ ...base, status: "invited", late: true, missed: true })).toBe("late");
    expect(loadLook({ ...base, status: "tracking", startsLater: true })).toBe("waiting");
  });
  it("no position yet: waiting for the first location before pickup, off when stale", () => {
    const first = { ...base, status: "tracking", hasPosition: false };
    expect(awaitingFirstLocation(first)).toBe(true);
    expect(loadLook(first)).toBe("waiting");
    expect(loadLook({ ...first, late: true, missed: true })).toBe("late");
    expect(loadLook({ ...first, stale: true })).toBe("off");
    expect(loadLook({ ...base, hasPosition: false })).toBe("off");
  });
  it("the second line says the location side", () => {
    const n = (o: object) => loadSignalNote({ ...base, trackingMode: "phone", ...o } as Parameters<typeof loadSignalNote>[0]);
    expect(n({ stale: true })).toBe("location_off");
    expect(n({ stale: true, trackingMode: "vehicle" })).toBe("no_signal");
    expect(n({ sharingStopped: true, stale: true })).toBe("paused");
    expect(n({ status: "tracking", hasPosition: false })).toBe("first_location");
    expect(n({})).toBeNull();
    expect(n({ status: "delivered", stale: true })).toBeNull();
    expect(n({ status: "invited", hasPosition: false })).toBeNull();
  });
});

describe("loadTint (the background of a load's row or card, fleet and broker lists)", () => {
  const base = { status: "in_transit", trackingMode: "phone" as const, stale: false, sharingStopped: false, hasPosition: true, late: false, missed: false };
  it("green on the way and delivered, blue at a stop", () => {
    expect(loadTint(base)).toBe("good");
    expect(loadTint({ ...base, status: "tracking" })).toBe("good");
    expect(loadTint({ ...base, status: "delivered", late: true })).toBe("good");
    expect(loadTint({ ...base, status: "at_pickup" })).toBe("brand");
    expect(loadTint({ ...base, status: "at_delivery" })).toBe("brand");
  });
  it("red when it needs someone: late, missed, declined, no driver, sharing stopped, phone location off", () => {
    expect(loadTint({ ...base, late: true })).toBe("bad");
    expect(loadTint({ ...base, status: "invited", late: true, missed: true })).toBe("bad");
    expect(loadTint({ ...base, status: "declined" })).toBe("bad");
    expect(loadTint({ ...base, status: "invited", needsDriver: true })).toBe("bad");
    expect(loadTint({ ...base, sharingStopped: true })).toBe("bad");
    expect(loadTint({ ...base, stale: true })).toBe("bad");
    // Late wins over a truck's "No signal" grey.
    expect(loadTint({ ...base, trackingMode: "vehicle", stale: true, late: true })).toBe("bad");
  });
  it("grey for a silent truck tracker, cancelled and not started; amber while waiting", () => {
    expect(loadTint({ ...base, trackingMode: "vehicle", stale: true })).toBe("neutral");
    expect(loadTint({ ...base, status: "cancelled" })).toBe("neutral");
    expect(loadTint({ ...base, status: "tracking", startsLater: true })).toBe("neutral");
    expect(loadTint({ ...base, status: "invited", trackingMode: "vehicle", hasPosition: false })).toBe("neutral");
    expect(loadTint({ ...base, status: "invited", hasPosition: false })).toBe("warn");
    // An ETA that is late before the driver accepted is not Late yet (loadLook).
    expect(loadTint({ ...base, status: "invited", late: true })).toBe("warn");
    expect(loadTint({ ...base, status: "tracking", hasPosition: false })).toBe("warn");
  });
});

describe("reachedStopChange (reached stops are locked whole, 2026-12-11)", () => {
  const stored = { kind: "pickup", name: "Kitchener DC", address: "1 King St, Kitchener, ON", latitude: 43.45, longitude: -80.49, radiusM: 300, appointmentAt: "2026-12-10T14:00:00.000Z", number: "PO-7", timeZone: "America/Toronto" };
  it("the same stop as forms send it back is no change", () => {
    expect(reachedStopChange(stored, { ...stored })).toBeNull();
    expect(reachedStopChange(stored, { ...stored, appointmentAt: new Date("2026-12-10T14:00:20Z") })).toBeNull();
    expect(reachedStopChange({ ...stored, name: null, number: undefined }, { ...stored, name: "", number: null })).toBeNull();
    // Older app builds leave the zone out: kept.
    expect(reachedStopChange(stored, { ...stored, timeZone: undefined })).toBeNull();
  });
  it("names what changed", () => {
    expect(reachedStopChange(stored, { ...stored, kind: "delivery" })).toBe("kind");
    expect(reachedStopChange(stored, { ...stored, latitude: 43.5 })).toBe("place");
    expect(reachedStopChange(stored, { ...stored, name: "Renamed after arrival" })).toBe("name");
    expect(reachedStopChange(stored, { ...stored, address: "2 King St, Kitchener, ON" })).toBe("address");
    expect(reachedStopChange(stored, { ...stored, appointmentAt: "2026-12-10T09:00:00.000Z" })).toBe("appointment");
    expect(reachedStopChange(stored, { ...stored, appointmentAt: null })).toBe("appointment");
    expect(reachedStopChange(stored, { ...stored, number: "PO-8" })).toBe("number");
    expect(reachedStopChange(stored, { ...stored, radiusM: 500 })).toBe("radius");
    expect(reachedStopChange(stored, { ...stored, timeZone: "America/Chicago" })).toBe("timeZone");
  });
});

describe("first come, first served stops", () => {
  it("an appointment is its own deadline", () => {
    expect(stopDeadline({ appointmentAt: "2026-12-11T15:00:00Z" })?.toISOString()).toBe("2026-12-11T15:00:00.000Z");
  });
  it("an FCFS stop is late only after the place closes", () => {
    expect(stopDeadline({ appointmentAt: "2026-12-11T12:00:00Z", fcfs: true, windowEndAt: "2026-12-11T20:00:00Z" })?.toISOString()).toBe("2026-12-11T20:00:00.000Z");
  });
  it("an FCFS stop with no closing time is never late", () => {
    expect(stopDeadline({ appointmentAt: "2026-12-11T12:00:00Z", fcfs: true })).toBeNull();
    expect(stopDeadline({ appointmentAt: null })).toBeNull();
  });
  it("checks the open hours", () => {
    expect(fcfsWindowProblem({ appointmentAt: "2026-12-11T12:00:00Z", fcfs: true, windowEndAt: "2026-12-11T20:00:00Z" })).toBeNull();
    expect(fcfsWindowProblem({ appointmentAt: "2026-12-11T12:00:00Z", fcfs: true, windowEndAt: "2026-12-11T11:00:00Z" })).toMatch(/after/);
    expect(fcfsWindowProblem({ appointmentAt: null, fcfs: true, windowEndAt: "2026-12-11T11:00:00Z" })).toMatch(/opens/);
    expect(fcfsWindowProblem({ appointmentAt: "2026-12-11T12:00:00Z", fcfs: true, windowEndAt: "2026-12-15T12:00:00Z" })).toMatch(/2 days/);
    expect(fcfsWindowProblem({ appointmentAt: "2026-12-11T12:00:00Z", fcfs: false, windowEndAt: "2026-12-11T11:00:00Z" })).toBeNull();
  });
});

describe("team loads", () => {
  it("both drivers are the load's drivers", () => {
    const l = { driverPhone: "+14165550101", coDriverPhone: "+14165550102" };
    expect(loadDriverPhones(l)).toEqual(["+14165550101", "+14165550102"]);
    expect(isLoadDriverPhone(l, "+14165550102")).toBe(true);
    expect(isLoadDriverPhone(l, "+14165550103")).toBe(false);
    expect(isLoadDriverPhone({ driverPhone: null }, null)).toBe(false);
  });
});

describe("finished loads", () => {
  it("details can change, the record of the trip cannot", () => {
    expect(endedLoadLockedFields({ customerName: "Metro", notes: "x", version: 3 })).toEqual([]);
    expect(endedLoadLockedFields({ customerName: "Metro", pickup: {}, driverPhone: "+1", vehicleId: undefined })).toEqual(["pickup", "driverPhone"]);
  });
  it("only finished loads are archived", () => {
    expect(canArchiveLoad({ status: "delivered" })).toBe(true);
    expect(canArchiveLoad({ status: "in_transit" })).toBe(false);
  });
  it("a load is deleted only if it never started", () => {
    expect(canDeleteLoad({ status: "invited", acceptedAt: null, hasPosition: false })).toBe(true);
    expect(canDeleteLoad({ status: "cancelled", acceptedAt: null, hasPosition: false })).toBe(true);
    expect(canDeleteLoad({ status: "cancelled", acceptedAt: "2026-12-01T00:00:00Z", hasPosition: false })).toBe(false);
    expect(canDeleteLoad({ status: "delivered", acceptedAt: null, hasPosition: false })).toBe(false);
    expect(canDeleteLoad({ status: "tracking", acceptedAt: null, hasPosition: true })).toBe(false);
  });
});

describe("load stage set by hand", () => {
  it("offers the other stages only while the load is under way", () => {
    expect(manualStagesFor("tracking")).toEqual(["at_pickup", "in_transit", "at_delivery"]);
    expect(manualStagesFor("in_transit")).toEqual(["tracking", "at_pickup", "at_delivery"]);
    expect(manualStagesFor("invited")).toEqual([]);
    expect(manualStagesFor("delivered")).toEqual([]);
    expect(manualStagesFor("cancelled")).toEqual([]);
  });

  it("the status pill's menu lists every stage in trip order with the current one marked", () => {
    expect(manualStageChoices("in_transit")).toEqual([
      { stage: "tracking", label: "Heading to pickup", current: false },
      { stage: "at_pickup", label: "At pickup", current: false },
      { stage: "in_transit", label: "In transit", current: true },
      { stage: "at_delivery", label: "At delivery", current: false }
    ]);
    expect(manualStageChoices("tracking").filter((c) => c.current).map((c) => c.stage)).toEqual(["tracking"]);
    // No menu before the driver accepts or once the load ended.
    for (const s of ["invited", "delivered", "cancelled", "declined"] as const) expect(manualStageChoices(s)).toEqual([]);
  });

  it("a load stuck on 'heading to pickup' becomes in transit to the delivery", () => {
    expect(manualStage("tracking", 0, 2, "in_transit")).toEqual({ status: "in_transit", index: 1, events: ["departed_pickup"] });
    expect(manualStage("at_pickup", 0, 2, "in_transit")).toEqual({ status: "in_transit", index: 1, events: ["departed_pickup"] });
  });

  it("keeps the stop already reached on a multi-stop route", () => {
    expect(manualStage("at_delivery", 2, 4, "in_transit")).toEqual({ status: "in_transit", index: 2, events: [] });
    expect(manualStage("tracking", 0, 4, "in_transit")).toEqual({ status: "in_transit", index: 1, events: ["departed_pickup"] });
    expect(manualStage("tracking", 0, 4, "at_delivery")).toEqual({ status: "at_delivery", index: 3, events: ["arrived_delivery"] });
  });

  it("goes back to the pickup, and refuses ended, unaccepted or unchanged loads", () => {
    expect(manualStage("in_transit", 1, 2, "tracking")).toEqual({ status: "tracking", index: 0, events: [] });
    expect(manualStage("in_transit", 1, 2, "at_pickup")).toEqual({ status: "at_pickup", index: 0, events: ["arrived_pickup"] });
    expect(manualStage("delivered", 1, 2, "in_transit")).toBeNull();
    expect(manualStage("invited", 0, 2, "in_transit")).toBeNull();
    expect(manualStage("in_transit", 1, 2, "in_transit")).toBeNull();
  });

  it("later positions carry on from the stage set by hand", () => {
    const pickup = { latitude: 34.05, longitude: -117.6, radiusM: 500 };
    const delivery = { latitude: 40.5, longitude: -74.27, radiusM: 500 };
    const stops = orderedStops(pickup, [], delivery);
    const set = manualStage("tracking", 0, 2, "in_transit")!;
    const step = advanceRoute(set.status, set.index, { latitude: 40.5, longitude: -74.27, accuracyM: 10 }, stops);
    expect(step.status).toBe("at_delivery");
  });
});
