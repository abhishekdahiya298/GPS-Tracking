import { describe, expect, it } from "vitest";
import { chipsOf, loadInWindow, loadWindow, sortLoads, type ListLoad } from "./load-list";

const TZ = "America/Toronto";
// Wednesday 2026-12-09, noon in Toronto.
const NOW = new Date("2026-12-09T17:00:00Z");
const load = (o: Partial<ListLoad> = {}): ListLoad => ({
  reference: "L-1",
  status: "invited",
  driverName: "Harjit",
  driverPhone: "+14165550101",
  trackingMode: "phone",
  pickup: { appointmentAt: null },
  delivery: { appointmentAt: null },
  createdAt: "2026-12-01T12:00:00Z",
  ...o
});

describe("loadWindow", () => {
  it("today is the company's calendar day", () => {
    const w = loadWindow("today", TZ, NOW)!;
    expect(w.start.toISOString()).toBe("2026-12-09T05:00:00.000Z");
    expect(w.end.toISOString()).toBe("2026-12-10T05:00:00.000Z");
  });
  it("this week runs Monday to Sunday", () => {
    const w = loadWindow("week", TZ, NOW)!;
    expect(w.start.toISOString()).toBe("2026-12-07T05:00:00.000Z");
    expect(w.end.toISOString()).toBe("2026-12-14T05:00:00.000Z");
  });
  it("on a Sunday the week still started the Monday before", () => {
    expect(loadWindow("week", TZ, new Date("2026-12-13T17:00:00Z"))!.start.toISOString()).toBe("2026-12-07T05:00:00.000Z");
  });
  it("all time has no window", () => expect(loadWindow("any", TZ, NOW)).toBeNull());
});

describe("loadInWindow", () => {
  const today = loadWindow("today", TZ, NOW);
  const week = loadWindow("week", TZ, NOW);
  it("a load under way is always today's work", () => {
    expect(loadInWindow(load({ status: "in_transit", pickup: { appointmentAt: "2026-12-01T15:00:00Z" } }), today)).toBe(true);
  });
  it("next week's pickup is not in Today or This week", () => {
    const l = load({ pickup: { appointmentAt: "2026-12-16T15:00:00Z" } });
    expect(loadInWindow(l, today)).toBe(false);
    expect(loadInWindow(l, week)).toBe(false);
    expect(loadInWindow(l, null)).toBe(true);
  });
  it("Friday's pickup is in This week but not Today", () => {
    const l = load({ pickup: { appointmentAt: "2026-12-11T15:00:00Z" } });
    expect(loadInWindow(l, today)).toBe(false);
    expect(loadInWindow(l, week)).toBe(true);
  });
  it("a pickup already past and not started still shows", () => {
    expect(loadInWindow(load({ pickup: { appointmentAt: "2026-12-02T15:00:00Z" } }), today)).toBe(true);
  });
  it("a phone load waiting its turn counts by its pickup time", () => {
    expect(loadInWindow(load({ status: "tracking", startsLater: true, pickup: { appointmentAt: "2026-12-20T15:00:00Z" } }), week)).toBe(false);
  });
  it("picked up last week, delivered today: in Today", () => {
    const l = load({ status: "delivered", pickup: { appointmentAt: "2026-12-03T15:00:00Z" }, endedAt: "2026-12-09T15:00:00Z" });
    expect(loadInWindow(l, today)).toBe(true);
  });
  it("delivered last week is not in This week", () => {
    const l = load({ status: "delivered", pickup: { appointmentAt: "2026-12-01T15:00:00Z" }, endedAt: "2026-12-02T15:00:00Z" });
    expect(loadInWindow(l, week)).toBe(false);
  });
  it("a finished load without an end time falls back to its pickup time", () => {
    expect(loadInWindow(load({ status: "cancelled", pickup: { appointmentAt: "2026-12-09T15:00:00Z" } }), today)).toBe(true);
  });
});

