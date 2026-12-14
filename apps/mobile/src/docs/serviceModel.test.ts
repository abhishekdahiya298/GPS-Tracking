import { describe, expect, it } from "vitest";
import { checkServiceForm, costLabel, dayLabel, serviceFields, serviceSub, totalsLabel, type ServiceForm } from "./serviceModel";

const form = (o: Partial<ServiceForm> = {}): ServiceForm => ({ kind: "repair", title: "Brake chamber replaced", servicedOn: "2026-12-10", cost: "1,240.50", currency: "CAD", vendor: "401 Truck Repair", odometer: "412300", note: "", ...o });

describe("service record rows", () => {
  it("reads as one line with who added it", () => {
    expect(serviceSub({ kind: "repair", servicedOn: "2026-12-10", vendor: "401 Truck Repair", addedBy: { kind: "driver", name: "Priya" } })).toBe("Repair · Thu, Dec 10, 2026 · 401 Truck Repair · added by Priya (driver)");
    expect(serviceSub({ kind: "tires", servicedOn: "2026-12-01", vendor: null, addedBy: { kind: "team", name: null } })).toBe("Tires · Tue, Dec 1, 2026");
  });
  it("a calendar date never shifts with the phone's time zone", () => {
    expect(dayLabel("2026-01-01")).toBe("Thu, Jan 1, 2026");
  });
  it("cost and totals", () => {
    expect(costLabel({ costCents: 124050, currency: "CAD" })).toBe("$1,240.50");
    expect(costLabel({ costCents: null, currency: "CAD" })).toBe("No amount");
    expect(totalsLabel({ CAD: 162050 })).toBe("Total $1,620.50");
    expect(totalsLabel({ USD: 4000, CAD: 162050 })).toBe("Total $1,620.50 CAD · $40.00 USD");
    expect(totalsLabel({})).toBeNull();
  });
});

describe("add form", () => {
  it("is ready when filled", () => expect(checkServiceForm(form(), "2026-12-11")).toBeNull());
  it("says what is wrong in plain words", () => {
    expect(checkServiceForm(form({ title: " " }), "2026-12-11")).toMatch(/what it is for/);
    expect(checkServiceForm(form({ servicedOn: "2026-02-30" }), "2026-12-11")).toMatch(/date/);
    expect(checkServiceForm(form({ servicedOn: "2026-12-12" }), "2026-12-11")).toMatch(/future/);
    expect(checkServiceForm(form({ cost: "abc" }), "2026-12-11")).toMatch(/amount/);
    expect(checkServiceForm(form({ odometer: "12.5" }), "2026-12-11")).toMatch(/odometer/);
    expect(checkServiceForm(form({ cost: "", odometer: "" }), "2026-12-11")).toBeNull();
  });
  it("sends only what was filled", () => {
    expect(serviceFields(form({ cost: "", vendor: "", odometer: "", note: " " }))).toEqual({ kind: "repair", title: "Brake chamber replaced", servicedOn: "2026-12-10", currency: "CAD" });
    expect(serviceFields(form())).toMatchObject({ cost: "1,240.50", odometerKm: "412300", vendor: "401 Truck Repair" });
  });
});
