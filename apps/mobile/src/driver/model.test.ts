import { describe, expect, it } from "vitest";
import { canFinish, driverStop, ago, currentLoad, inviteToken, mergeQueue, permissionFrom, stillSharingDelaySeconds, toPoints, type DriverLoad } from "./model";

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