describe("chipsOf", () => {
  const now = NOW.getTime();
  it("names each stage of an active load", () => {
    expect(chipsOf(load({ status: "tracking" }), now)).toEqual(["all", "heading", "road"]);
    expect(chipsOf(load({ status: "at_pickup" }), now)).toEqual(["all", "pickup"]);
    expect(chipsOf(load({ status: "in_transit" }), now)).toEqual(["all", "transit", "road"]);
    expect(chipsOf(load({ status: "at_delivery" }), now)).toEqual(["all", "atdelivery", "road"]);
  });
  it("late is its own chip, never on a finished load", () => {
    expect(chipsOf(load({ status: "in_transit", late: true }), now)).toContain("late");
    expect(chipsOf(load({ status: "delivered", late: true }), now)).not.toContain("late");
  });
  it("cancelled and declined loads share a chip", () => {
    expect(chipsOf(load({ status: "cancelled" }), now)).toEqual(["all", "cancelled"]);
    expect(chipsOf(load({ status: "declined" }), now)).toEqual(["all", "cancelled"]);
  });
  it("an archived load is only under Archived", () => {
    expect(chipsOf(load({ status: "delivered", archivedAt: "2026-12-09T00:00:00Z", paperwork: { missing: 1 } }), now)).toEqual(["archived"]);
  });
  it("needs a driver and not started", () => {
    const l = load({ driverName: null, driverPhone: null, pickup: { appointmentAt: "2026-12-11T15:00:00Z" } });
    expect(chipsOf(l, now)).toEqual(["all", "nodriver", "later"]);
  });
  it("paperwork missing shows on delivered loads, not cancelled ones", () => {
    expect(chipsOf(load({ status: "delivered", paperwork: { missing: 1 } }), now)).toEqual(["all", "delivered", "paperwork"]);
    expect(chipsOf(load({ status: "cancelled", paperwork: { missing: 1 } }), now)).toEqual(["all", "cancelled"]);
  });
});

describe("sortLoads", () => {
  const a = load({ reference: "L-10", status: "delivered", createdAt: "2026-12-03T00:00:00Z", pickup: { appointmentAt: "2026-12-05T10:00:00Z" }, delivery: { appointmentAt: "2026-12-08T10:00:00Z" } });
  const b = load({ reference: "L-9", status: "in_transit", createdAt: "2026-12-01T00:00:00Z", pickup: { appointmentAt: "2026-12-06T10:00:00Z" }, delivery: { appointmentAt: "2026-12-07T10:00:00Z" }, eta: { at: "2026-12-09T20:00:00Z", lateByMinutes: 30 } });
  const c = load({ reference: "L-11", status: "invited", createdAt: "2026-12-02T00:00:00Z" });
  const refs = (s: Parameters<typeof sortLoads>[1]) => sortLoads([a, b, c], s).map((l) => l.reference);
  it("soonest: on the road, then waiting, then finished", () => expect(refs("soonest")).toEqual(["L-9", "L-11", "L-10"]));
  it("load number sorts by number, not by letters", () => expect(refs("ref")).toEqual(["L-9", "L-10", "L-11"]));
  it("newest first", () => expect(refs("newest")).toEqual(["L-10", "L-11", "L-9"]));
  it("pickup and delivery time put loads without a time last", () => {
    expect(refs("pickup")).toEqual(["L-10", "L-9", "L-11"]);
    expect(refs("delivery")).toEqual(["L-9", "L-10", "L-11"]);
  });
  it("most late first", () => expect(refs("late")[0]).toBe("L-9"));

  it("a load the driver has not accepted yet is under Waiting for driver, not lost under All", () => {
    const now = NOW.getTime();
    const past = { appointmentAt: new Date(now - 3_600_000).toISOString() };
    const future = { appointmentAt: new Date(now + 86_400_000).toISOString() };
    expect(chipsOf(load({ status: "invited", pickup: past }), now)).toContain("waiting");
    expect(chipsOf(load({ status: "invited", pickup: { appointmentAt: null } }), now)).toContain("waiting");
    // Due later: "Not started". Nobody to wait for: "Needs a driver". Accepted: its stage.
    expect(chipsOf(load({ status: "invited", pickup: future }), now)).not.toContain("waiting");
    expect(chipsOf(load({ status: "invited", driverName: null, driverPhone: null, pickup: past }), now)).not.toContain("waiting");
    expect(chipsOf(load({ status: "tracking", pickup: past }), now)).not.toContain("waiting");
  });
});
