import { describe, expect, it } from "vitest";
import type { IntermediateStop } from "@rio-gps/core/loads";
import { draftsFrom, fcfsFields, fcfsProblem, finalTitle, mainStopPatch, firstPickupTitle, isUnderWay, moveStop, newStop, openOf, popDelivery, reachedText, removeStop, routeOrder, stopTitles, stopsComplete, stopsPayload } from "./stops";
import { NO_TEAM, teamPayload } from "./team";

const stop = (kind: "pickup" | "delivery", n: number, over: Partial<IntermediateStop> = {}): IntermediateStop => ({
  kind,
  name: `${kind} ${n}`,
  address: `${n} Main St, Milton, ON, Canada`,
  latitude: 43 + n / 100,
  longitude: -79 - n / 100,
  radiusM: 500,
  appointmentAt: null,
  number: null,
  ...over
});
// Route: Pickup 1 (main) → P2 → D1 → D2 → final delivery
const stored = [stop("pickup", 2), stop("delivery", 1), stop("delivery", 2)];

describe("draftsFrom", () => {
  it("locks nothing before pickup", () => {
    expect(draftsFrom(stored, "tracking", 0).some((r) => r.fixed)).toBe(false);
    expect(draftsFrom(stored).some((r) => r.fixed)).toBe(false);
  });
  it("locks the stops already reached, with their place in the route", () => {
    // Heading to extra stop 2 (Delivery 1): Pickup 2 is reached.
    const rows = draftsFrom(stored, "in_transit", 2);
    expect(rows.map((r) => r.fixed)).toEqual([true, false, false]);
    expect(rows[0]!.routeIndex).toBe(1);
    // At Delivery 1: it counts as reached too.
    expect(draftsFrom(stored, "at_delivery", 2).map((r) => r.fixed)).toEqual([true, true, false]);
  });
  it("keeps number, time and zone", () => {
    const [r] = draftsFrom([stop("pickup", 2, { number: "PO 1", appointmentAt: "2026-12-10T15:00:00.000Z", timeZone: "America/Toronto" })]);
    expect(r).toMatchObject({ number: "PO 1", place: { timeZone: "America/Toronto" } });
    expect(r!.at?.toISOString()).toBe("2026-12-10T15:00:00.000Z");
  });
});

describe("isUnderWay", () => {
  it("is true from the first pickup on", () => {
    expect(isUnderWay("invited")).toBe(false);
    expect(isUnderWay("tracking")).toBe(false);
    expect(isUnderWay("at_pickup")).toBe(true);
    expect(isUnderWay("in_transit")).toBe(true);
  });
});

