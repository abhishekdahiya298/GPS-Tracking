import { describe, expect, it } from "vitest";
import { driverPickerLabel } from "./trips-model";

describe("driverPickerLabel", () => {
  it("names the truck now, nothing without one, and marks archived drivers", () => {
    expect(driverPickerLabel({ name: "Ann", vehicle: "TRUCK-05", status: "active" })).toBe("Ann · TRUCK-05 now");
    expect(driverPickerLabel({ name: "Ann", vehicle: null, status: "active" })).toBe("Ann");
    expect(driverPickerLabel({ name: "Bo", vehicle: "TRUCK-05", status: "inactive" })).toBe("Bo · archived");
  });
});
