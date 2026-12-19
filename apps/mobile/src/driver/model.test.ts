import { describe, expect, it } from "vitest";
import { canAddFuel, driverDocActions, fuelTarget, timeParts, fuelLoad, paperworkOpen, stopEnds, stageChangedText, stageChoices, stopDeadlineAt, stopExpectsText, driveMarkers, loadTruckName, milesLeft, arrivalLine, minutesPastAppointment, myPosition, passwordMeter, regionFor, shortCompany, todayLoads, uniqueLoads, cityOf, deliveredWords, doneByDay, etaWords, fromLine, loadPill, progressText, routeTitle, stopClock, stopOfText, upNextLine, canFinish, driverStop, ago, currentLoad, inviteToken, paceSettings, trackingPace, mergeQueue, permissionFrom, toPoints, failReason, refreshesToday, vehicleLine, sharingStartAction, stillSharingDelaySeconds, filterDone, type DriverLoad } from "./model";

const loc = (t: number, lat = 43.7, speed: number | null = 20) => ({ timestamp: t, coords: { latitude: lat, longitude: -79.7, speed, heading: 90, altitude: 120, accuracy: 8 } });

describe("driver model", () => {
  it("reads the phone's permission", () => {
    expect(permissionFrom(true, true)).toBe("always");
    expect(permissionFrom(true, false)).toBe("while_using");
    expect(permissionFrom(false, false)).toBe("off");
  });

  it("turns phone fixes into report points", () => {
    const [p] = toPoints([loc(Date.UTC(2026, 10, 25, 12))]);
    expect(p).toMatchObject({ latitude: 43.7, speedKph: 72, headingDeg: 90, accuracyM: 8, recordedAt: "2026-11-25T12:00:00.000Z" });
    expect(toPoints([loc(1, 43.7, -1)])[0]!.speedKph).toBeNull();
    expect(toPoints([loc(1, 123)])).toEqual([]);
  });

  it("queues points oldest first without repeats, keeping the newest", () => {
    const a = toPoints([loc(1000), loc(3000)]);
    const b = toPoints([loc(2000), loc(3000)]);
    const q = mergeQueue(a, b);
    expect(q.map((p) => Date.parse(p.recordedAt))).toEqual([1000, 2000, 3000]);
    expect(mergeQueue(q, [], 2).map((p) => Date.parse(p.recordedAt))).toEqual([2000, 3000]);
  });

  it("finds the load being worked on", () => {
    const l = (id: string, status: string) => ({ id, status }) as DriverLoad;
    expect(currentLoad([l("a", "tracking"), l("b", "in_transit")])?.id).toBe("b");
    expect(currentLoad([l("a", "delivered")])).toBeNull();
  });

  it("reads an invite link or token", () => {
    const t = "abcdefghijklmnopqrstuvwxyz012345";
    expect(inviteToken(`riogps://driver?t=${t}`)).toBe(t);
    expect(inviteToken(`https://app.riogps.com/driver-app?t=${t}`)).toBe(t);
    expect(inviteToken(t)).toBe(t);
    expect(inviteToken("hello")).toBeNull();
  });

  it("says how long ago", () => {
    const now = Date.parse("2026-11-25T12:00:00Z");
    expect(ago("2026-11-25T11:59:40Z", now)).toBe("just now");
    expect(ago("2026-11-25T11:45:00Z", now)).toBe("15 min ago");
    expect(ago(null, now)).toBe("not yet");
  });
});

describe("pwStrength", () => {
  it("rates short passwords too short and longer mixed ones higher", async () => {
    const { pwStrength } = await import("./model");
    expect(pwStrength("abc").label).toBe("Too short");
    expect(pwStrength("abcdefgh").score).toBeLessThan(pwStrength("Truck-202-go!x").score);
    expect(pwStrength("Truck-202-go!x").label).toBe("Strong");
  });
});

describe("document expiry", () => {
  it("reads the ways people write a date", async () => {
    const { parseExpiry } = await import("./model");
    expect(parseExpiry("2027-05-31")).toBe("2027-05-31");
    expect(parseExpiry("2027-02-30")).toBeNull();
    expect(parseExpiry("05/2027")).toBe("2027-05-31");
    expect(parseExpiry("2/28")).toBe("2028-02-29");
    expect(parseExpiry("May 2027")).toBe("2027-05-31");
    expect(parseExpiry("sometime")).toBeNull();
  });
  it("says valid, expiring soon or expired", async () => {
    const { expiryLabel } = await import("./model");
    const now = new Date("2026-12-04T12:00:00Z");
    expect(expiryLabel("2028-08-31", now)).toEqual({ label: "Valid · until Aug 2028", tone: "good" });
    expect(expiryLabel("2026-12-25", now)).toEqual({ label: "Expires in 21 days", tone: "warn" });
    expect(expiryLabel("2026-12-01", now).tone).toBe("bad");
    expect(expiryLabel(null, now).tone).toBe("neutral");
  });
});

it("navigates to the current pickup and only offers Finish on the final leg", () => {
  const load = { status: "in_transit", stopIndex: 1, intermediateStops: [{ kind: "pickup", latitude: 43, longitude: -79 }], delivery: { lat: 44, lon: -80 } } as DriverLoad;
  expect(driverStop(load)).toMatchObject({ kind: "pickup", lat: 43, lon: -79 });
  expect(canFinish(load)).toBe(false);
  expect(canFinish({ ...load, status: "at_delivery" })).toBe(false);
  expect(canFinish({ ...load, stopIndex: 2 })).toBe(true);
  expect(driverStop({ ...load, stopIndex: 2 })).toMatchObject({ kind: "delivery", lat: 44 });
  expect(driverStop({ ...load, status: "delivered" })).toBeNull();
});

