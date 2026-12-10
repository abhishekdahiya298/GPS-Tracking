import { describe, expect, it } from "vitest";
import { pickAssignedVehicle, sessionHomeRow, vehicleAssignedMessage, type DriverLinkRow } from "./driver-vehicle-model";

const row = (id: string, appLink: string, vehicleId: string | null = null, at = 0, assigned = 0): DriverLinkRow => ({
  id,
  appLink,
  appLinkAt: at ? new Date(at) : null,
  vehicleId,
  assignedAt: assigned ? new Date(assigned) : null
});

describe("sessionHomeRow", () => {
  it("moves a sign-in on the driver's own account to the company accepted most recently", () => {
    const rows = [row("self", "self"), row("a", "active", null, 100), row("b", "active", null, 200), row("c", "pending", null, 300)];
    expect(sessionHomeRow({ id: "self", appLink: "self" }, rows)?.id).toBe("b");
  });
  it("stays when there is no accepted company, or the sign-in is already on a company", () => {
    expect(sessionHomeRow({ id: "self", appLink: "self" }, [row("self", "self"), row("c", "pending"), row("d", "declined"), row("e", "left")])).toBeNull();
    expect(sessionHomeRow({ id: "a", appLink: "active" }, [row("a", "active"), row("b", "active", null, 999)])).toBeNull();
  });
});

describe("pickAssignedVehicle", () => {
  it("the sign-in's company's truck comes first", () => {
    const rows = [row("a", "active", "t1", 0, 100), row("b", "active", "t2", 0, 900)];
    expect(pickAssignedVehicle("a", rows)?.vehicleId).toBe("t1");
  });
  it("otherwise the truck another accepted company gave most recently", () => {
    const rows = [row("a", "active"), row("b", "active", "t2", 0, 100), row("c", "active", "t3", 0, 500)];
    expect(pickAssignedVehicle("a", rows)?.vehicleId).toBe("t3");
  });
  it("a company the driver hasn't accepted never shows its truck", () => {
    const rows = [row("self", "self"), row("p", "pending", "t1", 0, 100), row("d", "declined", "t2"), row("l", "left", "t3")];
    expect(pickAssignedVehicle("self", rows)).toBeNull();
  });
  it("no truck anywhere: none", () => {
    expect(pickAssignedVehicle("a", [row("a", "active")])).toBeNull();
    expect(pickAssignedVehicle("a", [])).toBeNull();
  });
});

describe("vehicleAssignedMessage", () => {
  it("says who assigned which truck", () => {
    expect(vehicleAssignedMessage("Dhillon Transport", "Truck 101")).toEqual({ title: "New vehicle", body: "Dhillon Transport assigned you Truck 101" });
  });
});
