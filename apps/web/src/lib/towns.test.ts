import { describe, expect, it } from "vitest";
import { fold, nearestTown, searchTowns, townLabel } from "./towns";

describe("towns", () => {
  it("names the town a position is in", () => {
    const t = nearestTown(42.97, -81.19)!;
    expect(t.name).toBe("London");
    expect(t.region).toBe("ON");
    expect(t.inside).toBe(true);
  });
  it("prefers the big city over a suburb near its centre", () => {
    expect(nearestTown(43.6532, -79.3832)!.name).toBe("Toronto");
  });
  it("gives distance and direction when outside any town", () => {
    const t = nearestTown(42.4, -83.6)!; // open country west of Detroit
    expect(t).not.toBeNull();
    expect(t.km).toBeGreaterThan(0);
    expect(["N", "NE", "E", "SE", "S", "SW", "W", "NW"]).toContain(t.dir);
  });
  it("is null far from any town (ocean)", () => {
    expect(nearestTown(30, -40)).toBeNull();
    expect(nearestTown(Number.NaN, 1)).toBeNull();
  });
  it("finds towns by the first letters, biggest first, accents ignored", () => {
    expect(searchTowns("mississ")[0]!.name).toBe("Mississauga");
    expect(searchTowns("montre")[0]!.name).toBe("Montréal");
    expect(searchTowns("x")).toEqual([]);
  });
  it("narrows by a state or province code", () => {
    const r = searchTowns("london ky");
    expect(r[0]!.region).toBe("KY");
    expect(searchTowns("springfield il")[0]!.region).toBe("IL");
  });
  it("labels and folds", () => {
    expect(townLabel({ name: "London", region: "ON", country: "CA" })).toBe("London, ON, Canada");
    expect(fold("Montréal-Nord")).toBe("montreal nord");
  });
});
