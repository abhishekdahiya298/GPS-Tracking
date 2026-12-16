import { describe, expect, it } from "vitest";
import { initials, lastSeenBy, loadNextStop, loadStopRows, type LoadStopsInput } from "./load-detail-model";
import { LOAD_STATUS_PILL, loadStatusPillClass } from "./load-meta";

const stop = (name: string) => ({ name, address: `${name} St`, appointmentAt: null, latitude: 43, longitude: -79 });
const base: LoadStopsInput = { status: "tracking", stopIndex: 0, pickup: stop("A"), delivery: stop("B"), intermediateStops: [], pickupNumber: "PU-1", deliveryNumber: null, events: [] };
const mid = (kind: "pickup" | "delivery", name: string, number?: string) => ({ ...stop(name), kind, radiusM: 300, number });
const states = (l: LoadStopsInput) => loadStopRows(l).map((r) => r.state);

describe("loadStopRows (the load page's stops list)", () => {
  it("names a two-stop load Pickup and Delivery, with each stop's own number", () => {
    const rows = loadStopRows(base);
    expect(rows.map((r) => [r.title, r.kind, r.number, r.reference, r.referenceLabel])).toEqual([
      ["Pickup", "pickup", null, "PU-1", "Pickup #"],
      ["Delivery", "delivery", null, null, "Delivery #"]
    ]);
  });

  it("numbers the stops of a multi-stop load and calls the last one Final delivery", () => {
    const rows = loadStopRows({ ...base, intermediateStops: [mid("pickup", "C", "P2"), mid("delivery", "D")] });
    expect(rows.map((r) => `${r.number} ${r.title}`)).toEqual(["1 Pickup", "2 Pickup", "3 Delivery", "4 Final delivery"]);
    expect(rows[1]!.reference).toBe("P2");
    expect(rows[2]!.referenceLabel).toBe("Delivery #");
  });

  it("follows the load along the way", () => {
    expect(states({ ...base, status: "invited" })).toEqual(["later", "later"]);
    expect(states({ ...base, status: "tracking", startsLater: true })).toEqual(["later", "later"]);
    expect(states({ ...base, status: "tracking" })).toEqual(["next", "later"]);
    expect(states({ ...base, status: "at_pickup" })).toEqual(["here", "later"]);
    expect(states({ ...base, status: "in_transit", stopIndex: 1 })).toEqual(["done", "next"]);
    expect(states({ ...base, status: "at_delivery", stopIndex: 1 })).toEqual(["done", "here"]);
    expect(states({ ...base, status: "delivered", stopIndex: 1 })).toEqual(["done", "done"]);
  });

  it("marks the current extra stop on a multi-stop load", () => {
    const l = { ...base, intermediateStops: [mid("delivery", "C"), mid("delivery", "D")] };
    expect(states({ ...l, status: "in_transit", stopIndex: 2 })).toEqual(["done", "done", "next", "later"]);
    expect(states({ ...l, status: "at_delivery", stopIndex: 1 })).toEqual(["done", "here", "later", "later"]);
  });

  it("a cancelled load keeps only the stops it reached", () => {
    const events = [{ type: "arrived_pickup", at: "2026-12-10T10:00:00.000Z", stopIndex: 0 }];
    expect(states({ ...base, status: "cancelled", events })).toEqual(["done", "later"]);
  });

  it("reads arrived and left times per stop; an event without a stop index counts for any stop of its kind", () => {
    const events = [
      { type: "arrived_pickup", at: "2026-12-10T10:00:00.000Z" },
      { type: "departed_pickup", at: "2026-12-10T11:00:00.000Z", stopIndex: 0 },
      { type: "arrived_delivery", at: "2026-12-10T15:00:00.000Z", stopIndex: 1 }
    ];
    const rows = loadStopRows({ ...base, status: "at_delivery", stopIndex: 1, events });
    expect([rows[0]!.arrivedAt, rows[0]!.departedAt]).toEqual(["2026-12-10T10:00:00.000Z", "2026-12-10T11:00:00.000Z"]);
    expect([rows[1]!.arrivedAt, rows[1]!.departedAt]).toEqual(["2026-12-10T15:00:00.000Z", null]);
  });
});

describe("loadNextStop", () => {
  it("is the stop the load heads to or stands at, and nothing before acceptance or after the end", () => {
    expect(loadNextStop({ ...base, status: "tracking" })).toMatchObject({ title: "Pickup", at: false });
    expect(loadNextStop({ ...base, status: "at_pickup" })).toMatchObject({ title: "Pickup", at: true });
    expect(loadNextStop({ ...base, status: "in_transit", stopIndex: 1 })).toMatchObject({ title: "Delivery", at: false });
    expect(loadNextStop({ ...base, status: "invited" })).toBeNull();
    expect(loadNextStop({ ...base, status: "delivered" })).toBeNull();
  });
});

describe("words on the load page", () => {
  it("says what the position comes from", () => {
    expect(lastSeenBy({ trackingMode: "vehicle", vehicle: { name: "Truck 101" } })).toBe("Truck 101 tracker");
    expect(lastSeenBy({ trackingMode: "vehicle", vehicle: null })).toBe("Truck tracker");
    expect(lastSeenBy({ trackingMode: "phone", vehicle: { name: "Truck 101" } })).toBe("Driver's phone");
  });
  it("makes avatar letters", () => {
    expect(initials("harjit singh sandhu")).toBe("HS");
    expect(initials(null)).toBe("D");
    expect(initials("  ", "?")).toBe("?");
  });
  it("gives every status its pill colours, grey while the load waits its turn", () => {
    expect(loadStatusPillClass({ status: "in_transit" })).toBe(LOAD_STATUS_PILL.in_transit);
    expect(loadStatusPillClass({ status: "tracking", startsLater: true })).toBe(LOAD_STATUS_PILL.invited);
  });
});
