import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { companyTime, compassPoint, coordsText, countByFilter, displayName, fleetState, freshnessLine, hasStaleFix, selectDevices, sheetFacts, sheetHeadline, statusLine, timeAgo, untrackedVehicles, vehicleFacts, type FleetDevice } from "./model";

const NOW = Date.parse("2026-10-09T12:00:00Z");
const ago = (s: number) => new Date(NOW - s * 1000).toISOString();
function device(over: Partial<FleetDevice> & { speed?: number | null; ignition?: boolean | null } = {}): FleetDevice {
  const { speed = 0, ignition = null, ...rest } = over;
  return {
    deviceId: "d1",
    model: "FTM880",
    name: null,
    deviceStatus: "active",
    vehicle: { id: "v1", name: "Truck 1", licensePlate: "ABC 123", type: "truck" },
    connectivity: "online",
    lastSeenAt: ago(30),
    location: { latitude: 43.5, longitude: -79.6, speedKph: speed, headingDeg: 90, altitudeM: null, ignition, motion: null, recordedAt: ago(30), receivedAt: ago(29) },
    ...rest
  };
}
// fleetState defaults "now" to the clock: pin it to the fixtures' time.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});
const fmt = (kph: number | null) => (kph === null ? "-" : `${Math.round(kph / 1.609344)} mph`);

describe("fleetState (must match the web app)", () => {
  it("covers the four states and trackers that never reported", () => {
    expect(fleetState(device({ speed: 60 }))).toBe("moving");
    expect(fleetState(device({ speed: 5 }))).toBe("moving");
    expect(fleetState(device({ speed: 4.9, ignition: true }))).toBe("idle");
    expect(fleetState(device({ speed: 0, ignition: false }))).toBe("stopped");
    expect(fleetState(device({ speed: 0, ignition: null }))).toBe("stopped");
    expect(fleetState(device({ speed: 80, connectivity: "offline" }))).toBe("offline");
    expect(fleetState(device({ connectivity: "never_seen", location: null }))).toBe("never_seen");
    expect(fleetState(device({ connectivity: "offline", location: null }))).toBe("offline");
    // Reporting without a GPS position yet: Stopped like the website (core trackerLiveState), not "never seen".
    expect(fleetState(device({ connectivity: "online", location: null }))).toBe("stopped");
    expect(fleetState(device({ connectivity: "online", location: null, powerV: 0.3 }))).toBe("power_cut");
    expect(fleetState(device({ connectivity: "never_seen", location: null, lastSeenAt: null }))).toBe("never_seen");
  });
  it("shows a silent trailer as parked (unhooked), not offline", () => {
    const trailer = { id: "t", name: "Trailer 7", licensePlate: null, type: "trailer" };
    expect(fleetState(device({ vehicle: trailer, connectivity: "offline" }))).toBe("parked");
    expect(fleetState(device({ vehicle: trailer, connectivity: "offline", location: null }))).toBe("parked");
    expect(fleetState(device({ vehicle: trailer, speed: 60 }))).toBe("moving");
    expect(statusLine(device({ vehicle: trailer, connectivity: "offline", lastSeenAt: ago(7200) }), fmt, NOW)).toBe("Unhooked · last seen 2 h ago");
  });
});

