import { describe, expect, it } from "vitest";
import { driverLoadHistory, carrierLoadPill, changeDriverLine, changeDriverPlan, currentLoad, isLoadDriver, driverChips, pendingRequest, filterCarrierLoads, filterDrivers, inWhen, licencePill, loadChips, loadLine, sortCarrierLoads, whenStart, whereLine, loadTag, driverWorkLine, loadRowSide, loadsByMonth } from "./carrierModel";
import type { DriverItem, LoadSummary } from "./model";

const NOW = Date.parse("2026-12-10T17:00:00Z"); // Thu Dec 10, 12:00 PM in Toronto
const stop = (address: string, name: string | null = null) => ({ name, address, latitude: 43.6, longitude: -79.6, radiusM: 300, appointmentAt: null, timeZone: "America/Toronto" });
const load = (over: Partial<LoadSummary> = {}): LoadSummary => ({
  id: "l1",
  reference: "L-2062",
  status: "in_transit",
  carrierName: null,
  customerName: "Metro Foods",
  cancelReason: null,
  routeDistanceM: null,
  driverName: "Harjit Singh",
  driverPhone: "+14165550142",
  trackingMode: "vehicle",
  vehicle: { id: "v1", name: "Truck 101" },
  pickup: stop("6300 Kennedy Road, Mississauga, ON L5T 2Z1, Canada", "Peel Cold Storage"),
  delivery: stop("1 Rue Notre-Dame, Montréal, QC H2Y 1B5, Canada"),
  lastPosition: null,
  sharingStopped: false,
  stale: false,
  eta: null,
  hasShipperLink: false,
  createdAt: "2026-12-09T10:00:00Z",
  updatedAt: "2026-12-10T16:00:00Z",
  ...over
});
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const driver = (over: Partial<DriverItem> = {}): DriverItem => ({
  id: "d1",
  name: "Harjit Singh",
  phone: "+14165550142",
  licenseNumber: null,
  licenseExpiresOn: "2027-06-01",
  status: "active",
  vehicle: null,
  link: { state: "active", at: null },
  load: null,
  where: { latitude: 44.25, longitude: -76.95, at: iso(20_000), source: "phone", phoneOff: false },
  app: { state: "sharing", speedKph: 80, batteryPct: 80, charging: false, lastReportAt: iso(30_000), locationAskedAt: null, canNotify: true },
  ...over
});

