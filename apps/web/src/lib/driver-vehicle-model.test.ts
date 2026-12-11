import { describe, expect, it } from "vitest";
import { chooseSessionRow, pickAssignedVehicle, sessionHomeRow, vehicleAssignedMessage, type DriverLinkRow, type SessionCandidate } from "./driver-vehicle-model";

const row = (id: string, appLink: string, vehicleId: string | null = null, at = 0, assigned = 0): DriverLinkRow => ({
  id,
  appLink,
  appLinkAt: at ? new Date(at) : null,
  vehicleId,
  assignedAt: assigned ? new Date(assigned) : null
});

const cand = (id: string, appLink: string, o: { at?: number; vehicleId?: string; assigned?: number; load?: number; created?: number } = {}): SessionCandidate => ({
  id,
  appLink,
  appLinkAt: o.at ? new Date(o.at) : null,
  vehicleId: o.vehicleId ?? null,
  assignedAt: o.assigned ? new Date(o.assigned) : null,
  openLoadAt: o.load ? new Date(o.load) : null,
  createdAt: new Date(o.created ?? 1)
});

describe("chooseSessionRow", () => {
  it("prefers the accepted company with the newest open load", () => {
    const rows = [cand("a", "active", { at: 100, vehicleId: "t1", assigned: 900 }), cand("b", "active", { at: 200, load: 500 }), cand("c", "active", { at: 300, load: 400 }), cand("self", "self")];
    expect(chooseSessionRow(rows)?.id).toBe("b");
  });
  it("then the accepted company that assigned a truck most recently", () => {
    const rows = [cand("a", "active", { at: 100, vehicleId: "t1", assigned: 100 }), cand("b", "active", { at: 200, vehicleId: "t2", assigned: 300 }), cand("self", "self")];
    expect(chooseSessionRow(rows)?.id).toBe("b");
  });
  it("then the only accepted company", () => {
    expect(chooseSessionRow([cand("self", "self"), cand("a", "active", { at: 100 }), cand("p", "pending", { at: 50 })])?.id).toBe("a");
  });
  it("then the driver's own account when several companies are accepted with no work", () => {
    expect(chooseSessionRow([cand("a", "active", { at: 100 }), cand("b", "active", { at: 200 }), cand("self", "self")])?.id).toBe("self");
  });
  it("then the company accepted first, then the oldest pending request", () => {
    expect(chooseSessionRow([cand("b", "active", { at: 200 }), cand("a", "active", { at: 100 })])?.id).toBe("a");
    expect(chooseSessionRow([cand("p2", "pending", { at: 200 }), cand("p1", "pending", { at: 100 }), cand("d", "declined"), cand("l", "left")])?.id).toBe("p1");
    expect(chooseSessionRow([cand("d", "declined"), cand("l", "left")])).toBeNull();
  });
  it("a pending company's truck or load never wins", () => {
    expect(chooseSessionRow([cand("p", "pending", { vehicleId: "t1", assigned: 999, load: 999 }), cand("self", "self")])?.id).toBe("self");
  });
  it("does not depend on row order (no 'last edited' effect)", () => {
    const rows = [cand("a", "active", { at: 100 }), cand("b", "active", { at: 100, created: 5 }), cand("c", "active", { at: 100, created: 5 })];
    expect(chooseSessionRow(rows)?.id).toBe("a");
    expect(chooseSessionRow([...rows].reverse())?.id).toBe("a");
  });
});

describe("sessionHomeRow", () => {
  it("moves a sign-in on the driver's own account to the company a fresh sign-in would pick", () => {
    expect(sessionHomeRow({ id: "self", appLink: "self" }, [cand("self", "self"), cand("a", "active", { at: 100 }), cand("c", "pending", { at: 300 })])?.id).toBe("a");
    expect(sessionHomeRow({ id: "self", appLink: "self" }, [cand("self", "self"), cand("a", "active", { at: 100 }), cand("b", "active", { at: 200, vehicleId: "t", assigned: 5 })])?.id).toBe("b");
  });
  it("stays when the own account is the pick, or the sign-in is already on a company", () => {
    expect(sessionHomeRow({ id: "self", appLink: "self" }, [cand("self", "self"), cand("c", "pending"), cand("d", "declined"), cand("e", "left")])).toBeNull();
    expect(sessionHomeRow({ id: "self", appLink: "self" }, [cand("self", "self"), cand("a", "active", { at: 1 }), cand("b", "active", { at: 2 })])).toBeNull();
    expect(sessionHomeRow({ id: "a", appLink: "active" }, [cand("a", "active"), cand("b", "active", { at: 999, vehicleId: "t", assigned: 9 })])).toBeNull();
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