describe("list selection", () => {
  const fleet = [
    device({ deviceId: "a", vehicle: { id: "1", name: "Truck 10", licensePlate: "ZZZ 999", type: "truck" }, speed: 0, ignition: false }),
    device({ deviceId: "b", vehicle: { id: "2", name: "Truck 2", licensePlate: "ABC 123", type: "truck" }, speed: 70 }),
    device({ deviceId: "c", vehicle: null, name: "Spare tracker", connectivity: "never_seen", location: null, lastSeenAt: null }),
    device({ deviceId: "d", vehicle: { id: "4", name: "Trailer 7", licensePlate: null, type: "trailer" }, connectivity: "offline" }),
    device({ deviceId: "e", vehicle: { id: "5", name: "Truck 1", licensePlate: null, type: "truck" }, speed: 0, ignition: true })
  ];
  it("counts each filter, with never-reported trackers under Offline and parked trailers under Stopped", () => {
    expect(countByFilter(fleet)).toEqual({ all: 5, moving: 1, idle: 1, stopped: 2, offline: 1 });
    expect(selectDevices(fleet, "stopped", "").map((d) => d.deviceId)).toEqual(["a", "d"]);
  });
  it("puts active vehicles first, then sorts names the way people read numbers", () => {
    expect(selectDevices(fleet, "all", "").map((d) => d.deviceId)).toEqual(["b", "e", "a", "d", "c"]);
    const trucks = [device({ deviceId: "x", vehicle: { id: "x", name: "Truck 10", licensePlate: null, type: "truck" } }), device({ deviceId: "y", vehicle: { id: "y", name: "Truck 2", licensePlate: null, type: "truck" } })];
    expect(selectDevices(trucks, "all", "").map((d) => d.deviceId)).toEqual(["y", "x"]);
  });
  it("filters by status and searches name, plate and tracker name without caring about case", () => {
    expect(selectDevices(fleet, "offline", "").map((d) => d.deviceId)).toEqual(["c"]);
    expect(selectDevices(fleet, "all", "abc").map((d) => d.deviceId)).toEqual(["b"]);
    expect(selectDevices(fleet, "all", "  SPARE ").map((d) => d.deviceId)).toEqual(["c"]);
    expect(selectDevices(fleet, "moving", "truck 10")).toEqual([]);
  });
  it("counts trackers only (core countFleet); a phone shows under All but no status chip", () => {
    const phone = device({ deviceId: "p", vehicle: null, name: "Priya's phone", speed: 90, kind: "phone" });
    expect(countByFilter([...fleet, phone])).toEqual({ all: 5, moving: 1, idle: 1, stopped: 2, offline: 1 });
    expect(selectDevices([...fleet, phone], "all", "").map((d) => d.deviceId)).toContain("p");
    expect(selectDevices([...fleet, phone], "moving", "").map((d) => d.deviceId)).toEqual(["b"]);
  });
  it("does not change the list it was given", () => {
    const before = fleet.map((d) => d.deviceId);
    selectDevices(fleet, "all", "");
    expect(fleet.map((d) => d.deviceId)).toEqual(before);
  });
  it("names a tracker without a vehicle by its own name, then its model", () => {
    expect(displayName(device({ vehicle: null, name: "Spare" }))).toBe("Spare");
    expect(displayName(device({ vehicle: null, name: null }))).toBe("FTM880");
    expect(displayName(device({ vehicle: null, name: null, model: null }))).toBe("Unnamed tracker");
  });
});

describe("wording", () => {
  it("says how long ago in plain words", () => {
    expect(timeAgo(ago(5), NOW)).toBe("just now");
    expect(timeAgo(ago(-120), NOW)).toBe("just now");
    expect(timeAgo(ago(60), NOW)).toBe("1 min ago");
    expect(timeAgo(ago(59 * 60), NOW)).toBe("59 min ago");
    expect(timeAgo(ago(3 * 3600), NOW)).toBe("3 h ago");
    expect(timeAgo(ago(26 * 3600), NOW)).toBe("1 day ago");
    expect(timeAgo(ago(5 * 86400), NOW)).toBe("5 days ago");
    expect(timeAgo(null, NOW)).toBe("never");
    expect(timeAgo("not a date", NOW)).toBe("unknown");
  });
  it("turns a heading into a compass point", () => {
    expect([0, 44, 90, 180, 270, 337, 360, -45].map(compassPoint)).toEqual(["N", "NE", "E", "S", "W", "NW", "N", "NW"]);
    expect(compassPoint(null)).toBeNull();
  });
  it("writes one status line per state", () => {
    expect(statusLine(device({ speed: 96.56 }), fmt, NOW)).toBe("60 mph E · just now");
    expect(statusLine(device({ speed: 0, ignition: true, lastSeenAt: ago(300), location: { ...device().location!, speedKph: 0, ignition: true, recordedAt: ago(300) } }), fmt, NOW)).toBe("Engine on · 5 min ago");
    expect(statusLine(device({ speed: 0, ignition: false }), fmt, NOW)).toBe("Parked · just now");
    expect(statusLine(device({ connectivity: "offline", lastSeenAt: ago(7200) }), fmt, NOW)).toBe("Last seen 2 h ago");
    expect(statusLine(device({ connectivity: "never_seen", location: null, lastSeenAt: null }), fmt, NOW)).toBe("Waiting for the first report");
  });
});

