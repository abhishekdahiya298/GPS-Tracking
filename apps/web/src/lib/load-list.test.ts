import { describe, expect, it } from "vitest";
import { chipsOf, LoadListQuery, pageLoads, parseLoadListQuery, sortLoads, windowStart } from "./load-list-core";
import type { LoadSummaryDto } from "./loads";

const NOW = Date.parse("2026-12-09T15:00:00Z"); // Wednesday
const stop = (at: string | null) => ({ name: "X", address: "1 Main St, Town, ON", latitude: 43, longitude: -79, radiusM: 300, appointmentAt: at });
function load(p: Partial<LoadSummaryDto> & { id: string }): LoadSummaryDto {
  return {
    reference: p.id,
    status: "in_transit",
    carrierName: null,
    customerName: null,
    pickupNumber: null,
    deliveryNumber: null,
    distance: { meters: 1000, estimated: false },
    cancelReason: null,
    routeDistanceM: null,
    driverName: "Sam",
    driverPhone: "+14165550100",
    trackingMode: "phone",
    vehicle: null,
    intermediateStops: [],
    stopIndex: 0,
    pickup: stop(null),
    delivery: stop(null),
    lastPosition: null,
    sharingStopped: false,
    stale: false,
    eta: null,
    near: null,
    hasShipperLink: false,
    createdAt: "2026-12-08T10:00:00Z",
    updatedAt: "2026-12-08T10:00:00Z",
    ...p
  } as LoadSummaryDto;
}

describe("load list", () => {
  it("puts each load in the right chips", () => {
    expect(chipsOf(load({ id: "a" }), NOW)).toEqual(["all", "transit", "road"]);
    expect(chipsOf(load({ id: "b", status: "invited", driverName: null, driverPhone: null, pickup: stop("2026-12-10T10:00:00Z") }), NOW)).toEqual(["all", "nodriver", "later"]);
    expect(chipsOf(load({ id: "c", status: "delivered", paperwork: { requiredDone: 0, requiredCount: 2, missing: 2, docs: 0 } }), NOW)).toEqual(["all", "delivered", "paperwork"]);
    // A finished load never "needs a driver".
    expect(chipsOf(load({ id: "d", status: "cancelled", driverName: null, driverPhone: null }), NOW)).toEqual(["all", "cancelled"]);
  });

  it("counts every chip, then filters, sorts and pages", () => {
    const all = Array.from({ length: 30 }, (_, i) => load({ id: `L${i + 1}`, status: i < 12 ? "in_transit" : "delivered" }));
    const p = pageLoads(all, LoadListQuery.parse({ chip: "road", pageSize: 10, page: 2 }), NOW);
    expect(p.counts.all).toBe(30);
    expect(p.counts.road).toBe(12);
    expect(p.counts.delivered).toBe(18);
    expect(p.total).toBe(12);
    expect(p.items.map((l) => l.id)).toHaveLength(2);
    expect(p.page).toBe(2);
    expect(p.onRoad).toBe(12);
  });

  it("keeps the page in range when the list shrinks", () => {
    const p = pageLoads([load({ id: "a" })], LoadListQuery.parse({ page: 9 }), NOW);
    expect(p.page).toBe(1);
    expect(p.items).toHaveLength(1);
  });

  it("sorts active before finished, on the road first, nearest ETA first", () => {
    const list = [
      load({ id: "done", status: "delivered" }),
      load({ id: "later", status: "invited" }),
      load({ id: "far", eta: { target: "delivery", at: "2026-12-09T20:00:00Z", distanceM: 1, lateByMinutes: null, late: false } }),
      load({ id: "near", eta: { target: "delivery", at: "2026-12-09T16:00:00Z", distanceM: 1, lateByMinutes: null, late: false } })
    ];
    expect(sortLoads(list, "soonest").map((l) => l.id)).toEqual(["near", "far", "later", "done"]);
    expect(sortLoads([load({ id: "L10" }), load({ id: "L9" })], "ref").map((l) => l.id)).toEqual(["L9", "L10"]);
  });

  it("starts the week on Monday in the company's time zone", () => {
    expect(windowStart("week", "America/Toronto", new Date(NOW))?.toISOString()).toBe("2026-12-07T05:00:00.000Z");
    expect(windowStart("today", "America/Toronto", new Date(NOW))?.toISOString()).toBe("2026-12-09T05:00:00.000Z");
    expect(windowStart("any", "America/Toronto", new Date(NOW))).toBeNull();
  });

  it("falls back to defaults for bad URL values", () => {
    expect(parseLoadListQuery({ chip: "nope", when: "x", sort: "y", page: "-3", pageSize: "7" })).toEqual({ chip: "all", when: "week", sort: "soonest", q: "", page: 1, pageSize: 25 });
  });
});
