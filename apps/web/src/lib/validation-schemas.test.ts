import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { AlertRuleInputSchema, GeofenceInputSchema } from "./alerts";
import { ItemInputSchema } from "./maintenance";
import { VehicleInputSchema } from "./schemas/vehicle";
import { friendlyZodMessage } from "./validation-message";

/** The message a person sees for a bad request body (what parseOrThrow sends back). */
const msg = (schema: z.ZodTypeAny, v: unknown) => {
  const r = schema.safeParse(v);
  return r.success ? null : friendlyZodMessage(r.error);
};
const VEHICLE = "00000000-0000-4000-8000-000000000001";

describe("plain validation messages (bug hunt 2026-12-10 #26)", () => {
  it("odometer: negative, too big and not a number each say what is wrong", () => {
    expect(msg(VehicleInputSchema, { name: "Truck", odometerKm: -5 })).toBe("The odometer can't be negative.");
    expect(msg(VehicleInputSchema, { name: "Truck", odometerKm: "-5" })).toBe("The odometer can't be negative.");
    expect(msg(VehicleInputSchema, { name: "Truck", odometerKm: "abc" })).toBe("Enter the odometer as a number.");
    expect(msg(VehicleInputSchema, { name: "Truck", odometerKm: 20_000_000 })).toBe("Enter an odometer under 10,000,000.");
    expect(msg(VehicleInputSchema, { name: "Truck", odometerKm: "120,500" })).toBeNull();
  });

  it("alert rules name the missing field", () => {
    expect(msg(AlertRuleInputSchema, { name: "Fast", type: "speeding" })).toBe("Enter a speed limit for a speeding alert.");
    expect(msg(AlertRuleInputSchema, { name: "Yard", type: "geofence_enter" })).toBe("Choose a zone for a zone alert.");
    expect(msg(AlertRuleInputSchema, { name: "Quiet", type: "device_offline" })).toBe("Enter how many minutes without signal before the alert.");
  });

  it("zones: no raw zod discriminator text", () => {
    const m = msg(GeofenceInputSchema, {});
    expect(m).toBe("Choose a zone shape: circle or polygon.");
    expect(m).not.toMatch(/discriminator/i);
    expect(msg(GeofenceInputSchema, { kind: "circle", name: "Yard", center: [-79.4, 43.6] })).toBe("Radius is required.");
  });

  it("maintenance: a missing last service date is 'pick', an unreadable one is 'not a real date'", () => {
    const base = { vehicleId: VEHICLE, name: "Oil change", intervalDays: 90 };
    expect(msg(ItemInputSchema, base)).toBe("Pick the last service date.");
    expect(msg(ItemInputSchema, { ...base, lastServiceAt: "" })).toBe("Pick the last service date.");
    expect(msg(ItemInputSchema, { ...base, lastServiceAt: "not a date" })).toBe("Last service date is not a real date.");
    expect(msg(ItemInputSchema, { ...base, lastServiceAt: "2099-01-01" })).toBe("Last service can't be in the future");
    expect(msg(ItemInputSchema, { ...base, lastServiceAt: "2026-01-01" })).toBeNull();
  });
});