describe("vehicle card facts", () => {
  const base = { deviceId: "d1", model: "FMC920", name: null, deviceStatus: "active", connectivity: "online" as const, lastSeenAt: "2026-11-14T10:00:00Z" };
  const loc = (o: Partial<NonNullable<FleetDevice["location"]>>) => ({ latitude: 43.51321, longitude: -79.88214, speedKph: 0, headingDeg: null, altitudeM: null, ignition: null, motion: null, recordedAt: "2026-11-14T10:00:00Z", receivedAt: "2026-11-14T10:00:00Z", ...o });

  it("shows only what the tracker sent", () => {
    const d: FleetDevice = { ...base, vehicle: { id: "v", name: "Truck 101", licensePlate: "ABC 123", type: "truck" }, location: loc({ speedKph: 72, headingDeg: 62, ignition: true }) };
    expect(vehicleFacts(d).map((f) => f.label)).toEqual(["Ignition on", "NE 62°", "ABC 123"]);
    const silent: FleetDevice = { ...base, vehicle: { id: "v", name: "Truck 9", licensePlate: null, type: "truck" }, location: loc({}) };
    expect(vehicleFacts(silent)).toEqual([]);
  });

  it("labels trailers and never shows a heading when standing", () => {
    const t: FleetDevice = { ...base, vehicle: { id: "t", name: "Trailer 201", licensePlate: null, type: "trailer" }, location: loc({ speedKph: 0, headingDeg: 90, ignition: true }) };
    expect(vehicleFacts(t).map((f) => f.key)).toEqual(["trailer"]);
  });

  it("writes coordinates and freshness", () => {
    const d: FleetDevice = { ...base, vehicle: null, location: loc({}) };
    expect(coordsText(d)).toBe("Location received");
    expect(freshnessLine(d, Date.parse("2026-11-14T10:05:00Z"))).toBe("Updated 5 min ago");
    expect(freshnessLine({ ...d, connectivity: "offline", lastSeenAt: "2026-11-14T04:00:00Z" }, Date.parse("2026-11-14T10:00:00Z"))).toBe("Last seen 6 h ago");
  });
});

describe("vehicle sheet", () => {
  const at = Date.parse("2026-11-14T10:00:30Z");
  const d: FleetDevice = { deviceId: "d", model: null, name: null, deviceStatus: "active", connectivity: "online", lastSeenAt: "2026-11-14T10:00:00Z", vehicle: { id: "v", name: "Truck 101", licensePlate: null, type: "truck" }, location: { latitude: 43.5, longitude: -79.9, speedKph: 72, headingDeg: 62, altitudeM: null, ignition: true, motion: true, recordedAt: "2026-11-14T10:00:00Z", receivedAt: "2026-11-14T10:00:00Z" } };

  it("fills the four tiles from real readings", () => {
    expect(sheetFacts(d, at)).toEqual({ ignition: "On", motion: "Moving", gps: { value: "Live", fresh: true }, tracker: { value: "Online", online: true } });
    const old = sheetFacts({ ...d, connectivity: "offline", location: { ...d.location!, speedKph: 0, ignition: null, motion: null } }, Date.parse("2026-11-14T16:00:00Z"));
    expect(old).toEqual({ ignition: "—", motion: "—", gps: { value: "6 h old", fresh: false }, tracker: { value: "Offline", online: false } });
  });

  it("says what the vehicle is doing", () => {
    expect(sheetHeadline(d, at)).toEqual({ title: "Driving north-east", detail: "Heading 62°" });
    expect(sheetHeadline({ ...d, location: { ...d.location!, speedKph: 0 } }, at).title).toBe("Engine on, standing");
  });
});

describe("online tracker with an old GPS position", () => {
  // TRAILER-203, 2026-11-18: reporting every few seconds while uploading two-day-old records at 49 mph.
  const backlog = device({ speed: 79, ignition: true, location: { latitude: 43.02, longitude: -77.49, speedKph: 79, headingDeg: 305, altitudeM: null, ignition: true, motion: true, recordedAt: ago(2 * 86400), receivedAt: ago(4) } });
  it("is never Moving or Idling, and says the GPS is not current", () => {
    expect(fleetState(backlog, NOW)).toBe("stopped");
    expect(hasStaleFix(backlog, NOW)).toBe(true);
    expect(statusLine(backlog, fmt, NOW)).toBe("No current GPS · last fix 2 days ago");
    expect(freshnessLine(backlog, NOW)).toBe("No current GPS · last fix 2 days ago");
    expect(sheetHeadline(backlog, NOW).title).toBe("No current GPS");
    const facts = sheetFacts(backlog, NOW);
    expect(facts.ignition).toBe("—");
    expect(facts.motion).toBe("—");
    expect(facts.gps.fresh).toBe(false);
    expect(facts.tracker.online).toBe(true);
  });
  it("an hourly record from a parked truck is still current; offline trackers stay offline", () => {
    expect(hasStaleFix(device({ location: { ...device().location!, recordedAt: ago(55 * 60) } }), NOW)).toBe(false);
    expect(hasStaleFix({ ...backlog, connectivity: "offline" }, NOW)).toBe(false);
    expect(fleetState({ ...backlog, connectivity: "offline" }, NOW)).toBe("offline");
  });
});

