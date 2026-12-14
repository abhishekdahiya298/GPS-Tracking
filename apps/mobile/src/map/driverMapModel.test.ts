import { describe, expect, it } from "vitest";
import type { DriverItem } from "../loads/model";
import { clusterPins, driverOfDevice, driverPins, driversTitle, firstName, loadRowText, pinBounds, railDrivers } from "./driverMapModel";

const NOW = Date.parse("2026-12-12T15:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

function driver(over: Partial<DriverItem> & { id: string; name: string }): DriverItem {
  return {
    phone: "+14165550142",
    licenseNumber: null,
    licenseExpiresOn: null,
    status: "active",
    vehicle: null,
    link: { state: "active", at: null },
    load: null,
    where: null,
    app: { state: "sharing", speedKph: 0, batteryPct: 80, charging: false, lastReportAt: ago(1), locationAskedAt: null, canNotify: true },
    ...over
  };
}

describe("driver pins", () => {
  const moving = driver({
    id: "a",
    name: "Harjit Singh",
    photoVersion: 3,
    vehicle: { id: "v1", name: "Truck 101", type: "truck", licensePlate: null, deviceId: "dev1", moving: true, speedKph: 74, lastSeenAt: ago(1), live: { moving: true, at: ago(1) } },
    where: { latitude: 43.13, longitude: -80.75, at: ago(1), source: "tracker", phoneOff: false }
  });
  const parkedPhone = driver({ id: "b", name: "Priya", where: { latitude: 43.7, longitude: -79.4, at: ago(2), source: "phone", phoneOff: false } });
  const never = driver({ id: "c", name: "Karan Brar" });
  const nowhere = driver({ id: "d", name: "Zero Zero", where: { latitude: 0, longitude: 0, at: ago(1), source: "phone", phoneOff: false } });

  it("makes one pin per driver with a real position", () => {
    const pins = driverPins([moving, parkedPhone, never, nowhere], NOW, (k) => `${Math.round(k)} km/h`);
    expect(pins.map((p) => p.id)).toEqual(["a", "b"]);
    expect(pins[0]).toMatchObject({ first: "Harjit", truck: "Truck 101", key: "driving", tone: "good", label: "Driving · 74 km/h", photoVersion: 3, lat: 43.13, lng: -80.75 });
    expect(pins[1]).toMatchObject({ first: "Priya", key: "stopped", photoVersion: null });
  });

  it("finds the driver of a vehicle by its tracker", () => {
    expect(driverOfDevice([moving, parkedPhone], "dev1")?.name).toBe("Harjit Singh");
    expect(driverOfDevice([moving, parkedPhone], "other")).toBeNull();
    expect(driverOfDevice(null, "dev1")).toBeNull();
    expect(driverOfDevice([moving], null)).toBeNull();
  });
});

describe("names and titles", () => {
  it("uses the first name under a pin", () => {
    expect(firstName("Harjit Singh")).toBe("Harjit");
    expect(firstName("  Priya ")).toBe("Priya");
    expect(firstName("Jean-Luc De La Cruz")).toBe("Jean-Luc");
  });
  it("counts drivers in words", () => {
    expect(driversTitle(1)).toBe("1 driver");
    expect(driversTitle(32)).toBe("32 drivers");
    expect(driversTitle(0)).toBe("0 drivers");
  });
  it("writes the load row", () => {
    expect(loadRowText("PO-4460", "Brampton → Buffalo")).toBe("PO-4460 · Brampton → Buffalo");
    expect(loadRowText("PO-4460", null)).toBe("PO-4460");
  });
});

describe("rail order", () => {
  it("puts driving first, then stopped, then drivers the company cannot see, A–Z inside each", () => {
    const list = [
      { name: "Zed", key: "driving" },
      { name: "Amy", key: "no_signal" },
      { name: "Bob", key: "stopped" },
      { name: "Al", key: "driving" },
      { name: "New", key: "pending" }
    ];
    expect(railDrivers(list, (d) => d.key).map((d) => d.name)).toEqual(["Al", "Zed", "Bob", "Amy", "New"]);
  });
});

describe("bounds", () => {
  it("is null with no pins and never zero-size for one", () => {
    expect(pinBounds([])).toBeNull();
    const [w, s, e, n] = pinBounds([{ lat: 43.7, lng: -79.4 }])!;
    expect(e - w).toBeCloseTo(0.02);
    expect(n - s).toBeCloseTo(0.02);
  });
  it("wraps every pin", () => {
    expect(pinBounds([{ lat: 43, lng: -80 }, { lat: 45.5, lng: -73.5 }])).toEqual([-80, 43, -73.5, 45.5]);
  });
});

describe("grouping pins that overlap", () => {
  const toronto = { id: "t", lat: 43.65, lng: -79.38 };
  const nextDoor = { id: "n", lat: 43.651, lng: -79.381 };
  const montreal = { id: "m", lat: 45.5, lng: -73.57 };

  it("groups neighbours when zoomed out and separates them when zoomed in", () => {
    const far = clusterPins([toronto, nextDoor, montreal], 6, null);
    expect(far.groups).toHaveLength(1);
    expect(far.groups[0]!.count).toBe(2);
    // Tapping the circle shows just its two drivers.
    const [w, so, e, n] = far.groups[0]!.bounds;
    expect(w).toBeLessThanOrEqual(-79.381);
    expect(e).toBeGreaterThanOrEqual(-79.38);
    expect(so).toBeLessThanOrEqual(43.65);
    expect(n).toBeGreaterThanOrEqual(43.651);
    expect(far.singles.map((p) => p.id)).toEqual(["m"]);
    const near = clusterPins([toronto, nextDoor, montreal], 17, null);
    expect(near.groups).toHaveLength(0);
    expect(near.singles).toHaveLength(3);
  });

  it("keeps the chosen driver on their own pin", () => {
    const r = clusterPins([toronto, nextDoor, montreal], 6, "n");
    expect(r.groups).toHaveLength(0);
    expect(r.singles.map((p) => p.id).sort()).toEqual(["m", "n", "t"]);
  });

  it("groups pins that overlap even across a grid line", () => {
    // Two pins 20 points apart at zoom 10, whatever grid they would fall in.
    const a = { id: "a", lat: 43.65, lng: -79.4 };
    const b = { id: "b", lat: 43.65, lng: -79.4 + (20 / (256 * 2 ** 10)) * 360 };
    expect(clusterPins([a, b], 10, null).groups).toHaveLength(1);
    // 80 points apart: two pins.
    const c = { id: "c", lat: 43.65, lng: -79.4 + (80 / (256 * 2 ** 10)) * 360 };
    expect(clusterPins([a, c], 10, null).groups).toHaveLength(0);
  });

  it("does not group before the zoom is known", () => {
    expect(clusterPins([toronto, nextDoor], null, null).singles).toHaveLength(2);
  });
});
