import { describe, expect, it } from "vitest";
import { stopEnds, stopEndWhen, apptWhen, countLoads, driverState, loadLook, signalNote, etaText, isLoadLate, filterLoads, licenceChip, licenceDays, loadState, stopName, stopTimes, stopTown, time, whoText, type DriverItem, type LoadSummary, trialNotice, pastedStop } from "./model";

const stop = (address: string, name: string | null = null) => ({ name, address, latitude: 43.6, longitude: -79.6, radiusM: 300, appointmentAt: null });
const load = (over: Partial<LoadSummary> = {}): LoadSummary => ({
  id: "l1",
  reference: "L-1",
  status: "in_transit",
  carrierName: null,
  customerName: "Metro Foods",
  cancelReason: null,
  routeDistanceM: null,
  driverName: "Arjun Singh",
  driverPhone: "+14165550142",
  trackingMode: "vehicle",
  vehicle: { id: "v1", name: "Truck 101" },
  pickup: stop("6300 Kennedy Road, Mississauga, ON L5T 2Z1, Canada", "Metro Foods DC"),
  delivery: stop("693 Wonderland Rd N, London, ON N6H 4L1, Canada"),
  lastPosition: null,
  sharingStopped: false,
  stale: false,
  eta: null,
  hasShipperLink: false,
  createdAt: "2026-12-03T10:00:00Z",
  updatedAt: "2026-12-03T10:00:00Z",
  ...over
});

describe("one rule with the website (core loadLook, 2026-12-11)", () => {
  const late = { target: "delivery" as const, at: "2026-12-03T15:00:00Z", distanceM: 1000, lateByMinutes: 20, late: true };
  const pos = { latitude: 43.6, longitude: -79.6, accuracyM: 10, speedKph: 0, at: "2026-12-03T10:00:00Z" };
  it("Late wins over Location off; Location off is the second line", () => {
    expect(loadState(load({ stale: true, trackingMode: "phone", eta: late, lastPosition: pos }))).toEqual({ label: "About 20 min late", tone: "bad", attention: true, note: "Location off" });
    expect(loadState(load({ stale: true, eta: late, lastPosition: pos }))).toMatchObject({ label: "About 20 min late", note: "No signal" });
    expect(loadState(load({ sharingStopped: true, eta: late, lastPosition: pos }))).toMatchObject({ label: "About 20 min late", note: "Sharing stopped" });
    expect(loadLook(load({ stale: true, eta: late, lastPosition: pos }))).toBe("late");
  });
  it("a missed appointment with the location off reads Late", () => {
    const l = load({ stale: true, trackingMode: "phone", lastPosition: pos, stopIndex: 1, delivery: { ...stop("1771 Oldmans Creek Rd, Swedesboro, NJ 08085, USA"), appointmentAt: "2026-12-10T15:30:00Z", timeZone: "America/New_York" } });
    expect(loadState(l, Date.parse("2026-12-10T16:42:00Z"))).toEqual({ label: "Late", tone: "bad", attention: true, note: "Location off" });
  });
  it("counts: a late load with the location off is Late and Off", () => {
    const c = countLoads([load({ stale: true, eta: late, lastPosition: pos }), load({ stale: true, lastPosition: pos }), load({ lastPosition: pos })]);
    expect(c).toMatchObject({ late: 1, off: 2, attention: 2, onTime: 1 });
  });
  it("no position yet, not stale: Waiting for first location (not Location off), not needing anyone", () => {
    expect(loadState(load({ status: "tracking", trackingMode: "phone" }))).toEqual({ label: "Waiting for first location", tone: "warn", attention: false, note: null });
    expect(signalNote(load({ status: "tracking", trackingMode: "phone" }))).toBe("Waiting for first location");
    // Its missed pickup still reads Late.
    const missed = load({ status: "tracking", trackingMode: "phone", pickup: { ...stop("Toronto, ON"), appointmentAt: "2026-12-10T15:00:00Z" } });
    expect(loadState(missed, Date.parse("2026-12-10T16:00:00Z"))).toEqual({ label: "Late", tone: "bad", attention: true, note: "Waiting for first location" });
  });
});