describe("stillSharingDelaySeconds", () => {
  const p = (speedKph: number | null, recordedAt: string) => ({ latitude: 41.9, longitude: -80.5, speedKph, headingDeg: null, altitudeM: null, accuracyM: null, recordedAt });
  it("arms after a fix at highway speed", () => {
    expect(stillSharingDelaySeconds([p(106, "2026-12-09T04:57:00Z")])).toBe(1200);
  });
  it("cancels when the newest fix is slow (parking) or there is none", () => {
    expect(stillSharingDelaySeconds([p(100, "2026-12-09T04:56:00Z"), p(12, "2026-12-09T04:57:00Z")])).toBeNull();
    expect(stillSharingDelaySeconds([p(null, "2026-12-09T04:57:00Z")])).toBeNull();
    expect(stillSharingDelaySeconds([])).toBeNull();
  });
  it("goes by the newest fix, whatever the order in the batch", () => {
    expect(stillSharingDelaySeconds([p(95, "2026-12-09T04:58:00Z"), p(10, "2026-12-09T04:57:00Z")])).toBe(1200);
  });
});

it("shares less often between loads", () => {
  const l = (status: string) => ({ id: "a", status }) as DriverLoad;
  expect(trackingPace(null)).toBe("load"); // not known yet: keep the precise pace
  expect(trackingPace([])).toBe("idle");
  expect(trackingPace([l("delivered")])).toBe("idle");
  expect(trackingPace([l("delivered"), l("in_transit")])).toBe("load");
  expect(trackingPace([l("invited")])).toBe("load");
  expect(paceSettings("load", true)).toMatchObject({ precise: true, distanceM: 50, everyMs: 60_000 });
  expect(paceSettings("idle", false)).toMatchObject({ precise: false, distanceM: 500, everyMs: 300_000 });
  // Android reports on time alone, so a parked phone still checks in.
  expect(paceSettings("idle", true).distanceM).toBe(0);
});

describe("failReason", () => {
  it("adds a full stop and drops a doubled fallback", () => {
    expect(failReason("The file is empty")).toBe(": The file is empty.");
    expect(failReason("Too large.")).toBe(": Too large.");
    expect(failReason("")).toBe(".");
    expect(failReason("The upload didn't go through.")).toBe(".");
  });
});

describe("assigned vehicle (D3B)", () => {
  it("says what the truck is, and which company gave it when it isn't this sign-in's company", () => {
    expect(vehicleLine(null, null, "a")).toBe("Your company can assign a vehicle to you.");
    expect(vehicleLine({ description: "2022 Freightliner Cascadia", company: { id: "a", name: "Dhillon Transport" } }, "Truck", "a")).toBe("2022 Freightliner Cascadia");
    expect(vehicleLine({ description: null, company: { id: "b", name: "Bravo Haul" } }, "Truck", "a")).toBe("Truck · Bravo Haul");
    expect(vehicleLine({ description: null }, null, "a")).toBe("Vehicle details pending");
  });
  it("a truck assignment refreshes Today at once", () => {
    expect(refreshesToday("vehicle_assigned")).toBe(true);
    expect(refreshesToday("location_request")).toBe(false);
    expect(refreshesToday(undefined)).toBe(false);
  });
});

