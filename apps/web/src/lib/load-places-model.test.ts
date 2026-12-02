import { describe, expect, it } from "vitest";
import { metersBetween, placeSpot, stopSpot } from "./load-places-model";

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
