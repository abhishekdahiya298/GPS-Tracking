import { describe, expect, it } from "vitest";
import { isCoordinateText, metersBetween, placeForBook, placeSpot, placeTitle, stopSpot } from "./load-places-model";

const DC = { latitude: 43.7, longitude: -79.7, radiusM: 500 };
const east = (m: number) => ({ latitude: DC.latitude, longitude: DC.longitude + m / (111_320 * Math.cos((DC.latitude * Math.PI) / 180)) });

describe("stopSpot", () => {
  it("finds the dock from stopped positions and ignores driving ones", () => {
    const dock = east(300);
    const pts = [
      { ...east(-600), speedKph: 40 },
      { ...east(-200), speedKph: 12 },
      { ...dock, speedKph: 0 },
      { ...east(305), speedKph: 1 },
      { ...east(295), speedKph: null },
      { ...east(310), speedKph: 2 },
      { ...east(700), speedKph: 30 }
    ];
    const s = stopSpot(pts, DC)!;
    expect(s.points).toBe(4);
    expect(metersBetween(s, dock)).toBeLessThan(15);
  });
  it("needs a few stopped positions", () => {
    expect(stopSpot([{ ...east(100), speedKph: 0 }, { ...east(110), speedKph: 0 }], DC)).toBeNull();
  });
  it("ignores stops outside the area (another place)", () => {
    const far = east(5_000);
    expect(stopSpot([0, 1, 2, 3].map(() => ({ ...far, speedKph: 0 })), DC)).toBeNull();
  });
});

describe("placeSpot", () => {
  it("is the median of the visits, so one odd visit doesn't move it", () => {
    const p = placeSpot([east(100), east(110), east(105), east(900)])!;
    expect(metersBetween(p, east(107))).toBeLessThan(10);
    expect(placeSpot([])).toBeNull();
  });
});

describe("stops typed as coordinates (address book)", () => {
  const spot = { latitude: 42.9849, longitude: -81.2453 };
  it("recognises coordinate text only", () => {
    expect(isCoordinateText("42.9849, -81.2453")).toBe(true);
    expect(isCoordinateText("42.98490 -81.24530")).toBe(true);
    expect(isCoordinateText("100 Front St W, Toronto")).toBe(false);
    expect(isCoordinateText("95, 401")).toBe(false);
  });

  it("never saves a numeric name: the found address, else a Pin at label", () => {
    expect(placeForBook({ name: "42.9849, -81.2453", address: "42.98490, -81.24530", ...spot }, null)).toEqual({ name: null, address: "Pin at 42.98490, -81.24530" });
    expect(placeForBook({ name: "42.98490", address: "42.98490, -81.24530", ...spot }, "1 Dundas St, London, ON")).toEqual({ name: null, address: "1 Dundas St, London, ON" });
    expect(placeForBook({ name: "Acme DC", address: "42.98490, -81.24530", ...spot }, null)).toEqual({ name: "Acme DC", address: "Pin at 42.98490, -81.24530" });
    expect(placeForBook({ name: "", address: "100 Front St W, Toronto, ON", ...spot }, null)).toEqual({ name: null, address: "100 Front St W, Toronto, ON" });
  });

  it("titles a pin with its whole label, never '42.98490'", () => {
    expect(placeTitle({ name: null, address: "42.98490, -81.24530" })).toBe("Pin at 42.98490, -81.24530");
    expect(placeTitle({ name: null, address: "Pin at 42.98490, -81.24530" })).toBe("Pin at 42.98490, -81.24530");
    expect(placeTitle({ name: null, address: "100 Front St W, Toronto, ON" })).toBe("100 Front St W");
    expect(placeTitle({ name: "Acme DC", address: "x" })).toBe("Acme DC");
  });
});