describe("Today and Loads cards (D4, D9)", () => {
  const NOW = Date.parse("2026-12-10T17:00:00Z"); // 12:00 PM in Toronto
  const base: DriverLoad = {
    id: "l1",
    reference: "L-2062",
    status: "in_transit",
    notes: null,
    stopIndex: 1,
    intermediateStops: [
      { kind: "delivery", name: "Metro DC Kingston", address: "1046 Gardiners Rd, Kingston, ON K7P 1R7", latitude: 44.26, longitude: -76.57, radiusM: 500, appointmentAt: "2026-12-10T18:30:00Z", timeZone: "America/Toronto" },
      { kind: "pickup", name: "Brockville yard", address: "Brockville, ON", latitude: 44.59, longitude: -75.68, radiusM: 500, appointmentAt: null }
    ],
    pickup: { name: "Maple Leaf Foods", address: "100 Ethel Ave, Toronto, ON M6N 4Z7", lat: 43.65, lon: -79.38, appointmentAt: "2026-12-10T13:00:00Z" },
    delivery: { name: "Metro DC Montréal", address: "Montréal, QC, Canada", lat: 45.5, lon: -73.57, appointmentAt: null },
    deliveredAt: null,
    from: { id: "o1", name: "Dhillon Transport", phone: null },
    kind: "own",
    units: "metric",
    distance: { meters: 541_000, estimated: true },
    lastPosition: { latitude: 44.0, longitude: -77.6, speedKph: 74.4, at: "2026-12-10T16:58:00Z" },
    eta: { target: "delivery", at: "2026-12-10T18:05:00Z", distanceM: 90_000, lateByMinutes: -25, late: false }
  };

  it("names the towns of the route", () => {
    expect(cityOf("1046 Gardiners Rd, Kingston, ON K7P 1R7")).toBe("Kingston");
    expect(cityOf("Montréal, QC, Canada")).toBe("Montréal");
    expect(cityOf("Toronto")).toBe("Toronto");
    expect(routeTitle(base)).toBe("Toronto → Montréal");
    expect(fromLine(base)).toBe("Maple Leaf Foods · from Dhillon Transport");
  });

  it("shows moving with the speed in the company's units, only from a fresh position", () => {
    expect(loadPill(base, true, NOW)).toEqual({ meaning: "moving", label: "Moving", detail: "74 km/h" });
    expect(loadPill({ ...base, units: "imperial" }, true, NOW).detail).toBe("46 mph");
    expect(loadPill(base, true, NOW + 30 * 60_000)).toMatchObject({ label: "In transit" });
    expect(loadPill({ ...base, lastPosition: { ...base.lastPosition!, speedKph: 2 } }, true, NOW).label).toBe("In transit");
  });

  it("puts problems before movement and says Starts later for loads that haven't begun", () => {
    expect(loadPill({ ...base, eta: { ...base.eta!, late: true, lateByMinutes: 40 } }, true, NOW).label).toBe("Late");
    expect(loadPill({ ...base, stale: true }, true, NOW)).toMatchObject({ meaning: "no_signal", label: "No signal" });
    expect(loadPill({ ...base, stale: true, byPhone: true }, true, NOW)).toMatchObject({ meaning: "location_off" });
    expect(loadPill({ ...base, paused: true }, true, NOW).label).toBe("Sharing paused");
    expect(loadPill({ ...base, status: "tracking" }, false, NOW).label).toBe("Starts later");
    expect(loadPill({ ...base, status: "tracking", lastPosition: null, pickup: { ...base.pickup, appointmentAt: "2026-12-10T18:00:00Z" } }, true, NOW).label).toBe("To pickup");
    // The pickup appointment (8 AM EST) passed and the truck isn't there: Late, red (2026-12-10).
    expect(loadPill({ ...base, status: "tracking", lastPosition: null }, true, NOW)).toMatchObject({ meaning: "late", label: "Late" });
    expect(loadPill({ ...base, status: "at_delivery" }, true, NOW).label).toBe("At delivery");
    expect(loadPill({ ...base, status: "delivered" }, true, NOW).label).toBe("Delivered");
  });

  it("writes the progress line with what's left", () => {
    const t = progressText(base)!;
    expect(t).toMatch(/^Stop 2 of 4 · \d+ of \d+ km done · \d+ km left$/);
    expect(stopOfText(base)).toBe("Stop 2 of 4");
    expect(stopOfText({ ...base, intermediateStops: [] })).toBeNull();
    expect(progressText({ ...base, status: "delivered", deliveredAt: "2026-12-10T19:00:00Z" })).toBe("4 stops · 541 km done");
  });

  it("says the ETA in the stop's zone and whether it's on time", () => {
    const stop = { ...base.intermediateStops![0]!, lat: 44.26, lon: -76.57 };
    expect(etaWords(base, stop, NOW)).toEqual({ eta: "ETA 1:05 PM EST", verdict: "On time", late: false });
    expect(etaWords({ ...base, eta: { ...base.eta!, lateByMinutes: 27, late: true } }, stop, NOW)).toMatchObject({ verdict: "About 25 min late", late: true });
    expect(etaWords({ ...base, eta: null }, stop, NOW)).toBeNull();
    expect(stopClock(stop, "2026-12-11T12:00:00Z", NOW)).toBe("Fri, Dec 11 · 7:00 AM EST");
    expect(stopClock(stop, "2026-12-10T18:00:00Z", NOW)).toBe("1:00 PM EST");
  });

  it("says when a load was delivered and against its appointment", () => {
    const d = { ...base, status: "delivered", deliveredAt: "2026-12-09T19:14:00Z", delivery: { ...base.delivery, appointmentAt: "2026-12-09T19:00:00Z" } };
    expect(deliveredWords(d)).toEqual({ when: "Delivered 2:14 PM EST", verdict: "On time", late: false });
    expect(deliveredWords({ ...d, deliveredAt: "2026-12-09T19:40:00Z" })).toMatchObject({ verdict: "About 40 min late", late: true });
    expect(deliveredWords({ ...d, delivery: { ...d.delivery, appointmentAt: null } }).verdict).toBeNull();
  });

  it("writes the Up next line", () => {
    const next = { ...base, status: "tracking", intermediateStops: [], distance: { meters: 395_000, estimated: false }, pickup: { name: "Sobeys DC Vaughan", address: "Vaughan, ON", lat: 43.8, lon: -79.5, appointmentAt: "2026-12-11T12:00:00Z" } };
    expect(upNextLine(next, NOW)).toBe("395 km · Sobeys DC Vaughan\nAppointment Fri, Dec 11 · 7:00 AM EST");
    // Summer: EDT.
    expect(upNextLine({ ...next, pickup: { ...next.pickup, appointmentAt: "2026-07-11T11:00:00Z" } }, NOW)).toBe("395 km · Sobeys DC Vaughan\nAppointment Sat, Jul 11 · 7:00 AM EDT");
  });

  it("groups Done loads by day, newest first", () => {
    // Noon in Toronto on Dec 10; deliveries in Toronto (base stops are in Ontario).
    const now = new Date("2026-12-10T17:00:00Z");
    const loads = [
      { ...base, id: "a", status: "delivered", deliveredAt: "2026-12-07T16:00:00Z" },
      { ...base, id: "b", status: "delivered", deliveredAt: "2026-12-09T19:00:00Z" },
      { ...base, id: "c", status: "delivered", deliveredAt: "2026-12-09T23:00:00Z" },
      { ...base, id: "d" }
    ];
    const g = doneByDay(loads, now);
    expect(g.map((x) => x.title)).toEqual(["Yesterday · Wed, Dec 9", "Mon, Dec 7"]);
    expect(g[0]!.loads.map((l) => l.id)).toEqual(["c", "b"]);
  });

  it("puts a delivery under its stop's day, like its time (not the phone's day)", () => {
    // 11:30 PM Dec 9 in Vancouver = 3:30 AM Dec 10 in Halifax: a Halifax delivery is "Today".
    const halifax = { name: "Halifax DC", address: "Halifax, NS", lat: 44.65, lon: -63.57, appointmentAt: null };
    const now = new Date("2026-12-10T12:00:00Z");
    const g = doneByDay([{ ...base, id: "h", status: "delivered", delivery: halifax, deliveredAt: "2026-12-10T07:30:00Z" }], now);
    expect(g[0]!.title).toBe("Today · Thu, Dec 10");
    expect(deliveredWords({ ...base, id: "h", status: "delivered", delivery: halifax, deliveredAt: "2026-12-10T07:30:00Z" }).when).toMatch(/3:30 AM AST/);
  });

  it("measures what is left through the pickup before pickup", () => {
    const l = { ...base, status: "tracking", intermediateStops: [], stopIndex: 0, units: "metric" as const, pickup: { name: null, address: "x", lat: 44, lon: -79, appointmentAt: null }, delivery: { name: null, address: "y", lat: 45, lon: -79, appointmentAt: null } };
    const here = { latitude: 43, longitude: -79 };
    // Pickup behind the driver: 43 → 42 → 45 is 4° of latitude (≈ 445 km × 1.3); after pickup 43 → 45.
    const behind = { ...l, pickup: { ...l.pickup, lat: 42 } };
    expect(milesLeft(behind, here)).toBe("about 578 km");
    expect(milesLeft({ ...behind, status: "in_transit" }, here)).toBe("about 289 km");
  });
});

