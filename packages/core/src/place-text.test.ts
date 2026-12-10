import { describe, expect, it } from "vitest";
import { distanceUnit, NO_PLACE_TEXT, placeText, townText } from "./place-text";

const t = { name: "Woodstock", region: "ON", country: "CA", km: 8.2, dir: "W", inside: false };
const us = { name: "Berrien Springs", region: "MI", country: "US", km: 3.4, dir: "E", inside: false };

describe("townText", () => {
  it("names the town when inside it and says Near when close", () => {
    expect(townText({ ...t, inside: true }, "km")).toBe("Woodstock, ON");
    expect(townText({ ...t, km: 1.2 }, "km")).toBe("Near Woodstock, ON");
  });
  it("uses the company's unit whatever country the town is in", () => {
    expect(townText(t, "km")).toBe("8 km W of Woodstock, ON");
    expect(townText(t, "mi")).toBe("5 mi W of Woodstock, ON");
    expect(townText(us, "km")).toBe("3 km E of Berrien Springs, MI");
    expect(townText({ ...us, km: 9.7 }, "mi")).toBe("6 mi E of Berrien Springs, MI");
  });
  it("one list never mixes units", () => {
    const lines = [t, us, { ...t, name: "St. Catharines", km: 11, dir: "N" }].map((x) => townText(x, distanceUnit("imperial")));
    expect(lines.every((l) => / mi |^Near /.test(l))).toBe(true);
  });
});

describe("placeText", () => {
  it("prefers the street, then the town, never coordinates", () => {
    expect(placeText({ address: { label: "1 Main St, Guelph, ON" }, town: t, unit: "km" })).toBe("1 Main St, Guelph, ON");
    expect(placeText({ address: null, town: t, unit: "mi" })).toBe("5 mi W of Woodstock, ON");
    expect(placeText({ address: null, town: null, unit: "mi" })).toBe(NO_PLACE_TEXT);
    expect(placeText({ unit: "km" })).not.toMatch(/\d+\.\d+/);
  });
  it("maps unit systems", () => {
    expect(distanceUnit("metric")).toBe("km");
    expect(distanceUnit("imperial")).toBe("mi");
  });
});
