import { describe, expect, it } from "vitest";
import { reportDeviceLabel, reportDeviceOptions } from "./report-devices";

describe("report device labels and order", () => {
  it("never repeats the vehicle name", () => {
    expect(reportDeviceLabel({ id: "1", name: "Truck 104", model: "FTM880", vehicle: { name: "Truck 104" } })).toBe("Truck 104");
    expect(reportDeviceLabel({ id: "1", name: "FTM880 (868038076566455)", model: "FTM880", vehicle: { name: "Truck 104" } })).toBe("Truck 104 (RIO GPS 880)");
    expect(reportDeviceLabel({ id: "1", name: null, model: "FTM880", status: "inactive" }, { markInactive: true })).toBe("RIO GPS 880 — inactive");
  });

  it("sorts naturally", () => {
    const names = ["Truck 104", "Truck 105", "Truck 103", "Truck 102", "Trailer 502", "Truck 101", "Truck 9"];
    const opts = reportDeviceOptions(names.map((n, i) => ({ id: String(i), name: n, model: "FTM880", vehicle: { name: n } })));
    expect(opts.map((o) => o.label)).toEqual(["Trailer 502", "Truck 9", "Truck 101", "Truck 102", "Truck 103", "Truck 104", "Truck 105"]);
  });
});
