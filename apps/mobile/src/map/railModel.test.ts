import { describe, expect, it } from "vitest";
import { railLabel, railName, railOrder } from "./railModel";

describe("vehicle rail", () => {
  it("shows the unit number when the name ends with one", () => {
    expect(railLabel("Truck 202")).toBe("202");
    expect(railLabel("Unit 1001 ")).toBe("1001");
    expect(railLabel("Reefer")).toBe("Reefer");
    expect(railLabel("Volvo blue tractor")).toBe("Volvo …");
  });
  it("names without the number already shown", () => {
    expect(railName("Box Truck 106")).toBe("Box Truck");
    expect(railName("Truck #12")).toBe("Truck");
    expect(railName("Priya Nair's phone")).toBe("Priya Nair's phone");
    expect(railName("202")).toBe("");
  });
  it("sorts unit numbers as numbers", () => {
    expect(railOrder(["Truck 1001", "Truck 202", "Ace"], (s) => s)).toEqual(["Truck 202", "Truck 1001", "Ace"]);
    expect(railOrder(["Box Truck 106", "Priya Nair's phone", "Trailer 501", "Truck 101"], (s) => s)).toEqual(["Truck 101", "Box Truck 106", "Trailer 501", "Priya Nair's phone"]);
  });
});