describe("Today: your load now and up next", () => {
  type Over = Partial<DriverLoad>;
  const mk = (id: string, status: string, o: Over = {}): DriverLoad =>
    ({ id, reference: id, status, notes: null, pickup: { name: null, address: "A", lat: 43, lon: -79, appointmentAt: null }, delivery: { name: null, address: "B", lat: 44, lon: -78, appointmentAt: null }, deliveredAt: null, ...o }) as DriverLoad;
  const at = (h: number) => new Date(Date.UTC(2026, 11, 10, h)).toISOString();
  const pick = (h: number) => ({ pickup: { name: null, address: "A", lat: 43, lon: -79, appointmentAt: at(h) } });
  const own = { id: "rio", name: "Demo · RIO Complete" };
  const other = { id: "payg", name: "Demo · Loads Pay as you go" };

  it("prefers the load under way on the driver's truck over another company's", () => {
    const loads = [mk("LD-4465", "at_delivery", { from: other, ...pick(1) }), mk("PO-4465", "at_delivery", { from: own, ...pick(2) }), mk("PO-4460", "in_transit", { from: own, vehicleId: "t101", ...pick(5) })];
    expect(todayLoads(loads, { vehicleId: "t101", companyId: "rio" }).now?.id).toBe("PO-4460");
  });

  it("without a truck match prefers the company, then in transit, at pickup, at delivery, then soonest pickup", () => {
    const loads = [mk("a", "at_delivery", { from: own, ...pick(1) }), mk("b", "at_pickup", { from: own, ...pick(3) }), mk("c", "in_transit", { from: other, ...pick(0) }), mk("d", "in_transit", { from: own, ...pick(4) }), mk("e", "in_transit", { from: own, ...pick(2) })];
    expect(todayLoads(loads, { companyId: "rio" }).now?.id).toBe("e");
    expect(todayLoads(loads).now?.id).toBe("c");
  });

  it("never lists a load at a stop under Up next; only loads that haven't started, soonest first", () => {
    const loads = [mk("now", "in_transit", { from: own }), mk("x", "at_delivery", { from: other }), mk("late", "tracking", pick(9)), mk("soon", "invited", pick(6)), mk("done", "delivered")];
    const t = todayLoads(loads, { companyId: "rio" });
    expect(t.now?.id).toBe("now");
    expect(t.upNext.map((l) => l.id)).toEqual(["soon", "late"]);
  });

  it("with nothing under way, the next load to start is now and the rest are up next", () => {
    const loads = [mk("b", "tracking", { from: other, ...pick(5) }), mk("a", "invited", { from: own, ...pick(8) }), mk("c", "tracking", { from: own, ...pick(6) })];
    const t = todayLoads(loads, { companyId: "rio" });
    expect(t.now?.id).toBe("c");
    expect(t.upNext.map((l) => l.id)).toEqual(["b", "a"]);
    expect(todayLoads([]).now).toBeNull();
  });

  it("drops a load listed twice under the same id, keeps different loads on the same route", () => {
    const a = mk("1", "in_transit", { from: own });
    expect(uniqueLoads([a, a, mk("2", "in_transit", { from: other })]).map((l) => l.id)).toEqual(["1", "2"]);
  });

  it("shortens company names for cards", () => {
    expect(shortCompany("Dhillon Transport Inc.")).toBe("Dhillon Transport");
    expect(shortCompany("Demo · Loads Pay as you go")).toBe("Demo · Loads Pay as you…");
    expect(shortCompany("Bravo Haul Ltd")).toBe("Bravo Haul");
  });
});

