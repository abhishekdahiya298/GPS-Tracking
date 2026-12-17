import { describe, expect, it } from "vitest";
import { vehicleLiveState } from "@rio-gps/core/vehicle-status";
import { replayHeading, turnHeading, edgeRows, isVehicleTracker, bearing, catchUp, compass, csvSafe, GLIDE_MIN_MS, glideMs, hasStaleFix, iconName, iconNames, indexAtTime, isPowerCut, lerpLngLat, lineLngLat, mapState, noTruckPower, quickRange, shouldAnimate, stateBucket, timeline, trackStats, fleetCountLine, shownUntracked, trackerOffer, untrackedVehicles } from "./fleet-model";

const now = Date.parse("2026-09-25T12:00:00Z");
const loc = (speedKph: number | null, ignition: boolean | null = null) => ({ latitude: 0, longitude: 0, speedKph, headingDeg: 0, altitudeM: null, ignition, motion: null, recordedAt: "2026-09-25T11:59:00Z", receivedAt: "2026-09-25T11:59:00Z" });

describe("map status = the shared rule (Vehicles, GPS devices, console)", () => {
  const truck = { type: "truck" };
  it("a truck with no power is Power cut, standing or silent; its own chip", () => {
    expect(mapState({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(0), vehicle: truck, powerV: 0 }, now, 16_200)).toBe("power_cut");
    expect(mapState({ lastSeenAt: "2026-09-20T11:59:00Z", location: loc(0), vehicle: truck, powerV: 6 }, now, 16_200)).toBe("power_cut");
    expect(stateBucket("power_cut")).toBe("power_cut");
  });
  it("matches core vehicleLiveState for the same input", () => {
    const cases = [
      { lastSeenAt: "2026-09-25T11:59:00Z", location: loc(90, true), vehicle: truck, powerV: 14 },
      { lastSeenAt: "2026-09-25T11:59:00Z", location: loc(0, true), vehicle: truck, powerV: 14 },
      { lastSeenAt: "2026-09-25T06:00:00Z", location: loc(0), vehicle: truck, powerV: 12.6 },
      { lastSeenAt: "2026-09-25T06:00:00Z", location: loc(0), vehicle: { type: "trailer" }, powerV: 0 }
    ];
    for (const d of cases) {
      const core = vehicleLiveState({ towed: d.vehicle.type === "trailer", lastSeenAt: d.lastSeenAt, fix: { recordedAt: d.location.recordedAt, speedKph: d.location.speedKph, ignition: d.location.ignition }, powerV: d.powerV }, now, 16_200);
      expect(mapState(d, now, 16_200)).toBe(core);
    }
  });
  it("phones follow the phone rule (No signal after 30 min without a check-in)", () => {
    expect(mapState({ kind: "phone", lastSeenAt: "2026-09-25T11:20:00Z", location: loc(0), vehicle: truck }, now, 16_200)).toBe("offline");
    expect(mapState({ kind: "phone", lastSeenAt: "2026-09-25T11:59:00Z", location: loc(90), vehicle: truck }, now, 16_200)).toBe("moving");
  });
  it("driving with no truck power is flagged, not a status", () => {
    expect(noTruckPower({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(90), vehicle: truck, powerV: 0 }, "moving")).toBe(true);
    expect(noTruckPower({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(90), vehicle: { type: "trailer" }, powerV: 0 }, "moving")).toBe(false);
  });
});