describe("loadState", () => {
  it("says what needs attention first", () => {
    expect(loadState(load({ stale: true, trackingMode: "phone" }))).toEqual({ label: "Location off", tone: "bad", attention: true, note: null });
    expect(loadState(load({ stale: true }))).toMatchObject({ label: "No signal" });
    expect(loadState(load({ sharingStopped: true }))).toMatchObject({ label: "Sharing stopped", attention: true });
    expect(loadState(load({ eta: { target: "delivery", at: "2026-12-03T15:00:00Z", distanceM: 1000, lateByMinutes: 20, late: true } }))).toMatchObject({ label: "About 20 min late", tone: "bad" });
  });
  it("names each stage", () => {
    expect(loadState(load({ status: "invited", trackingMode: "phone" })).label).toBe("Waiting for driver");
    expect(loadState(load({ status: "at_pickup" })).label).toBe("At pickup");
    expect(loadState(load()).label).toBe("In transit");
    expect(loadState(load({ status: "delivered" }))).toMatchObject({ label: "Delivered", attention: false });
  });
});

describe("places and people", () => {
  it("uses the stop name, else the start of the address", () => {
    expect(stopName(load().pickup)).toBe("Metro Foods DC");
    expect(stopName(load().delivery)).toBe("693 Wonderland Rd N");
  });
  it("finds the town in a full address", () => {
    expect(stopTown(load().pickup)).toBe("Mississauga");
    expect(stopTown(load().delivery)).toBe("London");
    expect(stopTown(stop("Brampton, ON"))).toBe("Brampton");
    expect(stopTown(stop("120 James St N, Hamilton, ON L8R 2K8"))).toBe("Hamilton");
    expect(stopTown(stop("1 Ford Rd, Detroit, MI 48226, United States"))).toBe("Detroit");
    expect(stopTown(stop("Coventry Rd"))).toBe("Coventry Rd");
  });
  it("shows driver and truck for carriers, driver and carrier for brokers", () => {
    expect(whoText(load(), false)).toBe("Arjun Singh · Truck 101");
    expect(whoText(load({ carrierName: "Maple Haul" }), true)).toBe("Arjun Singh · Maple Haul");
    expect(whoText(load({ driverName: null, vehicle: null }), false)).toBe("No driver yet");
  });
});

describe("filters and counts", () => {
  const list = [load(), load({ id: "2", stale: true }), load({ id: "3", status: "invited" }), load({ id: "4", status: "delivered" }), load({ id: "5", reference: "NL-9", customerName: "Costco" })];
  it("filters by tab and search", () => {
    expect(filterLoads(list, "active").length).toBe(4);
    expect(filterLoads(list, "attention").map((l) => l.id)).toEqual(["2"]);
    expect(filterLoads(list, "waiting").map((l) => l.id)).toEqual(["3"]);
    expect(filterLoads(list, "done").map((l) => l.id)).toEqual(["4"]);
    expect(filterLoads(list, "active", "costco").map((l) => l.id)).toEqual(["5"]);
  });
  it("counts the summary tiles", () => {
    expect(countLoads(list)).toMatchObject({ active: 4, attention: 1, waiting: 1, done: 1, onTime: 2, off: 1 });
  });
});

describe("stop times", () => {
  it("joins arrival and departure", () => {
    // A fixed "today" at 3 PM UTC, the same day in Toronto, so the times show without a weekday
    // whatever hour the tests run (with the real clock this failed between midnight and 5 AM UTC).
    const day = "2026-12-10";
    const today = new Date(`${day}T15:00:00Z`);
    const ev = [
      { type: "arrived_pickup", at: `${day}T14:02:00Z`, actorName: null, latitude: null, longitude: null },
      { type: "departed_pickup", at: `${day}T14:48:00Z`, actorName: null, latitude: null, longitude: null }
    ];
    expect(stopTimes(ev, "pickup", "UTC", today)).toBe("Arrived 2:02 PM UTC · Left 2:48 PM UTC");
    expect(stopTimes(ev, "pickup", "America/Toronto", today)).toMatch(/^Arrived 9:02 AM E[SD]T · Left 9:48 AM E[SD]T$/);
    // Another day at the stop: the day is named too.
    expect(stopTimes(ev, "pickup", "America/Toronto", new Date(Date.parse(`${day}T14:02:00Z`) + 3 * 86_400_000))).toMatch(/^Arrived \w{3}, \w{3} \d{1,2} · 9:02 AM E[SD]T · Left/);
    expect(stopTimes(ev, "delivery", "UTC")).toBeNull();
  });
});

