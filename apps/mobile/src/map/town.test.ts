import { describe, expect, it } from "vitest";
import { NO_PLACE_TEXT, placeText, townText } from "./town";

describe("townText", () => {
  const t = { name: "Woodstock", region: "ON", country: "CA", km: 8.2, dir: "W", inside: false };
  it("reads like the website, in the company's unit", () => {
    expect(townText({ ...t, inside: true }, "km")).toBe("Woodstock, ON");
    expect(townText({ ...t, km: 1.2 }, "km")).toBe("Near Woodstock, ON");
    expect(townText(t, "km")).toBe("8 km W of Woodstock, ON");
    expect(townText({ ...t, country: "US", region: "MI", km: 16.1 }, "km")).toBe("16 km W of Woodstock, MI");
    expect(townText(t, "mi")).toBe("5 mi W of Woodstock, ON");
  });
  it("never falls back to coordinates", () => {
    expect(placeText({ address: null, town: null, unit: "mi" })).toBe(NO_PLACE_TEXT);
  });
});
