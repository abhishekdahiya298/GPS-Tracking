import { describe, expect, it } from "vitest";
import { defaultNewCustomerPlan, newCustomerNextStep, type NewCustomerPlan } from "./new-customer-model";

const plan = (name: string, menu: NewCustomerPlan["menu"], monthlyFeeCents: number, lockedFeatures: NewCustomerPlan["lockedFeatures"] = []): NewCustomerPlan => ({ id: name, name, menu, monthlyFeeCents, lockedFeatures });

describe("New customer wizard", () => {
  const catalog = [
    plan("RIO Broker Free", "broker", 0, ["shipper_links", "alerts"]),
    plan("RIO Broker", "broker", 10_000),
    plan("RIO Fleet Free", "carrier", 0, ["gps_trackers", "alerts"]),
    plan("RIO Fleet", "carrier", 5_000, ["cameras"]),
    plan("RIO Complete", "full", 15_000)
  ];

  it("starts on a paid plan with GPS trackers, not on whichever plan is first", () => {
    expect(defaultNewCustomerPlan(catalog)?.name).toBe("RIO Complete");
    expect(defaultNewCustomerPlan(catalog.filter((p) => p.name !== "RIO Complete"))?.name).toBe("RIO Fleet");
    expect(defaultNewCustomerPlan([catalog[0]!, catalog[1]!])?.name).toBe("RIO Broker");
    expect(defaultNewCustomerPlan([catalog[0]!])?.name).toBe("RIO Broker Free");
    expect(defaultNewCustomerPlan([])).toBeUndefined();
  });

  it("only mentions GPS trackers when the plan has them", () => {
    expect(newCustomerNextStep(catalog[3])).toMatch(/GPS trackers on the customer page/);
    expect(newCustomerNextStep(catalog[0])).not.toMatch(/tracker/i);
    expect(newCustomerNextStep(catalog[0])).toMatch(/first load/);
    expect(newCustomerNextStep(catalog[2])).toMatch(/not part of this plan/);
    expect(newCustomerNextStep(undefined)).toMatch(/customer page/);
  });
});
