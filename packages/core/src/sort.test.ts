import { describe, expect, it } from "vitest";
import { naturalCompare, sortNatural } from "./sort.js";

describe("natural sort", () => {
  it("orders numbers inside names by value", () => {
    const names = ["Truck 104", "Truck 105", "Trailer 502", "Truck 103", "Truck 2", "truck 101"];
    expect([...names].sort(naturalCompare)).toEqual(["Trailer 502", "Truck 2", "truck 101", "Truck 103", "Truck 104", "Truck 105"]);
  });

  it("sorts objects by a key without changing the input", () => {
    const rows = [{ n: "B 10" }, { n: "B 9" }];
    expect(sortNatural(rows, (r) => r.n).map((r) => r.n)).toEqual(["B 9", "B 10"]);
    expect(rows[0]!.n).toBe("B 10");
  });
});