describe("licence", () => {
  const now = new Date(2026, 11, 3);
  it("counts days left", () => {
    expect(licenceDays("2026-12-15", now)).toBe(12);
    expect(licenceDays(null, now)).toBeNull();
  });
  it("warns within 30 days", () => {
    expect(licenceChip("2026-12-15", now)).toEqual({ label: "Licence 12 d left", tone: "warn" });
    expect(licenceChip("2026-11-01", now).tone).toBe("bad");
    expect(licenceChip("2027-06-01", now).tone).toBe("good");
  });
});

describe("driverState", () => {
  const now = Date.parse("2026-12-09T18:00:00Z");
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  const base: Pick<DriverItem, "app" | "vehicle" | "load" | "link" | "where"> = {
    app: { state: "sharing", speedKph: 0, batteryPct: 80, charging: false, lastReportAt: ago(1), locationAskedAt: null, canNotify: true },
    vehicle: null,
    load: null,
    link: { state: "active", at: null },
    where: { latitude: 43, longitude: -79, at: ago(2), source: "phone", phoneOff: false }
  };
  const truck = (moving: boolean) => ({ id: "v", name: "TRUCK-203", type: "truck", licensePlate: null, deviceId: "d", moving, speedKph: moving ? 100 : 0, lastSeenAt: ago(1), live: { moving, at: ago(1) } });
  it("drives from the phone, and a parked phone that checks in is Stopped", () => {
    expect(driverState({ ...base, app: { ...base.app, speedKph: 98 } }, now).label).toBe("Driving · 98 km/h");
    expect(driverState({ ...base, where: { ...base.where!, at: ago(130) } }, now)).toMatchObject({ key: "stopped", label: "Stopped · 2 h 10 min" });
  });
  it("puts the truck's tracker first: a signed-out phone in a reporting truck is not No signal", () => {
    expect(driverState({ ...base, app: { ...base.app, state: "signed_out" }, vehicle: truck(false) }, now).key).toBe("stopped");
    expect(driverState({ ...base, app: { ...base.app, state: "stale" }, vehicle: truck(true) }, now).label).toBe("Driving · 100 km/h");
  });
  it("says No signal only when the phone stopped checking in, and Location off when it is off", () => {
    expect(driverState({ ...base, app: { ...base.app, state: "stale", lastReportAt: ago(259) }, where: null }, now).label).toBe("No signal · last seen 4 h ago");
    // Same words as the load card ("Location off · last seen 47 min ago"): the last position.
    expect(driverState({ ...base, app: { ...base.app, state: "location_off" }, where: { ...base.where!, at: ago(47) } }, now).label).toBe("Location off · last seen 47 min ago");
    expect(driverState({ ...base, app: { ...base.app, state: "location_off", lastReportAt: null }, where: null }, now).label).toBe("Location off");
    expect(driverState({ ...base, app: { ...base.app, state: "no_app" }, where: null }, now).label).toBe("Waiting for app");
    expect(driverState({ ...base, link: { state: "pending", at: null } }, now).label).toBe("Waiting for app");
  });
});

describe("time", () => {
  it("shows only the clock today and adds the weekday on other days", () => {
    const now = new Date("2026-12-03T15:00:00Z");
    expect(time("2026-12-03T18:30:00Z", "UTC", now)).toBe("6:30 PM UTC");
    expect(time("2026-12-02T20:02:00Z", "UTC", now)).toBe("Wed, Dec 2 · 8:02 PM UTC");
  });
});

it("reminds about the trial only in its last days", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const ends = (d: number) => new Date(now + d * 86_400_000).toISOString();
  expect(trialNotice(null, now)).toBeNull();
  expect(trialNotice({ trialEndsAt: null }, now)).toBeNull();
  expect(trialNotice({ trialEndsAt: ends(20) }, now)).toBeNull();
  expect(trialNotice({ trialEndsAt: ends(3) }, now)).toEqual({ days: 3, text: "Your free trial ends in 3 days" });
  expect(trialNotice({ trialEndsAt: ends(0.5) }, now)?.text).toBe("Your free trial ends tomorrow");
  expect(trialNotice({ trialEndsAt: ends(8), trialReminderDays: 10 }, now)?.days).toBe(8);
  expect(trialNotice({ trialEndsAt: ends(-1) }, now)).toBeNull();
});

it("spots a whole stop pasted at once", () => {
  expect(pastedStop("", "TEB3 2651 Oldmans Crk Rd Swedesboro, NJ, 08085")).toBe(true);
  expect(pastedStop("2651 Oldmans", "2651 Oldmans C")).toBe(false); // typing
  expect(pastedStop("", "Toronto Ontario Canada")).toBe(false); // no number: the type-ahead is enough
  expect(pastedStop("", "43.65, -79.38 something")).toBe(true);
});