describe("fleet-model", () => {
  it("keeps the nearest edge markers apart and inside the available space", () => {
    const rows = [900, 800, -30, 400].map(y => ({ p: { y } }));
    expect(edgeRows(rows, 60, 168).map(r => [r.p.y, r.y])).toEqual([[-30, 60], [800, 98], [900, 136]]);
    expect(edgeRows(rows, 60, 91)).toEqual([]);
    expect(edgeRows(rows.slice(2), 60, 500).map(r => r.y)).toEqual([60, 384]);
  });
  it("keeps phone locations and unassigned devices out of the vehicle layer", () => {
    const vehicle = { id: "truck" };
    expect(isVehicleTracker({ kind: "phone", vehicle })).toBe(false);
    expect(isVehicleTracker({ kind: "phone", vehicle: null })).toBe(false);
    expect(isVehicleTracker({ kind: "tracker", vehicle: null })).toBe(false);
    expect(isVehicleTracker({ kind: "tracker", vehicle })).toBe(true);
  });
  it("mapState: a silent trailer is parked (unhooked), shown under Stopped", () => {
    const trailer = { type: "trailer" };
    expect(mapState({ lastSeenAt: "2026-09-25T08:00:00Z", location: loc(0), vehicle: trailer }, now, 600)).toBe("parked");
    expect(mapState({ lastSeenAt: "2026-09-25T08:00:00Z", location: loc(0), vehicle: { type: "truck" } }, now, 600)).toBe("offline");
    expect(mapState({ lastSeenAt: null, location: null, vehicle: trailer }, now, 600)).toBe("offline");
    expect(mapState({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(40), vehicle: trailer }, now, 600)).toBe("moving");
    expect(stateBucket("parked")).toBe("stopped");
    expect(stateBucket("offline")).toBe("offline");
  });

  it("mapState: offline from last_seen, moving by speed, idle only with the engine on", () => {
    expect(mapState({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(40) }, now, 600)).toBe("moving");
    expect(mapState({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(40, false) }, now, 600)).toBe("moving");
    expect(mapState({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(2, true) }, now, 600)).toBe("idle");
    expect(mapState({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(2, false) }, now, 600)).toBe("stopped");
    expect(mapState({ lastSeenAt: "2026-09-25T11:59:00Z", location: loc(2) }, now, 600)).toBe("stopped");
    expect(mapState({ lastSeenAt: "2026-09-25T11:40:00Z", location: loc(40) }, now, 600)).toBe("offline");
    expect(mapState({ lastSeenAt: null, location: null }, now, 600)).toBe("offline");
  });
  it("mapState: online with an old fix (backlog upload / no GNSS) never claims Moving or Idling", () => {
    // TRAILER-203, 2026-11-18: reporting every few seconds, but uploading records from two days ago at 49 mph.
    const old = { ...loc(79, true), recordedAt: "2026-09-23T12:00:00Z" };
    const d = { lastSeenAt: "2026-09-25T11:59:56Z", location: old, vehicle: { type: "trailer" } };
    expect(mapState(d, now, 3900)).toBe("stopped");
    expect(hasStaleFix(d, now, 3900)).toBe(true);
    // 55 min old fix from a parked truck on the hourly low-data profile is still current.
    const hourly = { lastSeenAt: "2026-09-25T11:05:00Z", location: { ...loc(0, false), recordedAt: "2026-09-25T11:05:00Z" } };
    expect(hasStaleFix(hourly, now, 3900)).toBe(false);
    // Offline trackers are reported as offline/parked, not as "no GPS".
    expect(hasStaleFix({ lastSeenAt: "2026-09-23T12:00:00Z", location: old }, now, 3900)).toBe(false);
    expect(hasStaleFix({ lastSeenAt: "2026-09-25T11:59:00Z", location: null }, now, 3900)).toBe(false);
  });
  it("csvSafe quotes and defuses formulas", () => {
    expect(csvSafe("Truck 1")).toBe("Truck 1");
    expect(csvSafe('a,"b"')).toBe('"a,""b"""');
    expect(csvSafe("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvSafe(-79.5)).toBe("-79.5");
    expect(csvSafe("-118.600000")).toBe("-118.600000");
    expect(csvSafe("-1+cmd")).toBe("'-1+cmd");
    expect(csvSafe(null)).toBe("");
  });
  it("compass", () => {
    expect(compass(0)).toBe("N");
    expect(compass(44)).toBe("NE");
    expect(compass(180)).toBe("S");
    expect(compass(350)).toBe("N");
    expect(compass(-90)).toBe("W");
    expect(compass(null)).toBeNull();
  });
  it("bearing", () => {
    expect(Math.round(bearing([0, 0], [0, 1]))).toBe(0);
    expect(Math.round(bearing([0, 0], [1, 0]))).toBe(90);
    expect(Math.round(bearing([0, 0], [0, -1]))).toBe(180);
  });
  it("steers across north in either direction without spinning", () => {
    expect(turnHeading(350, 10, 0.5)).toBe(0);
    expect(turnHeading(10, 350, 0.5)).toBe(0);
    expect(turnHeading(90, 180, -1)).toBe(90);
    expect(turnHeading(180, 90, 2)).toBe(90);
  });
  it("lerp endpoints and animation guard", () => {
    expect(lerpLngLat([0, 0], [10, 20], 0)).toEqual([0, 0]);
    expect(lerpLngLat([0, 0], [10, 20], 1)).toEqual([10, 20]);
    expect(lerpLngLat([0, 0], [10, 20], 0.5)).toEqual([5, 10]);
    expect(shouldAnimate([-118, 34], [-118.001, 34])).toBe(true);
    expect(shouldAnimate([-118, 34], [-117, 34])).toBe(false); // ~92 km: teleport
    expect(shouldAnimate([-118, 34], [-118, 34])).toBe(false);
  });
  it("indexAtTime binary search", () => {
    const t = [10, 20, 30, 40];
    expect(indexAtTime(t, 5)).toBe(0);
    expect(indexAtTime(t, 20)).toBe(1);
    expect(indexAtTime(t, 29)).toBe(1);
    expect(indexAtTime(t, 99)).toBe(3);
    expect(indexAtTime([], 5)).toBe(0);
  });
  it("trackStats ignores GPS jumps", () => {
    const p = (lat: number, t: string, s = 30) => ({ ...loc(s), latitude: lat, recordedAt: t });
    const s = trackStats([p(0, "2026-09-25T10:00:00Z"), p(0.01, "2026-09-25T10:01:00Z", 60), p(5, "2026-09-25T10:02:00Z")]);
    expect(s.km).toBeCloseTo(1.11, 1);
    expect(s.maxKph).toBe(60);
    expect(s.cumKm[1]).toBeCloseTo(1.11, 1);
  });
  it("quickRange", () => {
    const n = new Date("2026-09-26T02:30:00Z"); // Sep 25, 10:30 PM in Toronto; Sep 26 in UTC
    expect(quickRange("today", "America/Toronto", n).from.toISOString()).toBe("2026-09-25T04:00:00.000Z");
    expect(quickRange("yesterday", "America/Toronto", n).to?.toISOString()).toBe("2026-09-25T04:00:00.000Z");
    expect(quickRange("yesterday", "America/Toronto", n).from.toISOString()).toBe("2026-09-24T04:00:00.000Z");
    expect(quickRange("7d", "America/Toronto", n).from.toISOString()).toBe("2026-09-19T04:00:00.000Z");
    expect(quickRange("today", "UTC", n).from.toISOString()).toBe("2026-09-26T00:00:00.000Z");
    // "Yesterday" across the fall-back change is 25 hours long
    const y = quickRange("yesterday", "America/Toronto", new Date("2026-11-02T15:00:00Z"));
    expect((y.to!.getTime() - y.from.getTime()) / 3600_000).toBe(25);
  });
});

describe("iconName", () => {
  it("matches the phone app's icons", () => {
    expect(iconName("trailer", "parked")).toBe("photo-trailer-parked");
    expect(iconName("trailer", "parked", { style: "top", color: "status" })).toBe("top-trailer-parked");
    expect(iconName("trailer", "parked", { style: "pin", color: "status" })).toBe("pin-status-trailer-parked");
    expect(iconName("semi", "idle", { style: "circle", color: "type" })).toBe("circle-type-truck-idle");
    expect(iconName("other", "moving", { style: "square", color: "status" })).toBe("square-status-asset-moving");
    expect(iconName("bus", "stopped", { style: "top", color: "status" })).toBe("top-truck-stopped");
    expect(iconNames({ style: "pin", color: "status" })).toHaveLength(40);
    expect(iconNames({ style: "top", color: "type" })).toHaveLength(20);
  });
});

describe("trip timeline", () => {
  const at = (min: number, lat: number, speed: number, ign: boolean) => ({ latitude: lat, longitude: -79, speedKph: speed, headingDeg: 0, altitudeM: null, ignition: ign, motion: speed > 5, recordedAt: new Date(Date.UTC(2026, 10, 20, 6, 0) + min * 60_000).toISOString() });
  it("splits a day into trips and stops, in order", () => {
    const track = [
      ...Array.from({ length: 30 }, (_, i) => at(i, 43 + i * 0.01, 90, true)), // 30 min drive
      ...Array.from({ length: 10 }, (_, i) => at(40 + i * 6, 43.3, 0, false)), // parked an hour
      ...Array.from({ length: 20 }, (_, i) => at(110 + i, 43.3 - i * 0.01, 80, true)) // 20 min drive
    ];
    const ev = timeline(track);
    expect(ev.map((e) => e.kind)).toEqual(["trip", "stop", "trip"]);
    expect(ev[0]!.n).toBe(1);
    expect(ev[2]!.n).toBe(2);
    expect(ev[1]!.endMs - ev[1]!.startMs).toBeGreaterThan(60 * 60_000);
    expect(ev[0]!.distanceM).toBeGreaterThan(30_000);
  });
  it("calls engine-on time without moving idling, not a trip", () => {
    const track = Array.from({ length: 20 }, (_, i) => at(i, 43, 0, true));
    expect(timeline(track).map((e) => e.kind)).toEqual(["idle"]);
  });
});

describe("smooth gliding", () => {
  it("glides at the recorded pace while driving, short hop otherwise", () => {
    expect(glideMs(15_000, true)).toBe(15_000);
    expect(glideMs(200, true)).toBe(GLIDE_MIN_MS);
    expect(glideMs(10 * 60_000, true)).toBe(60_000);
    expect(glideMs(15_000, false)).toBe(GLIDE_MIN_MS);
    expect(glideMs(null, true)).toBe(GLIDE_MIN_MS);
  });
  it("compresses a long backlog so the marker catches up", () => {
    expect(catchUp([15_000, 15_000])).toEqual([15_000, 15_000]);
    const fast = catchUp(Array(10).fill(15_000));
    expect(fast.reduce((a, b) => a + b, 0)).toBeCloseTo(20_000);
  });
  it("moves at constant speed between two points", () => {
    expect(lineLngLat([0, 0], [10, 20], 0.5)).toEqual([5, 10]);
    expect(lineLngLat([0, 0], [10, 20], 2)).toEqual([10, 20]);
  });
});

describe("state-aware map status", () => {
  const now = Date.parse("2026-11-27T12:00:00Z");
  const base = { vehicle: { type: "truck" } };
  it("a parked truck stays Stopped for 4 h 30 min, without a No GPS warning", () => {
    const d = { ...base, lastSeenAt: "2026-11-27T08:30:00Z", location: { latitude: 1, longitude: 1, speedKph: 0, headingDeg: null, altitudeM: null, ignition: false, motion: false, recordedAt: "2026-11-27T08:30:00Z", receivedAt: "2026-11-27T08:30:00Z" } };
    expect(mapState(d, now, 16_200)).toBe("stopped");
    expect(hasStaleFix(d, now, 16_200)).toBe(false);
    expect(mapState({ ...d, lastSeenAt: "2026-11-27T07:00:00Z" }, now, 16_200)).toBe("offline");
  });
  it("a driving truck silent 15 min shows No signal", () => {
    const loc = { latitude: 1, longitude: 1, speedKph: 90, headingDeg: 0, altitudeM: null, ignition: true, motion: true, recordedAt: "2026-11-27T11:40:00Z", receivedAt: "2026-11-27T11:40:00Z" };
    expect(mapState({ ...base, lastSeenAt: "2026-11-27T11:40:00Z", location: loc }, now, 16_200)).toBe("offline");
    expect(mapState({ ...base, lastSeenAt: "2026-11-27T11:55:00Z", location: { ...loc, recordedAt: "2026-11-27T11:55:00Z" } }, now, 16_200)).toBe("moving");
  });
  it("power cut is shown for trucks, never for trailers", () => {
    expect(isPowerCut({ powerV: 0.2, vehicle: { type: "truck" } })).toBe(true);
    expect(isPowerCut({ powerV: 12.6, vehicle: { type: "truck" } })).toBe(false);
    expect(isPowerCut({ powerV: 0.2, vehicle: { type: "trailer" } })).toBe(false);
    expect(isPowerCut({ powerV: null, vehicle: { type: "truck" } })).toBe(false);
  });
});

describe("trip replay direction", () => {
  const fix = (longitude: number, headingDeg: number | null = null) => ({ latitude: 0, longitude, headingDeg });
  it("respects a northbound GPS heading", () => {
    expect(replayHeading([fix(1, 0), fix(2)], 0)).toBe(0);
  });
  it("skips parked fixes and retains the route direction at the end", () => {
    const points = [fix(1), fix(0.999999), fix(2), fix(2)];
    expect(replayHeading(points, 0)).toBeCloseTo(90);
    expect(replayHeading(points, 3)).toBeCloseTo(90);
    expect(replayHeading([fix(1)], 0)).toBe(0);
  });
});

describe("vehicles with no tracker", () => {
  const v = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, name, licensePlate: null as string | null, type: "truck", status: "active", trackers: 0, ...over });
  const fleet = [v("a", "Truck 10"), v("b", "Truck 2", { licensePlate: "ABC 123" }), v("c", "Truck 3", { trackers: 1 }), v("d", "Old van", { status: "inactive" }), v("e", "Trailer 7", { type: "trailer" })];

  it("lists active vehicles without a tracker, by name, and never one that reports live", () => {
    expect(untrackedVehicles(fleet, new Set()).map((x) => x.name)).toEqual(["Trailer 7", "Truck 2", "Truck 10"]);
    expect(untrackedVehicles(fleet, new Set(["a"])).map((x) => x.name)).toEqual(["Trailer 7", "Truck 2"]);
  });
  it("carries only what the row shows", () => {
    expect(untrackedVehicles(fleet, new Set())[1]).toEqual({ id: "b", name: "Truck 2", licensePlate: "ABC 123", type: "truck", onPhone: false });
  });
  it("lists a vehicle a driver's phone follows (no tracker) and counts it, so the total matches the Vehicles page", () => {
    const withPhone = [...fleet, v("f", "Truck 4", { onPhone: true })];
    const list = untrackedVehicles(withPhone, new Set());
    expect(list.find((x) => x.id === "f")).toMatchObject({ onPhone: true });
    expect(fleetCountLine(12, 31, 9)).toBe("43 vehicles · 31 without a tracker (9 on a driver's phone)");
  });
  it("shows them only under All: they are not Moving, Stopped or any other status", () => {
    const list = untrackedVehicles(fleet, new Set());
    expect(shownUntracked(list, { filter: "all", search: "", group: null })).toHaveLength(3);
    for (const f of ["moving", "idle", "stopped", "power_cut", "offline"]) expect(shownUntracked(list, { filter: f, search: "", group: null })).toEqual([]);
  });
  it("narrows by search (name or plate) and by group", () => {
    const list = untrackedVehicles(fleet, new Set());
    expect(shownUntracked(list, { filter: "all", search: "abc", group: null }).map((x) => x.id)).toEqual(["b"]);
    expect(shownUntracked(list, { filter: "all", search: " trailer ", group: null }).map((x) => x.id)).toEqual(["e"]);
    expect(shownUntracked(list, { filter: "all", search: "", group: new Set(["a", "c"]) }).map((x) => x.id)).toEqual(["a"]);
  });
  it("says the truth about the count", () => {
    expect(fleetCountLine(9, 3)).toBe("12 vehicles · 3 without a tracker");
    expect(fleetCountLine(0, 1)).toBe("1 vehicle · 1 without a tracker");
    expect(fleetCountLine(9, 0)).toBeNull();
  });
  it("offers the add button only to people who can manage vehicles, and respects the plan", () => {
    const base = { canManageVehicles: true, canAssignTrackers: true, trackersLocked: false, canSeePlans: true };
    expect(trackerOffer(base)).toBe("assign");
    expect(trackerOffer({ ...base, canManageVehicles: false })).toBeNull();
    expect(trackerOffer({ ...base, canAssignTrackers: false })).toBeNull();
    expect(trackerOffer({ ...base, trackersLocked: true, canAssignTrackers: false })).toBe("plan");
    expect(trackerOffer({ ...base, trackersLocked: true, canSeePlans: false })).toBeNull();
  });
});
