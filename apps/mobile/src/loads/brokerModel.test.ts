import { describe, expect, it } from "vitest";
import { brokerChipsOf, brokerList, countBroker, docsChip, driverCarrier, endLabels, followedLine, initials, inWindow, loadsWindow, progressText, progressTone, routeLine, whereLine, windowStart, loadMapPoint, countLooks, LOOK_TONE, planLine } from "./brokerModel";
import { loadLook, type LoadSummary } from "./model";
import { MEANINGS } from "../components/chipMeaning";

const TZ = "America/Toronto";
const NOW = Date.parse("2026-12-10T19:00:00Z"); // Thu 2:00 PM in Toronto
const stop = (address: string, name: string | null = null, appointmentAt: string | null = null) => ({ name, address, latitude: 43.6, longitude: -79.6, radiusM: 300, appointmentAt, timeZone: TZ });
const load = (over: Partial<LoadSummary> = {}): LoadSummary => ({
  id: "l1",
  reference: "NL-4412",
  status: "in_transit",
  carrierName: "Dhillon Transport",
  customerName: "Costco Depot",
  cancelReason: null,
  routeDistanceM: null,
  driverName: "Gurpreet Kaur",
  driverPhone: "+14165550142",
  trackingMode: "phone",
  vehicle: null,
  pickup: stop("100 Ethel Ave, Brampton, ON L6T 1E2, Canada"),
  delivery: { ...stop("4438 King St E, Kitchener, ON N2P 2G4, Canada"), latitude: 43.4, longitude: -80.4 },
  lastPosition: { latitude: 43.5, longitude: -80.1, accuracyM: 10, speedKph: 90, at: "2026-12-10T18:59:00Z" },
  sharingStopped: false,
  stale: false,
  eta: { target: "delivery", at: "2026-12-10T21:55:00Z", distanceM: 31_000, lateByMinutes: null, late: false },
  hasShipperLink: false,
  createdAt: "2026-12-10T13:00:00Z",
  updatedAt: "2026-12-10T18:59:00Z",
  ...over
});
const mid = { kind: "delivery" as const, name: "Stop", address: "1 Main St, Guelph, ON N1H 1A1", latitude: 43.5, longitude: -80.25, radiusM: 300, appointmentAt: null };

describe("filter chips", () => {
  it("puts each load under the chips the canvas shows", () => {
    expect(brokerChipsOf(load())).toEqual(["all", "transit", "road"]);
    expect(brokerChipsOf(load({ status: "at_pickup" }))).toEqual(["all", "pickup"]);
    expect(brokerChipsOf(load({ eta: { target: "delivery", at: "2026-12-10T21:55:00Z", distanceM: 1, lateByMinutes: 25, late: true } }))).toEqual(["all", "transit", "road", "late"]);
    expect(brokerChipsOf(load({ stale: true }))).toEqual(["all", "transit", "road", "off"]);
    // Not accepted yet: "Not started" while the pickup is ahead, "Waiting for driver" once it is due.
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    const due = new Date(Date.now() - 3_600_000).toISOString();
    const invited = load({ status: "invited", lastPosition: null, eta: null });
    expect(brokerChipsOf({ ...invited, pickup: { ...invited.pickup, appointmentAt: soon } })).toEqual(["all", "later"]);
    expect(brokerChipsOf({ ...invited, pickup: { ...invited.pickup, appointmentAt: due } })).toContain("waiting");
    expect(brokerChipsOf(load({ status: "delivered" }))).toEqual(["all", "done"]);
    expect(brokerChipsOf(load({ status: "cancelled" }))).toEqual(["all", "cancelled"]);
  });
  it("counts them", () => {
    const c = countBroker([load(), load({ status: "delivered" }), load({ stale: true })]);
    expect(c).toMatchObject({ all: 3, road: 2, off: 1, done: 1, late: 0 });
  });
  it("a late load with its location off is under Late too, like the website (2026-12-11, MTZ-1002)", () => {
    const late = { target: "delivery" as const, at: "2026-12-10T21:55:00Z", distanceM: 1, lateByMinutes: 25, late: true };
    expect(brokerChipsOf(load({ stale: true, eta: late }))).toEqual(["all", "transit", "road", "late", "off"]);
    expect(brokerChipsOf(load({ sharingStopped: true, eta: late }))).toEqual(["all", "transit", "road", "late", "off"]);
    expect(countBroker([load({ stale: true, eta: late }), load({ stale: true })])).toMatchObject({ late: 1, off: 2 });
    expect(progressTone(load({ stale: true, eta: late }))).toBe("bad");
  });
  it("a missed appointment with the location off: the missed words still show after 'location is off'", () => {
    const l = load({ stale: true, eta: null, stopIndex: 1, delivery: stop("1771 Oldmans Creek Rd, Swedesboro, NJ 08085, USA", null, "2026-12-10T15:30:00Z") });
    const after = Date.parse("2026-12-10T16:42:00Z");
    expect(brokerChipsOf(l, after)).toContain("late");
    const p = progressText(l, after);
    expect(p.text).toMatch(/no ETA, location is off/);
    expect(p.after).toMatchObject({ tone: "bad", label: expect.stringMatching(/^Missed /) });
  });
});

