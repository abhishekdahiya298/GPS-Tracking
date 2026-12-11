import { describe, expect, it } from "vitest";
import { newLoadMissing } from "./form-errors";

describe("new load: the missing-field message follows the fields", () => {
  const base = { broker: false, editing: false, brokerPhone: "", reference: "", pickup: null, delivery: null, noPhone: false, driverFirstName: "Sam" };
  it("asks for the load number first, then the stops, then the phone; nothing once filled", () => {
    expect(newLoadMissing(base)).toBe("Enter the load number.");
    // Typing the number replaces the message straight away (it used to stay).
    expect(newLoadMissing({ ...base, reference: "PO-1" })).toBe("Find the pickup and the delivery.");
    expect(newLoadMissing({ ...base, reference: "PO-1", pickup: {}, delivery: {}, noPhone: true })).toBe("Add Sam's mobile number first, or follow the truck's tracker.");
    expect(newLoadMissing({ ...base, reference: "PO-1", pickup: {}, delivery: {} })).toBeNull();
    expect(newLoadMissing({ ...base, reference: "   " })).toBe("Enter the load number.");
  });
  it("with added stops, an empty stop asks for every stop's address (Add delivery leaves the final one empty)", () => {
    expect(newLoadMissing({ ...base, reference: "PO-1", pickup: {}, delivery: null, extraStops: 1 })).toBe("Choose an address for every stop.");
    expect(newLoadMissing({ ...base, reference: "PO-1", pickup: {}, delivery: null, extraStops: 0 })).toBe("Find the pickup and the delivery.");
  });
  it("brokers: the driver's mobile number comes first", () => {
    expect(newLoadMissing({ ...base, broker: true })).toMatch(/driver's mobile number/);
    expect(newLoadMissing({ ...base, broker: true, editing: true })).toBe("Enter the load number.");
  });
});
