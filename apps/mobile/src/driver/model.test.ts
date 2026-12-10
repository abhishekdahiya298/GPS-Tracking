import { describe, expect, it } from "vitest";
import { canFinish, driverStop, ago, currentLoad, inviteToken, paceSettings, trackingPace, mergeQueue, permissionFrom, toPoints, failReason, refreshesToday, vehicleLine, type DriverLoad } from "./model";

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