it("shows Power cut for a truck whose power to the tracker is gone", () => {
  const at = new Date().toISOString();
  const loc = { latitude: 43, longitude: -79, speedKph: 0, headingDeg: null, altitudeM: null, ignition: false, motion: false, recordedAt: at, receivedAt: at };
  const truck = { id: "v", name: "T1", licensePlate: null, type: "truck" };
  expect(fleetState({ connectivity: "online", location: loc, vehicle: truck, powerV: 5.7 })).toBe("power_cut");
  expect(fleetState({ connectivity: "offline", location: loc, vehicle: truck, powerV: 0 })).toBe("power_cut");
  expect(fleetState({ connectivity: "online", location: loc, vehicle: truck, powerV: 12.6 })).toBe("stopped");
  expect(fleetState({ connectivity: "online", location: { ...loc, speedKph: 60 }, vehicle: truck, powerV: 5 })).toBe("moving");
  // A trailer has no power of its own: never Power cut.
  expect(fleetState({ connectivity: "offline", location: loc, vehicle: { ...truck, type: "trailer" }, powerV: 0 })).toBe("parked");
  // Older servers send no voltage.
  expect(fleetState({ connectivity: "offline", location: loc, vehicle: truck })).toBe("offline");
});

it("follows the website: a driving truck silent 15 min is No signal; a parked fix stays true", () => {
  const now = Date.parse("2026-12-09T18:00:00Z");
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  const truck = { id: "v", name: "T", licensePlate: null, type: "truck" };
  const loc = (speedKph: number, min: number) => ({ latitude: 43, longitude: -79, speedKph, headingDeg: null, altitudeM: null, ignition: speedKph > 0, motion: null, recordedAt: ago(min), receivedAt: ago(min) });
  expect(fleetState({ connectivity: "online", lastSeenAt: ago(20), location: loc(90, 20), vehicle: truck }, now)).toBe("offline");
  expect(fleetState({ connectivity: "online", lastSeenAt: ago(5), location: loc(90, 5), vehicle: truck }, now)).toBe("moving");
  const parked = { connectivity: "online" as const, lastSeenAt: ago(10), location: loc(0, 180), vehicle: truck };
  expect(fleetState(parked, now)).toBe("stopped");
  expect(hasStaleFix(parked, now)).toBe(false);
});

describe("vehicles with no tracker", () => {
  const dev = (vehicleId: string) => ({ deviceId: `d-${vehicleId}`, model: null, name: null, deviceStatus: "active", vehicle: { id: vehicleId, name: "x", licensePlate: null, type: "truck" }, connectivity: "online" as const, lastSeenAt: null, location: null });
  const list = [
    { id: "1", name: "Truck 10", licensePlate: "ABC 123", type: "truck", devices: [{ id: "t1" }] },
    { id: "2", name: "Truck 9", licensePlate: null, type: "truck", devices: [] },
    { id: "3", name: "Trailer 2", licensePlate: "TRL 2", type: "trailer" },
    { id: "4", name: "Truck 11", licensePlate: null, type: "truck", devices: [] },
    { id: "5", name: "Old truck", licensePlate: null, type: "truck", devices: [], status: "inactive" }
  ];
  it("lists the vehicles with no tracker and nothing on the map, A to Z", () => {
    expect(untrackedVehicles(list, []).map((v) => v.name)).toEqual(["Trailer 2", "Truck 9", "Truck 11"]);
  });
  it("leaves out a vehicle whose tracker reports, keeps one followed by its driver's phone (marked)", () => {
    expect(untrackedVehicles(list, [dev("4")]).map((v) => v.id)).toEqual(["3", "2"]);
    const phone = { ...dev("4"), kind: "phone" as const };
    const out = untrackedVehicles(list, [phone]);
    expect(out.map((v) => v.id)).toEqual(["3", "2", "4"]);
    expect(out.find((v) => v.id === "4")?.onPhone).toBe(true);
    // Newer servers say the vehicle's device is a phone.
    expect(untrackedVehicles([{ id: "9", name: "Truck 1", licensePlate: null, type: "truck", devices: [{ id: "p", kind: "phone" }] }], [])[0]?.onPhone).toBe(true);
  });
  it("searches by name or plate", () => {
    expect(untrackedVehicles(list, [], "trl").map((v) => v.id)).toEqual(["3"]);
  });
});

describe("times on owner screens name the company's zone", () => {
  const NOW = Date.parse("2026-12-16T18:00:00Z");
  it("today: the clock with the zone's letters; another day: the day too", () => {
    expect(companyTime("2026-12-16T15:40:00Z", "America/Toronto", "12h", NOW)).toBe("10:40 AM EST");
    expect(companyTime("2026-12-11T10:25:00Z", "America/Toronto", "12h", NOW)).toBe("Fri, Dec 11 · 5:25 AM EST");
    expect(companyTime("2026-12-11T10:25:00Z", "America/Chicago", "12h", NOW)).toBe("Fri, Dec 11 · 4:25 AM CST");
  });
  it("follows the company's 24-hour clock and summer time", () => {
    expect(companyTime("2026-12-16T15:40:00Z", "America/Toronto", "24h", NOW)).toBe("10:40 EST");
    expect(companyTime("2026-07-03T15:40:00Z", "America/Toronto", "12h", Date.parse("2026-07-03T18:00:00Z"))).toBe("11:40 AM EDT");
  });
});