describe("Rio Panjeta Trucking, load 4903116-1 (2026-12-10): one appointment, one time, in the stop's zone", () => {
  // Swedesboro NJ delivery, Dec 10 10:30 AM EST; the driver's phone and the company are on Pacific time.
  const l = { id: "x", reference: "4903116-1", status: "in_transit", notes: null, stopIndex: 1, pickup: { name: "P", address: "Brampton, ON", lat: 43.7, lon: -79.76, appointmentAt: "2026-12-09T13:00:00Z" }, delivery: { name: null, address: "1771 Oldmans Creek Road, Swedesboro, NJ", lat: 39.74, lon: -75.33, appointmentAt: "2026-12-10T15:30:00Z" }, deliveredAt: null, units: "imperial", eta: null } as DriverLoad;
  const stop = { ...l.delivery, kind: "delivery" as const };
  it("the Today card names the zone before, and turns red with Missed after", () => {
    expect(arrivalLine(l, stop, Date.parse("2026-12-09T20:00:00Z"))).toEqual({ text: "Appointment Thu, Dec 10 · 10:30 AM EST", verdict: null, late: false });
    expect(arrivalLine(l, stop, Date.parse("2026-12-10T14:00:00Z"))?.text).toBe("Appointment Today · 10:30 AM EST");
    const after = Date.parse("2026-12-10T16:42:00Z");
    expect(loadPill(l, true, after)).toMatchObject({ meaning: "late", label: "Late" });
    expect(arrivalLine(l, stop, after)).toEqual({ text: "Appointment Today · 10:30 AM EST", verdict: "Missed 10:30 AM EST appt · 1 h 12 min ago", late: true });
    // A fresh ETA that still says "on time" can't hide a passed appointment.
    const eta = { target: "delivery" as const, at: "2026-12-10T15:20:00Z", distanceM: 1000, lateByMinutes: -10, late: false };
    expect(loadPill({ ...l, eta }, true, after).label).toBe("Late");
    expect(arrivalLine({ ...l, eta }, stop, after)?.verdict).toBe("Missed 10:30 AM EST appt · 1 h 12 min ago");
  });
});

describe("late against the appointment without an ETA", () => {
  const NOW = Date.parse("2026-12-10T10:00:00Z");
  const l = (status: string, appt: string | null, eta: DriverLoad["eta"] = null) =>
    ({ id: "x", reference: "PO-4460", status, notes: null, pickup: { name: "P", address: "Toronto, ON", lat: 43.65, lon: -79.38, appointmentAt: null }, delivery: { name: "Metro", address: "Kingston, ON", lat: 44.26, lon: -76.57, appointmentAt: appt }, deliveredAt: null, units: "metric", eta }) as DriverLoad;
  const stop = (x: DriverLoad) => ({ ...x.delivery, kind: "delivery" as const });

  it("says late once the appointment has passed and the driver isn't there", () => {
    const x = l("in_transit", "2026-12-10T09:00:00Z");
    expect(minutesPastAppointment(x, stop(x), NOW)).toBe(60);
    expect(loadPill(x, true, NOW).label).toBe("Late");
    expect(arrivalLine(x, stop(x), NOW)).toEqual({ text: "Appointment Today · 4:00 AM EST", verdict: "Missed 4:00 AM EST appt · 1 h ago", late: true });
  });

  it("not late when arrived, within the grace minutes, or with no appointment", () => {
    expect(minutesPastAppointment(l("at_delivery", "2026-12-10T09:00:00Z"), { kind: "delivery", appointmentAt: "2026-12-10T09:00:00Z" }, NOW)).toBeNull();
    expect(minutesPastAppointment(l("in_transit", "2026-12-10T09:50:00Z"), { kind: "delivery", appointmentAt: "2026-12-10T09:50:00Z" }, NOW)).toBeNull();
    expect(minutesPastAppointment(l("in_transit", null), { kind: "delivery", appointmentAt: null }, NOW)).toBeNull();
  });

  it("puts appointment, ETA and the verdict on one line", () => {
    const x = l("in_transit", "2026-12-10T12:00:00Z", { target: "delivery", at: "2026-12-10T11:40:00Z", distanceM: 50_000, lateByMinutes: -20, late: false });
    expect(arrivalLine(x, stop(x), NOW)).toEqual({ text: "Appointment Today · 7:00 AM EST · ETA 6:40 AM EST", verdict: "On time", late: false });
    expect(arrivalLine(l("in_transit", null), stop(l("in_transit", null)), NOW)).toBeNull();
  });
});