describe("editing a load under way", () => {
  const rows = draftsFrom(stored, "in_transit", 2); // P2 reached

  it("keeps reached stops in front, then pickups ahead, then deliveries ahead", () => {
    const more = [...rows, newStop(10, "pickup"), newStop(11, "delivery")];
    expect(routeOrder(more).map((r) => r.id)).toEqual([0, 10, 1, 2, 11]);
    expect(stopTitles(more).get(10)).toBe("Pickup 3");
    expect(stopTitles(more).get(11)).toBe("Delivery 3");
    expect(firstPickupTitle(more)).toBe("Pickup 1");
    expect(finalTitle(more)).toBe("Delivery 4 · final");
  });
  it("moves stops ahead within their kind, never a reached one", () => {
    expect(routeOrder(moveStop(rows, 2, -1)).map((r) => r.id)).toEqual([0, 2, 1]);
    expect(routeOrder(moveStop(rows, 1, -1)).map((r) => r.id)).toEqual([0, 1, 2]); // already first ahead
    expect(moveStop(rows, 0, 1)).toEqual(rows);
  });
  it("removes only stops ahead", () => {
    expect(removeStop(rows, 0)).toHaveLength(3);
    expect(removeStop(rows, 1).map((r) => r.id)).toEqual([0, 2]);
  });
  it("Add delivery moves the final delivery into the list; removing the final brings it back", () => {
    const final = { place: { name: "Costco", address: "Kitchener", latitude: 43.4, longitude: -80.4 }, at: null, number: "D-7" };
    const added = [...rows, newStop(20, "delivery", final)];
    expect(openOf(added, "delivery").at(-1)).toMatchObject({ id: 20, number: "D-7", place: { name: "Costco" } });
    const popped = popDelivery(added);
    expect(popped?.final).toMatchObject({ number: "D-7", place: { name: "Costco" } });
    expect(popped?.rows.map((r) => r.id)).toEqual([0, 1, 2]);
  });
  it("never pops a reached delivery", () => {
    const all = draftsFrom(stored, "in_transit", 4); // every extra stop reached
    expect(all.every((r) => r.fixed)).toBe(true);
    expect(popDelivery(all)).toBeNull();
  });
  it("sends the reached prefix unchanged, in route order", () => {
    const edited = moveStop([...rows, newStop(30, "pickup", { place: { name: null, address: "Oakville", latitude: 43.45, longitude: -79.68 }, at: null, number: " P-9 " })], 2, -1);
    const body = stopsPayload(edited);
    expect(body.map((s) => [s.kind, s.address])).toEqual([
      ["pickup", stored[0]!.address],
      ["pickup", "Oakville"],
      ["delivery", stored[2]!.address],
      ["delivery", stored[1]!.address]
    ]);
    expect(body[0]).toMatchObject({ latitude: stored[0]!.latitude, longitude: stored[0]!.longitude, radiusM: 500 });
    expect(body[1]).toMatchObject({ number: "P-9", name: null, radiusM: 500, appointmentAt: null, timeZone: null });
  });
  it("needs an address on every stop", () => {
    expect(stopsComplete(rows)).toBe(true);
    expect(stopsComplete([...rows, newStop(40, "pickup")])).toBe(false);
  });
});

describe("titles on a simple load", () => {
  it("says Pickup and Final delivery", () => {
    expect(firstPickupTitle([])).toBe("Pickup");
    expect(finalTitle([])).toBe("Final delivery");
  });
});

describe("reachedText", () => {
  const now = new Date("2026-12-10T20:00:00Z");
  const tz = "America/Toronto";
  it("says when a stop was done", () => {
    const events = [
      { type: "arrived_pickup", stopIndex: 0, at: "2026-12-10T14:20:00Z", actorName: null, latitude: null, longitude: null },
      { type: "departed_pickup", stopIndex: 0, at: "2026-12-10T14:42:00Z", actorName: null, latitude: null, longitude: null },
      { type: "arrived_delivery", stopIndex: 2, at: "2026-12-10T17:10:00Z", actorName: null, latitude: null, longitude: null }
    ];
    expect(reachedText("pickup", 0, events, tz, now)).toMatch(/^Picked up 9:42/);
    expect(reachedText("delivery", 2, events, tz, now)).toMatch(/^Arrived 12:10/);
    expect(reachedText("pickup", 1, events, tz, now)).toBe("Picked up");
    expect(reachedText("delivery", 3, [], tz)).toBe("Delivered");
  });
  it("reads older events without a stop index as the first pickup", () => {
    expect(reachedText("pickup", 0, [{ type: "departed_pickup", at: "2026-12-10T14:42:00Z", actorName: null, latitude: null, longitude: null }], tz, now)).toMatch(/^Picked up/);
  });
});