describe("time window", () => {
  it("starts on Monday or today, in the company's zone", () => {
    expect(windowStart("week", TZ, new Date(NOW))?.toISOString()).toBe("2026-12-07T05:00:00.000Z");
    expect(windowStart("today", TZ, new Date(NOW))?.toISOString()).toBe("2026-12-10T05:00:00.000Z");
    expect(windowStart("any", TZ, new Date(NOW))).toBeNull();
  });
  it("a load under way always shows; a finished one when it ended in the period; next week's pickup waits (the website's rule)", () => {
    const week = loadsWindow("week", TZ, new Date(NOW));
    expect(week?.end.toISOString()).toBe("2026-12-14T05:00:00.000Z");
    expect(inWindow(load({ createdAt: "2026-11-01T00:00:00Z" }), week)).toBe(true);
    expect(inWindow(load({ status: "delivered", endedAt: "2026-12-06T20:00:00Z", updatedAt: "2026-12-08T00:00:00Z" }), week)).toBe(false);
    expect(inWindow(load({ status: "delivered", endedAt: "2026-12-08T14:00:00Z" }), week)).toBe(true);
    // Older servers without endedAt: the last change.
    expect(inWindow(load({ status: "delivered", updatedAt: "2026-12-01T00:00:00Z" }), week)).toBe(false);
    // Not started, pickup next week: not in This week or Today; All time has it.
    const next = load({ status: "invited", pickup: { ...load().pickup, appointmentAt: "2026-12-16T15:00:00Z" } });
    expect(inWindow(next, week)).toBe(false);
    expect(inWindow(next, loadsWindow("today", TZ, new Date(NOW)))).toBe(false);
    expect(inWindow(next, null)).toBe(true);
  });
  it("filters, searches, counts in scope and sorts on the road first", () => {
    const a = load({ id: "a", status: "invited", eta: null, lastPosition: null });
    const b = load({ id: "b" });
    const c = load({ id: "c", status: "delivered", createdAt: "2026-10-01T00:00:00Z", endedAt: "2026-10-02T00:00:00Z" });
    const r = brokerList([a, b, c], { filter: "all", q: "", window: loadsWindow("week", TZ, new Date(NOW)) });
    expect(r.rows.map((l) => l.id)).toEqual(["b", "a"]);
    expect(r.counts.done).toBe(0);
    expect(brokerList([a, b, c], { filter: "all", q: "kitchener", window: null }).rows).toHaveLength(3);
    expect(brokerList([a, b, c], { filter: "all", q: "nope", window: null }).rows).toHaveLength(0);
  });
  it("new chips: stage by stage, cancelled, and archived on its own", () => {
    expect(brokerChipsOf(load({ status: "tracking" }))).toEqual(expect.arrayContaining(["heading", "road"]));
    expect(brokerChipsOf(load({ status: "in_transit" }))).toEqual(expect.arrayContaining(["transit", "road"]));
    expect(brokerChipsOf(load({ status: "at_delivery" }))).toEqual(expect.arrayContaining(["delivery", "road"]));
    expect(brokerChipsOf(load({ status: "cancelled" }))).toEqual(["all", "cancelled"]);
    expect(brokerChipsOf(load({ status: "delivered", archivedAt: "2026-12-09T00:00:00Z" }))).toEqual(["archived"]);
  });
  it("sorts by load number or newest when asked", () => {
    const a = load({ id: "a", reference: "L-10", createdAt: "2026-12-01T00:00:00Z" });
    const b = load({ id: "b", reference: "L-9", createdAt: "2026-12-03T00:00:00Z" });
    expect(brokerList([a, b], { filter: "all", q: "", window: null, sort: "ref" }).rows.map((l) => l.id)).toEqual(["b", "a"]);
    expect(brokerList([a, b], { filter: "all", q: "", window: null, sort: "newest" }).rows.map((l) => l.id)).toEqual(["b", "a"]);
  });
});