describe("owner app: appointments in the stop's zone (2026-12-10, load 4903116-1)", () => {
  // Swedesboro NJ delivery, Dec 10 10:30 AM EST; the company (and phone) on Pacific time.
  const nj = { name: null, address: "1771 Oldmans Creek Road, Swedesboro, NJ 08085", latitude: 39.74, longitude: -75.33, radiusM: 500, appointmentAt: "2026-12-10T15:30:00Z" };
  const l = { status: "in_transit", stale: false, sharingStopped: false, eta: null, trackingMode: "vehicle", driverName: "Gurpreet", vehicle: { id: "v", name: "Truck 12" }, stopIndex: 1, intermediateStops: [], updatedAt: "2026-12-10T12:00:00Z", pickup: { ...nj, address: "Brampton, ON", latitude: 43.7, longitude: -79.76, appointmentAt: "2026-12-09T13:00:00Z" }, delivery: nj } as unknown as LoadSummary;
  it("the Stops line names the stop's zone and day; the company's clock is only a second line", () => {
    expect(apptWhen("Appt", nj, nj.appointmentAt, "America/Los_Angeles", Date.parse("2026-12-09T20:00:00Z"))).toBe("Appt Thu, Dec 10 · 10:30 AM EST\n7:30 AM PST your time");
    expect(apptWhen("Appt", nj, nj.appointmentAt, "America/New_York", Date.parse("2026-12-10T12:00:00Z"))).toBe("Appt Today · 10:30 AM EST");
  });
  it("before: In transit with the appointment; after: Late with Missed … ago", () => {
    const before = Date.parse("2026-12-10T14:00:00Z");
    expect(loadState(l, before)).toMatchObject({ label: "In transit", tone: "good" });
    expect(etaText(l, undefined, before)).toBe("Appt Today · 10:30 AM EST");
    const after = Date.parse("2026-12-10T16:42:00Z");
    expect(loadState(l, after)).toEqual({ label: "Late", tone: "bad", attention: true, note: null });
    expect(etaText(l, undefined, after)).toBe("Missed 10:30 AM EST appt · 1 h 12 min ago");
    expect(isLoadLate(l, after)).toBe(true);
    expect(loadState({ ...l, status: "at_delivery" }, after).label).toBe("At delivery");
  });
});

describe("pickup and delivery on a load card", () => {
  const NOW = Date.parse("2026-12-10T17:00:00Z");
  it("names the town and the appointment in the stop's own zone, never without the zone", () => {
    const l = load({
      pickup: { ...stop("6300 Kennedy Road, Mississauga, ON L5T 2Z1, Canada"), appointmentAt: "2026-12-11T10:25:00Z", timeZone: "America/Toronto" },
      delivery: { ...stop("1200 W Fulton St, Chicago, IL 60607, USA"), latitude: 41.88, longitude: -87.66, appointmentAt: "2026-12-12T15:00:00Z", timeZone: "America/Chicago" }
    });
    expect(stopEnds(l, NOW)).toEqual({
      pickup: { place: "Mississauga", when: "Fri, Dec 11 · 5:25 AM EST" },
      delivery: { place: "Chicago", when: "Sat, Dec 12 · 9:00 AM CST" }
    });
  });

  it("an appointment today reads Today, a stop with no time reads nothing", () => {
    expect(stopEndWhen({ latitude: 43.6, longitude: -79.6, timeZone: "America/Toronto", appointmentAt: "2026-12-10T20:30:00Z" }, NOW)).toBe("Today · 3:30 PM EST");
    expect(stopEndWhen({ latitude: 43.6, longitude: -79.6, appointmentAt: null }, NOW)).toBeNull();
  });

  it("a stop with no appointment shows its open hours, or says so", () => {
    expect(stopEndWhen({ timeZone: "America/Toronto", fcfs: true, appointmentAt: "2026-12-11T12:00:00Z", windowEndAt: "2026-12-11T20:00:00Z" }, NOW)).toBe("Fri, Dec 11 · open 7:00 AM – 3:00 PM EST");
    expect(stopEndWhen({ timeZone: "America/Toronto", fcfs: true, appointmentAt: null }, NOW)).toBe("No appointment (FCFS)");
  });
});
