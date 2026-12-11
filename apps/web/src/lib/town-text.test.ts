import { describe, expect, it } from "vitest";
import { townText } from "./town-text";

const t = { name: "Woodstock", region: "ON", country: "CA" as const, km: 8.4, dir: "W", inside: false };
describe("townText", () => {
  it("names the town when inside it", () => expect(townText({ ...t, inside: true }, "km")).toBe("Woodstock, ON"));
  it("says near when very close", () => expect(townText({ ...t, km: 1.2 }, "km")).toBe("Near Woodstock, ON"));
  it("gives distance and direction in km for a metric company", () => expect(townText(t, "km")).toBe("8 km W of Woodstock, ON"));
  it("uses the company's unit in the US too (never mixed by country)", () => expect(townText({ ...t, region: "NY", country: "US", km: 16.1 }, "km")).toBe("16 km W of Woodstock, NY"));
  it("uses miles for an imperial company in Canada", () => expect(townText(t, "mi")).toBe("5 mi W of Woodstock, ON"));
});