describe("driver chips (F3)", () => {
  const list = [
    driver({ id: "a", load: load() }),
    driver({ id: "b", name: "Priya Nair", app: { ...driver().app, speedKph: 0, state: "sharing" } }),
    driver({ id: "c", name: "Manpreet Gill", app: { ...driver().app, state: "location_off" }, licenseExpiresOn: "2026-12-01" }),
    driver({ id: "d", name: "Simran Sandhu", link: { state: "pending", at: iso(2 * 86_400_000) }, where: null, app: { ...driver().app, state: "no_app", lastReportAt: null } })
  ];

  it("counts each chip", () => {
    const c = Object.fromEntries(driverChips(list, NOW).map((x) => [x.key, x.count]));
    expect(c.all).toBe(4);
    expect(c.driving).toBe(1);
    expect(c.off).toBe(1);
    expect(c.waiting).toBe(1);
    expect(c.licence).toBe(1);
    // Free: everyone accepted without a load (not the pending invite).
    expect(c.no_load).toBe(2);
    // On a load: the driver with an accepted load.
    expect(c.on_load).toBe(list.filter((d) => d.load && d.load.status !== "invited").length);
  });

  it("orders the chips for a dispatcher: All, On a load, Free, then by movement", () => {
    expect(driverChips(list, NOW).map((x) => x.label).slice(0, 5)).toEqual(["All", "On a load", "Free", "Driving", "Stopped"]);
  });

  it("tags a driver with their load, Free, or nothing while a request waits", () => {
    const withLoad = list.find((d) => d.load && d.load.status !== "invited");
    if (withLoad) expect(loadTag(withLoad)).toMatchObject({ label: `On ${withLoad.load!.reference}`, loadId: withLoad.load!.id });
    expect(loadTag(driver({ id: "f" }))).toEqual({ label: "Free", tone: "quiet", loadId: null });
    expect(loadTag(driver({ id: "p", link: { state: "pending", at: null } }))).toBeNull();
  });

  it("filters by chip and searches name, phone, truck and load", () => {
    expect(filterDrivers(list, "off", "", NOW).map((d) => d.id)).toEqual(["c"]);
    expect(filterDrivers(list, "all", "priya", NOW).map((d) => d.id)).toEqual(["b"]);
    expect(filterDrivers(list, "all", "L-2062", NOW).map((d) => d.id)).toEqual(["a"]);
    expect(filterDrivers(list, "all", "555-0142", NOW)).toHaveLength(4);
  });

  it("warns about the licence only near the end", () => {
    const today = new Date(NOW);
    expect(licencePill("2027-06-01", today)).toBeNull();
    expect(licencePill(null, today)).toBeNull();
    expect(licencePill("2026-12-22", today)).toMatchObject({ label: "Licence expires in 12 days", tone: "warn" });
    expect(licencePill("2026-12-11", today)?.label).toBe("Licence expires in 1 day");
    expect(licencePill("2026-12-01", today)).toMatchObject({ label: "Licence expired", tone: "bad" });
  });

  it("says Last seen once the position is not live", () => {
    expect(whereLine(driver(), "Hwy 401 E, Greater Napanee, ON K7R 3L1", NOW)).toEqual({ text: "Hwy 401 E, Greater Napanee, ON K7R 3L1", ago: "just now", source: "phone" });
    const off = driver({ app: { ...driver().app, state: "location_off" }, where: { ...driver().where!, at: iso(40 * 60_000) } });
    expect(whereLine(off, "Hwy 400 N, Barrie, ON", NOW)).toMatchObject({ text: "Last seen: Hwy 400 N, Barrie, ON", ago: "40 min ago" });
    expect(whereLine(driver(), null, NOW)?.text).toBe("Location received");
    expect(whereLine(driver({ where: null }), null, NOW)).toBeNull();
  });
});

describe("load chips (F2)", () => {
  const list = [
    load({ id: "1" }),
    load({ id: "2", status: "at_pickup" }),
    load({ id: "3", status: "invited", driverName: null, vehicle: null }),
    load({ id: "4", status: "invited" }),
    load({ id: "5", status: "delivered", paperwork: { requiredDone: 1, requiredCount: 2, missing: 1, docs: 1 } }),
    load({ id: "6", status: "cancelled" })
  ];

  it("counts each chip, cancelled left out", () => {
    const c = Object.fromEntries(loadChips(list).map((x) => [x.key, x.count]));
    expect(c).toEqual({ all: 5, heading: 0, at_pickup: 1, transit: 1, at_delivery: 0, road: 1, late: 0, needs_driver: 1, waiting: c.waiting, later: c.later, delivered: 1, cancelled: 1, paperwork: 1, archived: 0 });
    // The invited load is under exactly one of the two: waiting when its pickup is due, later when it is ahead.
    expect((c.waiting ?? 0) + (c.later ?? 0)).toBe(1);
    expect(loadChips(list)[0]!.tone).toBe("quiet");
  });

  it("an archived load is only under Archived; late and cancelled have their own chips", () => {
    const arch = { ...list[0]!, id: "9", status: "delivered" as const, archivedAt: "2026-12-09T00:00:00Z" };
    expect(filterCarrierLoads([arch], "all")).toHaveLength(0);
    expect(filterCarrierLoads([arch], "delivered")).toHaveLength(0);
    expect(filterCarrierLoads([arch], "archived")).toHaveLength(1);
    expect(filterCarrierLoads([{ ...list[0]!, status: "in_transit" as const, late: true }], "late")).toHaveLength(1);
    expect(filterCarrierLoads([{ ...list[0]!, status: "delivered" as const, late: true }], "late")).toHaveLength(0);
    expect(filterCarrierLoads([{ ...list[0]!, status: "declined" as const }], "cancelled")).toHaveLength(1);
  });

  it("This week leaves next week's pickup out; a load under way always shows", () => {
    const base = list[0]!;
    const next = { ...base, status: "invited" as const, pickup: { ...base.pickup, appointmentAt: "2026-12-16T15:00:00Z" } };
    expect(inWhen(next, "week", NOW, "America/Toronto")).toBe(false);
    expect(inWhen(next, "today", NOW, "America/Toronto")).toBe(false);
    expect(inWhen(next, "any", NOW, "America/Toronto")).toBe(true);
    expect(inWhen({ ...base, status: "in_transit" as const }, "today", NOW, "America/Toronto")).toBe(true);
  });

  it("sorts by load number when asked", () => {
    const a = { ...list[0]!, id: "a", reference: "L-10" };
    const b = { ...list[0]!, id: "b", reference: "L-9" };
    expect(sortCarrierLoads([a, b], "ref").map((l) => l.id)).toEqual(["b", "a"]);
  });

  it("filters and searches", () => {
    expect(filterCarrierLoads(list, "needs_driver").map((l) => l.id)).toEqual(["3"]);
    expect(filterCarrierLoads(list, "all", "montréal")).toHaveLength(5);
    expect(filterCarrierLoads(list, "all", "peel cold")).toHaveLength(5);
    expect(filterCarrierLoads(list, "all", "nothing")).toHaveLength(0);
  });
});

