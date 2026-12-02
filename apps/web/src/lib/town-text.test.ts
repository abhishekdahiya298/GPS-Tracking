import { describe, expect, it } from "vitest";
import { townText } from "./town-text";

const t = { name: "Woodstock", region: "ON", country: "CA" as const, km: 8.4, dir: "W", inside: false };
describe("townText", () => {
  it("names the town when inside it", () => expect(townText({ ...t, inside: true })).toBe("Woodstock, ON"));
  it("says near when very close", () => expect(townText({ ...t, km: 1.2 })).toBe("Near Woodstock, ON"));
  it("gives distance and direction in km in Canada", () => expect(townText(t)).toBe("8 km W of Woodstock, ON"));
  it("uses miles in the US", () => expect(townText({ ...t, region: "NY", country: "US", km: 16.1 })).toBe("10 mi W of Woodstock, NY"));
  it("follows an asked unit", () => expect(townText(t, "mi")).toBe("5 mi W of Woodstock, ON"));
});