describe("mainStopPatch", () => {
  const orig = { latitude: 43.5, longitude: -80.2, address: "1 Main St, Guelph, ON", appointmentAt: "2026-12-11T14:00:00.000Z", radiusM: 1200 };
  const place = { name: null, address: orig.address, latitude: orig.latitude, longitude: orig.longitude, timeZone: null };
  it("sends nothing when the stop is unchanged", () => {
    expect(mainStopPatch({ place, at: new Date(orig.appointmentAt), number: "" }, orig)).toBeNull();
  });
  it("a new time keeps the stop's own radius", () => {
    expect(mainStopPatch({ place, at: new Date("2026-12-11T15:00:00Z"), number: "" }, orig)).toMatchObject({ appointmentAt: "2026-12-11T15:00:00.000Z", radiusM: 1200 });
  });
  it("a new place takes the default radius", () => {
    const p = mainStopPatch({ place: { ...place, address: "9 King St, Guelph, ON", latitude: 43.55 }, at: null, number: "" }, orig);
    expect(p).toMatchObject({ address: "9 King St, Guelph, ON", appointmentAt: null });
    expect(p && "radiusM" in p).toBe(false);
  });
});

describe("no appointment (FCFS) and team driver", () => {
  const place = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, timeZone: null };
  const orig = { latitude: 43.6453, longitude: -79.3806, address: "100 Front St W, Toronto, ON", appointmentAt: "2026-12-11T12:00:00.000Z", radiusM: 800 };
  const at = new Date("2026-12-11T12:00:00Z");
  it("an appointment clears any window; FCFS sends its closing time", () => {
    expect(fcfsFields({ fcfs: false, until: new Date("2026-12-11T20:00:00Z") })).toEqual({ fcfs: false, windowEndAt: null });
    expect(fcfsFields({ fcfs: true, until: new Date("2026-12-11T20:00:00Z") })).toEqual({ fcfs: true, windowEndAt: "2026-12-11T20:00:00.000Z" });
    expect(fcfsFields({})).toEqual({ fcfs: false, windowEndAt: null });
  });
  it("nothing changed sends nothing; switching to FCFS sends the stop and keeps its radius", () => {
    expect(mainStopPatch({ place, at, number: "" }, orig)).toBeNull();
    expect(mainStopPatch({ place, at, number: "", fcfs: true, until: new Date("2026-12-11T20:00:00Z") }, orig)).toMatchObject({ fcfs: true, windowEndAt: "2026-12-11T20:00:00.000Z", radiusM: 800, appointmentAt: "2026-12-11T12:00:00.000Z" });
    expect(mainStopPatch({ place, at, number: "", fcfs: true, until: null }, { ...orig, fcfs: true, windowEndAt: null })).toBeNull();
  });
  it("a chosen time zone alone is a change", () => {
    expect(mainStopPatch({ place: { ...place, timeZone: "America/Chicago" }, at, number: "" }, orig)).toMatchObject({ timeZone: "America/Chicago" });
  });
  it("says in plain words when the open hours are wrong", () => {
    expect(fcfsProblem({ fcfs: true, at, until: new Date("2026-12-11T20:00:00Z") })).toBeNull();
    expect(fcfsProblem({ fcfs: true, at, until: new Date("2026-12-11T11:00:00Z") })).toMatch(/after/);
    expect(fcfsProblem({ fcfs: true, at: null, until: new Date("2026-12-11T11:00:00Z") })).toMatch(/opens/);
    expect(fcfsProblem({ fcfs: false, at, until: new Date("2026-12-11T11:00:00Z") })).toBeNull();
  });
  it("extra stops carry the switch to the server", () => {
    const rows = [{ ...newStop(1, "delivery", { place, at, number: "", fcfs: true, until: new Date("2026-12-11T20:00:00Z") }) }];
    expect(stopsPayload(rows)[0]).toMatchObject({ fcfs: true, windowEndAt: "2026-12-11T20:00:00.000Z" });
  });
  it("the second driver: none, a real number, or a wrong one", () => {
    expect(teamPayload(NO_TEAM)).toEqual({ coDriverName: null, coDriverPhone: null });
    expect(teamPayload({ name: " Manpreet ", phone: "(416) 555-0177" })).toEqual({ coDriverName: "Manpreet", coDriverPhone: "+14165550177" });
    expect(teamPayload({ name: null, phone: "12" })).toBe("bad");
  });
});