describe("when", () => {
  const tz = "America/Toronto";
  it("starts today, this week (Monday) and this month at local midnight", () => {
    expect(new Date(whenStart("today", NOW, tz)).toISOString()).toBe("2026-12-10T05:00:00.000Z");
    expect(new Date(whenStart("week", NOW, tz)).toISOString()).toBe("2026-12-07T05:00:00.000Z");
    expect(new Date(whenStart("month", NOW, tz)).toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(whenStart("any", NOW, tz)).toBe(-Infinity);
  });
  it("keeps open loads, and finished ones inside the window", () => {
    expect(inWhen(load({ updatedAt: "2026-11-01T00:00:00Z" }), "today", NOW, tz)).toBe(true);
    expect(inWhen(load({ status: "delivered", updatedAt: "2026-12-09T20:00:00Z" }), "today", NOW, tz)).toBe(false);
    expect(inWhen(load({ status: "delivered", updatedAt: "2026-12-09T20:00:00Z" }), "week", NOW, tz)).toBe(true);
    // The delivered time wins over a later edit.
    expect(inWhen(load({ status: "delivered", endedAt: "2026-12-09T20:00:00Z", updatedAt: "2026-12-10T16:00:00Z" }), "today", NOW, tz)).toBe(false);
  });
});

describe("loadLine", () => {
  it("shows the stop and ETA with on time or late", () => {
    const eta = { target: "delivery" as const, at: "2026-12-10T21:05:00Z", distanceM: 1000, lateByMinutes: -10, late: false };
    const multi = load({ intermediateStops: [{ ...stop("Kingston, ON"), kind: "delivery" }, { ...stop("Ottawa, ON"), kind: "pickup" }], stopIndex: 1, eta });
    const l = loadLine(multi, NOW);
    expect(l.text).toMatch(/^Stop 2 of 4 · ETA 4:05 PM/);
    expect(l.after).toEqual({ label: "On time", tone: "good" });
    expect(loadLine(load({ eta: { ...eta, lateByMinutes: 25, late: true } }), NOW).after).toEqual({ label: "25 min late", tone: "bad" });
  });
  it("covers the other stages", () => {
    expect(loadLine(load({ status: "at_pickup" }), NOW).text).toBe("Stop 1 of 2 · at pickup");
    expect(loadLine(load({ stale: true, trackingMode: "phone" }), NOW).text).toBe("Stop 2 of 2 · no ETA, location is off");
    expect(loadLine(load({ status: "invited" }), NOW).text).toBe("Not started");
    expect(loadLine(load({ status: "invited", pickup: { ...stop("x"), appointmentAt: "2026-12-11T13:00:00Z" } }), NOW).text).toMatch(/^Pickup .*8:00/);
    expect(loadLine(load({ status: "delivered" }), NOW).text).toMatch(/^Delivered 11:00 AM/);
  });
  it("delivered loads say late or on time against the delivery appointment", () => {
    const delivery = { ...stop("x"), appointmentAt: "2026-12-10T14:00:00Z" };
    expect(loadLine(load({ status: "delivered", endedAt: "2026-12-10T15:30:00Z", delivery, delivered: { late: true, lateByMinutes: 90 } }), NOW).after).toEqual({ label: "1 h 30 min late", tone: "bad" });
    expect(loadLine(load({ status: "delivered", endedAt: "2026-12-10T14:05:00Z", delivery, delivered: { late: false, lateByMinutes: 5 } }), NOW).after).toEqual({ label: "On time", tone: "good" });
    expect(loadLine(load({ status: "delivered", delivered: null }), NOW).after).toBeNull();
  });
});

describe("carrierLoadPill", () => {
  it("names the load's state in one word", () => {
    expect(carrierLoadPill(load())).toEqual({ label: "In transit", meaning: "in_transit" });
    expect(carrierLoadPill(load({ status: "invited", driverName: null, vehicle: null }))).toEqual({ label: "Needs a driver", meaning: "needs_driver" });
    expect(carrierLoadPill(load({ status: "invited" }))).toEqual({ label: "Starts later", meaning: "starts_later" });
    expect(carrierLoadPill(load({ eta: { target: "delivery", at: "2026-12-10T21:05:00Z", distanceM: 1, lateByMinutes: 25, late: true } })).label).toBe("Late");
    expect(carrierLoadPill(load({ stale: true, trackingMode: "phone" })).label).toBe("Location off");
    expect(carrierLoadPill(load({ status: "delivered" })).meaning).toBe("delivered");
  });
  it("late with the location off reads Late; no position yet reads Waiting for first location (2026-12-11)", () => {
    expect(carrierLoadPill(load({ stale: true, trackingMode: "phone", eta: { target: "delivery", at: "2026-12-10T21:05:00Z", distanceM: 1, lateByMinutes: 25, late: true } }))).toEqual({ label: "Late", meaning: "late" });
    expect(carrierLoadPill(load({ status: "tracking", trackingMode: "phone", lastPosition: null, eta: null }))).toEqual({ label: "Waiting for first location", meaning: "waiting" });
  });
});

describe("bugs 17 and 18 (2026-12-10)", () => {
  it("shows no chip counts while the list loads, never All 0", () => {
    expect(driverChips(null, NOW).every((c) => c.count === undefined)).toBe(true);
    expect(loadChips(undefined).every((c) => c.count === undefined)).toBe(true);
    expect(driverChips([], NOW)[0]!.count).toBe(0);
    expect(loadChips([])[0]!.count).toBe(0);
  });
  it("a load waiting for the driver's yes is a request, not the driver's load", () => {
    const waiting = load({ id: "po", reference: "PO-4470", status: "invited", vehicle: null, trackingMode: "phone" });
    const old = driver({ load: waiting });
    expect(currentLoad(old)).toBeNull();
    expect(pendingRequest(old)).toEqual({ id: "po", reference: "PO-4470", sentAt: null });
    const fresh = driver({ load: null, request: { id: "po", reference: "PO-4470", sentAt: iso(60_000) } });
    expect(currentLoad(fresh)).toBeNull();
    expect(pendingRequest(fresh)?.reference).toBe("PO-4470");
  });
  it("an accepted load is the driver's load; finished ones are not", () => {
    expect(currentLoad(driver({ load: load() }))?.reference).toBe("L-2062");
    expect(currentLoad(driver({ load: load({ status: "delivered" }) }))).toBeNull();
    expect(pendingRequest(driver({ load: load() }))).toBeNull();
  });
  it("Change driver says Request sent for a load not accepted yet, never on PO", () => {
    const waiting = load({ id: "po", reference: "PO-4462", status: "invited", vehicle: null, trackingMode: "phone" });
    expect(changeDriverLine(driver({ load: waiting }))).toEqual({ free: false, text: "No truck · Request sent · PO-4462" });
    expect(changeDriverLine(driver({ load: null, request: { id: "po", reference: "PO-4462", sentAt: null } })).text).toBe("No truck · Request sent · PO-4462");
    expect(changeDriverLine(driver({ load: load() })).text).toBe("No truck · on L-2062");
    expect(changeDriverLine(driver({ load: null }))).toEqual({ free: true, text: "No truck · free now" });
  });
  it("a driver with a request is not under No load", () => {
    const req = driver({ id: "r", request: { id: "po", reference: "PO-4470", sentAt: null } });
    expect(filterDrivers([req, driver({ id: "n" })], "no_load", "", NOW).map((d) => d.id)).toEqual(["n"]);
  });
});

describe("change driver on a load", () => {
  const truck = { id: "v2", name: "Truck 102", type: "truck", licensePlate: null, deviceId: "dev2", moving: false, speedKph: null, lastSeenAt: null };
  it("before pickup, follows the new driver's truck tracker", () => {
    const p = changeDriverPlan(load({ status: "invited", trackingMode: "phone", vehicle: null }), driver({ name: "Maria Lopez", phone: "+14165550199", vehicle: truck }));
    expect(p.patch).toEqual({ driverName: "Maria Lopez", driverPhone: "+14165550199", trackingMode: "vehicle", vehicleId: "v2" });
    expect(p.note).toContain("Truck 102");
  });
  it("before pickup, a driver with no tracker gets it on the phone", () => {
    const p = changeDriverPlan(load({ status: "tracking", trackingMode: "vehicle" }), driver({ vehicle: null }));
    expect(p.patch).toEqual({ driverName: "Harjit Singh", driverPhone: "+14165550142", trackingMode: "phone" });
  });
  it("under way keeps how the load is followed and refuses a driver who can't take it", () => {
    expect(changeDriverPlan(load({ status: "in_transit", trackingMode: "vehicle" }), driver({ vehicle: null })).patch).toBeNull();
    expect(changeDriverPlan(load({ status: "in_transit", trackingMode: "phone", vehicle: null }), driver({ phone: null })).patch).toBeNull();
    expect(changeDriverPlan(load({ status: "in_transit", trackingMode: "vehicle" }), driver({ vehicle: truck })).patch).toEqual({ driverName: "Harjit Singh", driverPhone: "+14165550142", vehicleId: "v2" });
  });
  it("knows the current driver", () => {
    expect(isLoadDriver(load(), driver())).toBe(true);
    expect(isLoadDriver(load(), driver({ name: "Other", phone: "+14165550100" }))).toBe(false);
  });
});

describe("missed appointment on the carrier's cards (2026-12-10)", () => {
  it("says Missed with the stop's time and zone instead of a green on-the-way line", async () => {
    const { loadLine, carrierLoadPill } = await import("./carrierModel");
    const nj = { name: null, address: "1771 Oldmans Creek Road, Swedesboro, NJ", latitude: 39.74, longitude: -75.33, radiusM: 500, appointmentAt: "2026-12-10T15:30:00Z" };
    const l = { id: "x", reference: "4903116-1", status: "in_transit", stale: false, sharingStopped: false, eta: null, trackingMode: "vehicle", driverName: "G", driverPhone: null, vehicle: { id: "v", name: "Truck 12" }, stopIndex: 1, intermediateStops: [], updatedAt: "2026-12-10T12:00:00Z", createdAt: "2026-12-09T12:00:00Z", pickup: { ...nj, address: "Brampton, ON", latitude: 43.7, longitude: -79.76, appointmentAt: null }, delivery: nj } as never;
    const after = Date.parse("2026-12-10T16:42:00Z");
    expect(loadLine(l, after)).toEqual({ text: "Stop 2 of 2", after: { label: "Missed 10:30 AM EST appt · 1 h 12 min ago", tone: "bad" } });
    expect(carrierLoadPill(l, after).meaning).toBe("late");
  });
});

describe("driver page: load history", () => {
  it("lists the driver's other loads newest first, without the one shown as their load now", () => {
    const rows = [
      { id: "a", createdAt: "2026-12-01T10:00:00Z" },
      { id: "now", createdAt: "2026-12-12T10:00:00Z" },
      { id: "b", createdAt: "2026-12-08T10:00:00Z" }
    ];
    expect(driverLoadHistory(rows, "now").map((l) => l.id)).toEqual(["b", "a"]);
    expect(driverLoadHistory(rows, null).map((l) => l.id)).toEqual(["now", "b", "a"]);
    expect(driverLoadHistory(rows, null, 1)).toHaveLength(1);
    expect(driverLoadHistory(undefined, "now")).toEqual([]);
  });
});

describe("driverWorkLine (Drivers list, 2026-12-17)", () => {
  it("one short line: on a load, a request waiting, an invite waiting, or free", () => {
    expect(driverWorkLine(driver({ load: load({ status: "in_transit" }) }), NOW)).toEqual({ text: expect.stringMatching(/^On L-2062 · .+ → .+/), tone: "brand" });
    expect(driverWorkLine(driver({ link: { state: "pending", at: iso(2 * 3_600_000) } }), NOW).text).toMatch(/^Invite sent/);
    expect(driverWorkLine(driver(), NOW)).toEqual({ text: "Free for a load", tone: "quiet" });
  });
});

describe("loadRowSide (compact list, 2026-12-19)", () => {
  it("says the one thing that matters now", () => {
    const eta = { target: "delivery" as const, at: "2026-12-10T21:05:00Z", distanceM: 1000, lateByMinutes: -10, late: false };
    expect(loadRowSide(load({ eta }), NOW)).toEqual({ text: expect.stringMatching(/^ETA 4:05 PM/), tone: "quiet" });
    expect(loadRowSide(load({ eta: { ...eta, late: true, lateByMinutes: 20 } }), NOW).tone).toBe("bad");
    expect(loadRowSide(load({ stale: true, trackingMode: "phone" }), NOW)).toEqual({ text: "Location off", tone: "bad" });
    expect(loadRowSide(load({ stale: true, trackingMode: "vehicle" }), NOW)).toEqual({ text: "No signal", tone: "bad" });
    expect(loadRowSide(load({ status: "delivered", endedAt: "2026-12-10T15:30:00Z", delivered: { late: true, lateByMinutes: 90 } }), NOW)).toEqual({ text: "Delivered Dec 10", tone: "bad" });
    expect(loadRowSide(load({ status: "cancelled" }), NOW).text).toBe("Cancelled");
    expect(loadRowSide(load({ status: "invited" }), NOW).text).toBe("Not started");
    // Another day: only the date, no weekday or time (the row is narrow).
    expect(loadRowSide(load({ status: "invited", pickup: { ...stop("x"), appointmentAt: "2026-12-12T10:58:00Z" } }), NOW).text).toMatch(/^Pickup (Dec 12|Tomorrow|Sat)$/);
  });
});

describe("loadsByMonth (a driver's whole history)", () => {
  it("groups newest first by the pickup month and searches number and towns", () => {
    const a = load({ id: "a", reference: "PO-1", pickup: { ...stop("Brampton, ON"), appointmentAt: "2026-12-03T14:00:00Z" } });
    const b = load({ id: "b", reference: "PO-2", pickup: { ...stop("Ottawa, ON"), appointmentAt: "2026-11-20T14:00:00Z" } });
    const c = load({ id: "c", reference: "PO-3", pickup: { ...stop("Erie, PA"), appointmentAt: "2026-12-10T14:00:00Z" } });
    const months = loadsByMonth([a, b, c]);
    expect(months.map((m) => m.title)).toEqual(["December 2026", "November 2026"]);
    expect(months[0]!.data.map((l) => l.id)).toEqual(["c", "a"]);
    expect(loadsByMonth([a, b, c], "ottawa").map((m) => m.data.map((l) => l.id))).toEqual([["b"]]);
    expect(loadsByMonth([a, b, c], "po-3")[0]!.data[0]!.id).toBe("c");
    expect(loadsByMonth([], "x")).toEqual([]);
  });
});