describe("card lines", () => {
  it("route with extra stops", () => {
    expect(routeLine(load())).toEqual({ route: "Brampton → Kitchener", extra: null });
    expect(routeLine(load({ intermediateStops: [mid, mid] })).extra).toBe("+2 stops");
    expect(routeLine(load({ intermediateStops: [mid] })).extra).toBe("+1 stop");
  });
  it("says stop, ETA and on time or late once", () => {
    expect(progressText(load(), NOW)).toEqual({ text: "Stop 2 of 2 · ETA 4:55 PM EST", after: { label: "On time", tone: "good" } });
    expect(progressText(load({ eta: { target: "delivery", at: "2026-12-10T21:55:00Z", distanceM: 1, lateByMinutes: 25, late: true } }), NOW).after).toEqual({ label: "About 25 min late", tone: "bad" });
    expect(progressText(load({ intermediateStops: [mid], stopIndex: 1 }), NOW).text).toMatch(/^Stop 2 of 3 · ETA/);
    expect(progressText(load({ stale: true }), NOW)).toEqual({ text: "Stop 2 of 2 · no ETA, location is off", after: null });
    expect(progressText(load({ stale: true, trackingMode: "vehicle" }), NOW).text).toContain("no signal");
    expect(progressText(load({ status: "at_pickup", eta: null }), NOW).text).toBe("Stop 1 of 2 · at pickup");
  });
  it("not started: pickup time and how long until it", () => {
    const r = progressText(load({ status: "invited", eta: null, pickup: stop("x, Milton, ON", null, "2026-12-10T23:00:00Z") }), NOW);
    expect(r).toEqual({ text: "Pickup today 6:00 PM EST", after: { label: "in 4 h", tone: "quiet" } });
  });
  it("long form for the load summary: date and zone", () => {
    expect(progressText(load(), NOW, true).text).toBe("Stop 2 of 2 · ETA 4:55 PM EST");
    const r = progressText(load({ status: "invited", eta: null, pickup: stop("x, Milton, ON", null, "2026-12-10T23:00:00Z") }), NOW, true);
    expect(r).toEqual({ text: "Pickup Today · 6:00 PM EST", after: { label: "Starts in 4 h", tone: "quiet" } });
  });
  it("delivered: the delivered time and on time or late against the appointment", () => {
    expect(progressText(load({ status: "delivered", updatedAt: "2026-12-10T16:40:00Z" }), NOW).text).toBe("Delivered today 11:40 AM EST");
    const appt = stop("x, Kitchener, ON", null, "2026-12-10T15:00:00Z");
    expect(progressText(load({ status: "delivered", endedAt: "2026-12-10T16:00:00Z", updatedAt: "2026-12-10T18:00:00Z", delivery: appt, delivered: { late: true, lateByMinutes: 60 } }), NOW)).toEqual({ text: "Delivered today 11:00 AM EST", after: { label: "About 1 h late", tone: "bad" } });
    expect(progressText(load({ status: "delivered", endedAt: "2026-12-10T15:10:00Z", delivery: appt, delivered: { late: false, lateByMinutes: 10 } }), NOW).after).toEqual({ label: "On time", tone: "good" });
    // Older servers: worked out here with the same grace.
    expect(progressText(load({ status: "delivered", endedAt: "2026-12-10T15:40:00Z", delivery: appt }), NOW).after?.tone).toBe("bad");
  });
  it("a passed appointment the load hasn't reached reads late, with when and how long ago (2026-12-10)", () => {
    const appt = stop("1771 Oldmans Creek Road, Swedesboro, NJ", null, "2026-12-10T15:30:00Z");
    const l = load({ delivery: { ...appt, latitude: 39.74, longitude: -75.33 }, eta: null });
    const after = Date.parse("2026-12-10T16:42:00Z");
    expect(progressText(l, after)).toEqual({ text: "Stop 2 of 2", after: { label: "Missed 10:30 AM EST appt · 1 h 12 min ago", tone: "bad" } });
    expect(brokerChipsOf(l, after)).toContain("late");
    expect(brokerChipsOf(l, Date.parse("2026-12-10T14:00:00Z"))).not.toContain("late");
  });
  it("bar colour", () => {
    expect(progressTone(load())).toBe("brand");
    expect(progressTone(load({ stale: true }))).toBe("neutral");
    expect(progressTone(load({ status: "delivered" }))).toBe("good");
  });
  it("where: full address with age, last seen, invite, delivered", () => {
    expect(whereLine(load(), "Hwy 401 W, Cambridge, ON N1R 5S6", NOW)).toEqual({ source: "phone", text: "Hwy 401 W, Cambridge, ON N1R 5S6", ago: "1 min ago" });
    expect(whereLine(load({ stale: true }), "Hwy 115 N, Clarington, ON", NOW)).toMatchObject({ source: "phone_off", text: "Last seen: Hwy 115 N, Clarington, ON" });
    expect(whereLine(load({ status: "invited", lastPosition: null, driverPhone: "+14165550187" }), null, NOW).text).toBe("Sent to (416) 555-0187. Waiting for the driver to accept in the app.");
    expect(whereLine(load({ status: "delivered" }), null, NOW).text).toBe("Delivered: 4438 King St E, Kitchener, ON N2P 2G4, Canada");
    expect(whereLine(load(), null, NOW).text).toBe("Location received");
  });
  it("who, docs and initials", () => {
    expect(driverCarrier(load())).toBe("Gurpreet Kaur · Dhillon Transport");
    expect(driverCarrier(load({ driverName: null, carrierName: null }))).toBe("No driver yet");
    expect(docsChip(load({ paperwork: { requiredDone: 1, requiredCount: 2, missing: 0, docs: 1 } }))).toEqual({ label: "Docs 1/2", missing: false });
    expect(docsChip(load({ paperwork: { requiredDone: 1, requiredCount: 2, missing: 1, docs: 1 } }))).toEqual({ label: "1 doc missing", missing: true });
    expect(docsChip(load())).toBeNull();
    expect(initials("Gurpreet Kaur")).toBe("GK");
    expect(initials(null)).toBe("?");
  });
  it("summary labels and who follows the load", () => {
    const d = { ...load(), events: [{ type: "departed_pickup", at: "2026-12-10T14:48:00Z" }] };
    expect(endLabels(d, new Date(NOW))).toEqual({ from: "A · Brampton · left 9:48 AM EST", to: "B · Kitchener" });
    expect(followedLine({ ...load(), acceptedAt: "2026-12-10T13:41:00Z" }, new Date(NOW))).toBe("Followed by the driver's phone · (416) 555-0142 · accepted 8:41 AM EST");
    expect(followedLine({ ...load({ trackingMode: "vehicle", vehicle: { id: "v", name: "Truck 12" } }), acceptedAt: null })).toBe("Followed by Truck 12's tracker");
  });
});