describe("sign-up and map helpers", () => {
  it("shows no strength bar for an empty password field", () => {
    expect(passwordMeter("")).toBeNull();
    expect(passwordMeter(null)).toBeNull();
    expect(passwordMeter("Truck-202-go!x")?.label).toBe("Strong");
  });

  it("uses the phone's fix for you, else the newest phone position on an open load", () => {
    const load = (id: string, at: string, byPhone = true, status = "in_transit") => ({ id, status, byPhone, lastPosition: { latitude: 1, longitude: Number(id), speedKph: null, at } }) as unknown as DriverLoad;
    expect(myPosition({ latitude: 5, longitude: 6 }, [])).toEqual({ latitude: 5, longitude: 6 });
    expect(myPosition(null, [load("2", "2026-12-10T01:00:00Z"), load("3", "2026-12-10T02:00:00Z"), load("4", "2026-12-10T03:00:00Z", false)])).toEqual({ latitude: 1, longitude: 3 });
    expect(myPosition(null, [load("2", "2026-12-10T01:00:00Z", true, "delivered")])).toBeNull();
  });

  it("Map: a truck-tracked load shows the truck first, and You only from a fresh phone fix", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    const truckLoad = { byPhone: false, vehicleId: "v1", vehicle: { id: "v1", name: "Truck 101" }, paused: false, lastPosition: { latitude: 43, longitude: -79, speedKph: 90, at: "2026-12-10T11:59:00Z" } } as DriverLoad;
    const stop = { lat: 42.9, lon: -78.9 };
    const fresh = { latitude: 44, longitude: -80, at: now - 60_000 };
    const r = driveMarkers(truckLoad, fresh, [], stop, now);
    expect(r.main).toEqual({ latitude: 43, longitude: -79, label: "Truck 101", kind: "truck" });
    expect(r.you).toEqual({ latitude: 44, longitude: -80, label: "You", kind: "you" });
    expect(r.fit).toEqual([{ latitude: 43, longitude: -79 }, { latitude: 44, longitude: -80 }, { latitude: 42.9, longitude: -78.9 }]);
    // An old phone fix (or one with no time) is not drawn over the truck's newer position.
    expect(driveMarkers(truckLoad, { ...fresh, at: now - 3 * 3_600_000 }, [], stop, now).you).toBeNull();
    expect(driveMarkers(truckLoad, { ...fresh, at: null }, [], stop, now).you).toBeNull();
    expect(driveMarkers(truckLoad, null, [], null, now).fit).toEqual([{ latitude: 43, longitude: -79 }]);
    // The truck's name from the driver's own truck when the load has none.
    expect(driveMarkers({ ...truckLoad, vehicle: null }, null, [], null, now, { id: "v1", name: "Truck 7" }).main?.label).toBe("Truck 7");
  });

  it("Map: phone loads (and a truck load with no position yet) use the phone for You", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    const phoneLoad = { byPhone: true, vehicleId: null, vehicle: null, paused: false, lastPosition: { latitude: 1, longitude: 2, speedKph: 0, at: "2026-12-10T11:00:00Z" } } as DriverLoad;
    const r = driveMarkers(phoneLoad, { latitude: 5, longitude: 6, at: now - 3 * 3_600_000 }, [], { lat: 7, lon: 8 }, now);
    expect(r.main).toEqual({ latitude: 5, longitude: 6, label: "You", kind: "you" });
    expect(r.you).toBeNull();
    expect(r.fit).toHaveLength(2);
    const waiting = { byPhone: false, vehicleId: "v1", vehicle: { id: "v1", name: "Truck 101" }, paused: false, lastPosition: null } as DriverLoad;
    expect(driveMarkers(waiting, { latitude: 5, longitude: 6, at: now }, [], null, now).main?.kind).toBe("you");
    expect(driveMarkers(null, null, [], null, now)).toEqual({ main: null, you: null, fit: [] });
  });

  it("fits every point in a region", () => {
    expect(regionFor([])).toBeNull();
    const r = regionFor([{ latitude: 43, longitude: -80 }, { latitude: 45, longitude: -76 }])!;
    expect(r.latitude).toBe(44);
    expect(r.longitude).toBe(-78);
    expect(r.latitudeDelta).toBeGreaterThan(2);
    expect(regionFor([{ latitude: 43, longitude: -80 }])!.latitudeDelta).toBe(0.05);
  });
});

describe("load card truck", () => {
  it("names the load's own truck, never the sign-in company's on another company's load", () => {
    const mine = { id: "t1", name: "Truck 101" };
    expect(loadTruckName({ vehicle: { id: "t9", name: "Unit 9" }, vehicleId: "t9" }, mine)).toBe("Unit 9");
    expect(loadTruckName({ vehicleId: "t9" }, mine)).toBeNull();
    expect(loadTruckName({ vehicleId: "t1" }, mine)).toBe("Truck 101");
    expect(loadTruckName({ vehicleId: null }, mine)).toBeNull();
  });
});

describe("sharingStartAction", () => {
  it("starts when the task is not registered", () => {
    expect(sharingStartAction(false, false, "android")).toBe("start");
    expect(sharingStartAction(false, true, "ios")).toBe("start");
  });
  it("restarts a registered task once per app run on Android (the service may have been killed)", () => {
    expect(sharingStartAction(true, false, "android")).toBe("restart");
    expect(sharingStartAction(true, true, "android")).toBe("keep");
  });
  it("keeps a registered task on iOS", () => {
    expect(sharingStartAction(true, false, "ios")).toBe("keep");
  });
});

