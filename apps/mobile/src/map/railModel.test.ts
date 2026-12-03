import { describe, expect, it } from "vitest";
import { railLabel, railOrder } from "./railModel";

describe("vehicle rail", () => {
  it("shows the unit number when the name ends with one", () => {
    expect(railLabel("Truck 202")).toBe("202");
    expect(railLabel("Unit 1001 ")).toBe("1001");
    expect(railLabel("Reefer")).toBe("Reefer");
    expect(railLabel("Volvo blue tractor")).toBe("Volvo …");
  });
  it("sorts unit numbers as numbers", () => {
    expect(railOrder(["Truck 1001", "Truck 202", "Ace"], (s) => s)).toEqual(["Ace", "Truck 202", "Truck 1001"]);
  });
});