describe("map dot (bug 22)", () => {
  it("sits at the last position, never at the delivery", () => {
    const l = load({ lastPosition: { latitude: 41.9584, longitude: -86.2955, accuracyM: 5, speedKph: 80, at: "2026-12-10T18:59:00Z" } });
    expect(loadMapPoint(l)).toEqual([-86.2955, 41.9584]);
    expect(loadMapPoint(l)).not.toEqual([l.delivery.longitude, l.delivery.latitude]);
  });
  it("waits at the pickup before the start, and has no dot on the road without a position", () => {
    expect(loadMapPoint(load({ status: "invited", lastPosition: null }))).toEqual([load().pickup.longitude, load().pickup.latitude]);
    expect(loadMapPoint(load({ status: "in_transit", lastPosition: null }))).toBeNull();
  });
});

describe("loads map counts (B2)", () => {
  const late = { target: "delivery" as const, at: "2026-12-10T21:55:00Z", distanceM: 31_000, lateByMinutes: 25, late: true };
  const missedPickup = stop("100 Ethel Ave, Brampton, ON L6T 1E2, Canada", null, "2026-12-10T15:00:00Z");
  const list = [
    load(),
    load({ id: "l2", status: "at_pickup" }),
    load({ id: "l3", eta: late }),
    // Late with its location off: one load, counted once, under Late.
    load({ id: "l4", eta: late, stale: true }),
    load({ id: "l5", stale: true }),
    load({ id: "l6", sharingStopped: true }),
    load({ id: "l7", status: "invited", lastPosition: null, eta: null }),
    // Not accepted and the pickup time has passed: Late, not also "Not started".
    load({ id: "l8", status: "invited", lastPosition: null, eta: null, pickup: missedPickup }),
    // Accepted, waiting its turn behind another load: not started.
    load({ id: "l9", status: "tracking", startsLater: true, lastPosition: null, eta: null }),
    load({ id: "l10", status: "delivered" }),
    load({ id: "l11", status: "cancelled" })
  ];
  it("counts every open load once, so the pills add up to the dots' loads", () => {
    const c = countLooks(list, NOW);
    expect(c).toEqual({ on_time: 2, late: 3, off: 2, waiting: 2 });
    expect(c.on_time + c.late + c.off + c.waiting).toBe(list.filter((l) => !["delivered", "cancelled", "declined"].includes(l.status)).length);
  });
  it("a dot has the colour of its count pill", () => {
    expect(LOOK_TONE[loadLook(list[0]!, NOW)]).toBe(MEANINGS.on_time.tone);
    expect(LOOK_TONE[loadLook(list[3]!, NOW)]).toBe(MEANINGS.late.tone);
    expect(LOOK_TONE[loadLook(list[4]!, NOW)]).toBe(MEANINGS.location_off.tone);
    expect(LOOK_TONE.waiting).toBe("neutral");
  });
});