describe("no appointment (FCFS) stops in the driver app", () => {
  const stop = { name: "Acme DC", address: "100 Front St W, Toronto, ON", lat: 43.6453, lon: -79.3806 };
  const now = Date.parse("2026-12-09T17:00:00Z");
  it("says the open hours, not an appointment", () => {
    expect(stopExpectsText({ ...stop, appointmentAt: "2026-12-11T12:00:00Z", fcfs: true, windowEndAt: "2026-12-11T20:00:00Z" }, now)).toBe("No appointment (FCFS) · Fri, Dec 11 · open 7:00 AM – 3:00 PM EST");
    expect(stopExpectsText({ ...stop, appointmentAt: null, fcfs: true }, now)).toBe("No appointment (FCFS)");
    expect(stopExpectsText({ ...stop, appointmentAt: "2026-12-11T12:00:00Z" }, now)).toMatch(/^Appointment Fri, Dec 11 · 7:00 AM EST/);
    expect(stopExpectsText({ ...stop, appointmentAt: null }, now)).toBeNull();
  });
  it("is late only after the place closes; never with no closing time", () => {
    expect(stopDeadlineAt({ appointmentAt: "2026-12-11T12:00:00Z" })).toBe("2026-12-11T12:00:00Z");
    expect(stopDeadlineAt({ appointmentAt: "2026-12-11T12:00:00Z", fcfs: true, windowEndAt: "2026-12-11T20:00:00Z" })).toBe("2026-12-11T20:00:00Z");
    expect(stopDeadlineAt({ appointmentAt: "2026-12-11T12:00:00Z", fcfs: true })).toBeNull();
  });
});

describe("Change status (the driver sets the load's status by hand)", () => {
  it("offers the four statuses, forward or back, with the current one marked", () => {
    const c = stageChoices("in_transit");
    expect(c.current).toBe("in_transit");
    expect(c.options.map((o) => o.label)).toEqual(["Heading to pickup", "At pickup", "In transit", "At delivery"]);
    expect(c.options.every((o) => o.note.length > 0)).toBe(true);
    expect(stageChoices("tracking").current).toBe("tracking");
  });
  it("offers nothing before the driver accepted or after the load ended", () => {
    for (const status of ["invited", "delivered", "cancelled", "declined", "something_new"]) expect(stageChoices(status)).toEqual({ current: null, options: [] });
  });
  it("confirms the change in plain words", () => {
    expect(stageChangedText("in_transit", "Acme Freight")).toBe("Status changed to In transit. Acme Freight can see it.");
    expect(stageChangedText("at_pickup", null)).toBe("Status changed to At pickup. Dispatch can see it.");
  });
});

describe("fuel receipts and paperwork on the driver's load", () => {
  const NOW = Date.parse("2026-12-16T17:00:00Z");
  const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
  const load = (id: string, status: string, o: Partial<DriverLoad> = {}): DriverLoad =>
    ({ id, reference: id, status, notes: null, kind: "own", canAddFuelReceipt: true, pickup: { name: null, address: "A", lat: 43, lon: -79, appointmentAt: null }, delivery: { name: null, address: "B", lat: 44, lon: -78, appointmentAt: null }, deliveredAt: null, ...o }) as DriverLoad;

  it("offers Add fuel receipt on the carrier's own load at any point, also before it starts", () => {
    for (const status of ["invited", "tracking", "at_pickup", "in_transit", "at_delivery"]) expect(canAddFuel(load("a", status), NOW)).toBe(true);
  });

  it("on a broker's load hauled with the carrier's truck, sends the receipt to that truck's records, never to the broker", () => {
    const truck = { id: "t1", name: "Truck 101", company: { id: "c1", name: "RIO GPS Demo" } };
    const broker = load("BRK-1203-01", "at_pickup", { kind: "outside", canAddFuelReceipt: false });
    expect(fuelTarget(broker, truck, NOW)).toEqual({ to: "truck", vehicleId: "t1", vehicleName: "Truck 101", company: "RIO GPS Demo", title: "Fuel · load BRK-1203-01", note: "Fuel for load BRK-1203-01." });
    expect(driverDocActions(broker, NOW, truck)).toContain("fuel");
    // No truck: nowhere for it to go, no button.
    expect(fuelTarget(broker, null, NOW)).toBeNull();
    expect(driverDocActions(broker, NOW, null)).not.toContain("fuel");
    // Closed a day after delivery, like the load's paperwork.
    expect(fuelTarget(load("x", "delivered", { kind: "outside", canAddFuelReceipt: false, deliveredAt: hoursAgo(25) }), truck, NOW)).toBeNull();
    // The carrier's own load keeps its receipts on the load.
    expect(fuelTarget(load("own", "in_transit"), truck, NOW)).toEqual({ to: "load" });
  });

  it("keeps it for a day after delivery (the server's window), then the receipts are read only", () => {
    expect(canAddFuel(load("a", "delivered", { deliveredAt: hoursAgo(2) }), NOW)).toBe(true);
    expect(canAddFuel(load("a", "delivered", { deliveredAt: hoursAgo(25) }), NOW)).toBe(false);
    expect(driverDocActions(load("a", "delivered", { deliveredAt: hoursAgo(25) }), NOW)).toEqual(["documents", "fuel_list"]);
  });

  it("never on a broker's or outside company's load, or when the server says no", () => {
    expect(canAddFuel(load("a", "in_transit", { kind: "outside" }), NOW)).toBe(false);
    expect(canAddFuel(load("a", "in_transit", { canAddFuelReceipt: false }), NOW)).toBe(false);
    expect(canAddFuel(load("a", "in_transit", { canAddFuelReceipt: undefined }), NOW)).toBe(false);
    expect(driverDocActions(load("a", "in_transit", { kind: "outside" }), NOW)).toEqual(["paperwork"]);
  });

  it("lists the document buttons of a load in order", () => {
    expect(driverDocActions(load("a", "in_transit"), NOW)).toEqual(["paperwork", "fuel"]);
    // A truck load whose tracker has not reported yet: no shipment paperwork yet, fuel already.
    expect(driverDocActions(load("a", "invited"), NOW)).toEqual(["fuel"]);
    expect(driverDocActions(load("a", "delivered", { deliveredAt: hoursAgo(1) }), NOW)).toEqual(["paperwork", "fuel"]);
    expect(paperworkOpen(load("a", "invited"), NOW)).toBe(false);
    expect(paperworkOpen(load("a", "delivered", { deliveredAt: hoursAgo(30) }), NOW)).toBe(false);
  });

  it("from Today a receipt goes to the load under way, else the next carrier load, else the one just delivered", () => {
    const outside = load("B-1", "in_transit", { kind: "outside", canAddFuelReceipt: false });
    const next = load("C-2", "invited");
    const done = load("C-0", "delivered", { deliveredAt: hoursAgo(3) });
    const old = load("C-9", "delivered", { deliveredAt: hoursAgo(40) });
    expect(fuelLoad([load("C-1", "in_transit"), next, done], {}, NOW)?.id).toBe("C-1");
    // On a broker's load now: the receipt goes to the carrier's next load.
    expect(fuelLoad([outside, next, done], {}, NOW)?.id).toBe("C-2");
    // Nothing open: the load delivered in the last day.
    expect(fuelLoad([old, done], {}, NOW)?.id).toBe("C-0");
    expect(fuelLoad([old, outside], {}, NOW)).toBeNull();
    expect(fuelLoad(null, {}, NOW)).toBeNull();
  });
});

