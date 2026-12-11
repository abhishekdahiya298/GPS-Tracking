import { describe, expect, it } from "vitest";
import type { VehicleRow } from "./fleet-list";
import { loadsCsv } from "./load-csv";
import type { LoadSummaryDto } from "./loads";
import { vehiclesCsv } from "./vehicle-csv";

const vehicle = (over: Partial<VehicleRow>): VehicleRow =>
  ({ id: "v1", name: "Truck 104", licensePlate: "AB 123", type: "truck", vehicleStatus: "active", state: "offline", phoneState: null, device: { id: "d1", name: "Truck 104", model: "FTM880", imei: "868038076566455" }, lastSeenAt: "2026-12-10T10:52:33.815Z", location: null, groups: [], driver: null, vin: null, modelYear: 2022, make: "Volvo", model: "VNL", unitNumber: null, sortOrder: null, ...over }) as VehicleRow;

describe("Vehicles CSV", () => {
  it("writes the status word and last seen in the company's zone, not UTC ISO or a code", () => {
    const lines = vehiclesCsv([vehicle({}), vehicle({ name: "Truck 105", state: "phone", phoneState: "moving", device: null, lastSeenAt: null })], "America/Toronto").trim().split("\r\n");
    expect(lines[0]).toBe("Vehicle,Plate,VIN,Model,Status,Driver,Tracker,IMEI,Last seen,Time zone");
    expect(lines[1]).toBe("Truck 104,AB 123,,2022 Volvo VNL,No signal,,Truck 104,868038076566455,2026-12-10 05:52,EST");
    expect(lines[2]).toContain("Driver's phone · Moving");
    expect(lines.join("\n")).not.toMatch(/\d{4}-\d\d-\d\dT|offline|,phone,/);
  });
});

describe("Loads CSV", () => {
  it("writes appointment and ETA times in the company's zone with a Time zone column", () => {
    const load = {
      reference: "PO-4461",
      customerName: "Acme",
      status: "in_transit",
      driverName: "Sam",
      trackingMode: "phone",
      vehicle: null,
      pickup: { address: "Toronto, ON", appointmentAt: "2026-12-10T15:00:00.000Z" },
      delivery: { address: "Montreal, QC", appointmentAt: null },
      eta: { at: "2026-12-11T01:30:00.000Z" },
      paperwork: { requiredDone: 1, requiredCount: 3 }
    } as unknown as LoadSummaryDto;
    const [head, row] = loadsCsv([load], "America/Toronto").trim().split("\r\n");
    expect(head).toBe("Load,Customer,Status,Driver,Follows,Pickup,Pickup time,Pickup zone,Delivery,Delivery time,Delivery zone,ETA,ETA zone,Paperwork");
    expect(row).toContain("2026-12-10 10:00,EST,");
    expect(row).toContain("2026-12-10 20:30,EST,");
    // No delivery appointment: its time and zone are empty.
    expect(row).toContain('"Montreal, QC",,,');
    expect(row).toContain("Driver's phone");
    expect(row).toContain("1 of 3");
    expect(row).not.toMatch(/T\d\d:\d\d|in_transit/);
  });
});