describe("the still-to-go line on a load's map", () => {
  const a: [number, number] = [-79.6, 43.6];
  const b: [number, number] = [-80.4, 43.4];
  const at: [number, number] = [-80.1, 43.5];
  it("heading to the pickup: goes to the pickup first, then the delivery", () => {
    expect(planLine(load({ status: "tracking", stopIndex: 0 }))).toEqual([at, a, b]);
  });
  it("under way: only the stops still to reach, in order", () => {
    expect(planLine(load({ status: "in_transit", stopIndex: 1 }))).toEqual([at, b]);
    expect(planLine(load({ status: "in_transit", stopIndex: 1, intermediateStops: [mid] }))).toEqual([at, [mid.longitude, mid.latitude], b]);
    expect(planLine(load({ status: "in_transit", stopIndex: 2, intermediateStops: [mid] }))).toEqual([at, b]);
  });
  it("no position yet: the whole route; ended: nothing", () => {
    expect(planLine(load({ status: "invited", stopIndex: 0, lastPosition: null, intermediateStops: [mid] }))).toEqual([a, [mid.longitude, mid.latitude], b]);
    expect(planLine(load({ status: "delivered", stopIndex: 1 }))).toBeNull();
  });
  it("a caller with no status (older screens) is read from the stop index", () => {
    const l = load({ stopIndex: 0 });
    const noStatus = { pickup: l.pickup, delivery: l.delivery, lastPosition: l.lastPosition };
    expect(planLine({ ...noStatus, stopIndex: 0 })).toEqual([at, a, b]);
    expect(planLine({ ...noStatus, stopIndex: 1 })).toEqual([at, b]);
  });
});

describe("the Archived chip and the period", () => {
  const week = loadsWindow("week", TZ, new Date(NOW));
  const list = [
    load(),
    load({ id: "l2", status: "delivered", endedAt: "2026-12-09T15:00:00Z" }),
    // Delivered a month ago: outside this week.
    load({ id: "l3", status: "delivered", endedAt: "2026-11-05T15:00:00Z", updatedAt: "2026-11-05T15:00:00Z" }),
    // Archived long ago: listed under Archived whatever the period.
    load({ id: "l4", status: "delivered", endedAt: "2026-10-01T15:00:00Z", updatedAt: "2026-10-01T15:00:00Z", archivedAt: "2026-10-02T00:00:00Z" })
  ];
  it("opening Archived shows every archived load and leaves the other chips' counts as they were", () => {
    const all = brokerList(list, { filter: "all", q: "", window: week });
    const archived = brokerList(list, { filter: "archived", q: "", window: week });
    expect(archived.rows.map((l) => l.id)).toEqual(["l4"]);
    expect(archived.counts).toEqual(all.counts);
    expect(all.counts).toMatchObject({ all: 2, done: 1, archived: 1 });
    expect(all.rows.map((l) => l.id)).toEqual(["l1", "l2"]);
  });
});
