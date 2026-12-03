import { describe, expect, it } from "vitest";
import { townText } from "./town";

describe("townText", () => {
  const t = { name: "Woodstock", region: "ON", country: "CA", km: 8.2, dir: "W", inside: false };
  it("reads like the website", () => {
    expect(townText({ ...t, inside: true })).toBe("Woodstock, ON");
    expect(townText({ ...t, km: 1.2 })).toBe("Near Woodstock, ON");
    expect(townText(t)).toBe("8 km W of Woodstock, ON");
    expect(townText({ ...t, country: "US", region: "MI", km: 16.1 })).toBe("10 mi W of Woodstock, MI");
    expect(townText(t, "mi")).toBe("5 mi W of Woodstock, ON");
  });
});