describe("pickup and delivery told apart", () => {
  const NOW = Date.parse("2026-12-10T17:00:00Z");
  it("gives the town and the appointment in each stop's own zone, with the zone's letters", () => {
    const ends = stopEnds(
      {
        pickup: { name: "Maple Leaf Foods", address: "100 Ethel Ave, Toronto, ON M6N 4Z7", lat: 43.65, lon: -79.38, appointmentAt: "2026-12-11T10:25:00Z", timeZone: "America/Toronto" },
        delivery: { name: null, address: "1200 W Fulton St, Chicago, IL 60607, USA", lat: 41.88, lon: -87.66, appointmentAt: "2026-12-12T15:00:00Z", timeZone: "America/Chicago" }
      },
      NOW
    );
    expect(ends.pickup).toEqual({ place: "Toronto", when: "Fri, Dec 11 · 5:25 AM EST" });
    expect(ends.delivery).toEqual({ place: "Chicago", when: "Sat, Dec 12 · 9:00 AM CST" });
  });

  it("says nothing for a stop without a time, and the open hours of a stop without an appointment", () => {
    const ends = stopEnds(
      {
        pickup: { name: null, address: "Toronto, ON", lat: 43.65, lon: -79.38, appointmentAt: null },
        delivery: { name: null, address: "Kingston, ON", lat: 44.23, lon: -76.48, appointmentAt: "2026-12-11T12:00:00Z", fcfs: true, windowEndAt: "2026-12-11T20:00:00Z", timeZone: "America/Toronto" }
      },
      NOW
    );
    expect(ends.pickup.when).toBeNull();
    expect(ends.delivery.when).toBe("Fri, Dec 11 · open 7:00 AM – 3:00 PM EST");
  });
});

describe("timeline times on Today", () => {
  it("splits a stop time into day, clock and zone", () => {
    expect(timeParts("Fri, Dec 4 · 8:00 AM EST")).toEqual({ day: "Fri, Dec 4", clock: "8:00 AM", zone: "EST" });
    expect(timeParts("Today · 4:00 PM EST")).toEqual({ day: null, clock: "4:00 PM", zone: "EST" });
    expect(timeParts("10:30 AM CST")).toEqual({ day: null, clock: "10:30 AM", zone: "CST" });
    expect(timeParts("Open 8 AM – 4 PM EST")).toEqual({ day: null, clock: "Open 8 AM – 4 PM EST", zone: null });
    expect(timeParts(null)).toBeNull();
  });
});

describe("filterDone (Done tab, 2026-12-20)", () => {
  const NOW = Date.parse("2026-12-20T12:00:00Z");
  const l = (id: string, daysAgo: number, ref = id) => ({ id, reference: ref, status: "delivered", deliveredAt: new Date(NOW - daysAgo * 86_400_000).toISOString(), pickup: { name: "Toronto Plant", address: "1 Yonge St, Toronto, ON" }, delivery: { name: "Erie Market", address: "Erie, PA" } }) as unknown as DriverLoad;
  it("keeps delivered loads in the window, once each, and searches number and places", () => {
    const all = [l("a", 2), l("b", 12), l("c", 60), l("a", 2), { ...l("d", 1), status: "in_transit" } as DriverLoad];
    expect(filterDone(all, "week", "", NOW).map((x) => x.id)).toEqual(["a"]);
    expect(filterDone(all, "month", "", NOW).map((x) => x.id)).toEqual(["a", "b"]);
    expect(filterDone(all, "all", "", NOW).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(filterDone(all, "all", "erie", NOW)).toHaveLength(3);
    expect(filterDone([l("x", 1, "PO-77")], "all", "po-77", NOW)).toHaveLength(1);
  });
});
