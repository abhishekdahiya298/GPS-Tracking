import { describe, expect, it } from "vitest";
import { atLimit, cleanFeatures, cleanLimits, DEFAULT_FEATURE_RULES, featureOf, isHigherPlan, type Feature } from "./plan-features.js";
import { contextHasPermission, type TenantContext } from "./rbac.js";

const base: TenantContext = { userId: "u", organizationId: "o", role: "ORG_ADMIN", isSuperAdmin: false };

describe("plan features", () => {
  it("locks the permissions of a feature that isn't in the plan", () => {
    const ctx = { ...base, lockedFeatures: ["alerts", "gps_trackers"] as const };
    expect(contextHasPermission(ctx, "alerts.read")).toBe(false);
    expect(contextHasPermission(ctx, "devices.assign")).toBe(false);
    expect(contextHasPermission(ctx, "vehicles.create")).toBe(true);
    expect(contextHasPermission(base, "alerts.read")).toBe(true);
  });

  it("platform admins viewing a customer see the customer's locks too", () => {
    const ctx: TenantContext = { ...base, role: null, isSuperAdmin: true, lockedFeatures: ["zones"] };
    expect(contextHasPermission(ctx, "geofences.read")).toBe(false);
    expect(contextHasPermission(ctx, "loads.read")).toBe(true);
  });

  it("maps permissions to features", () => {
    expect(featureOf("maintenance.write")).toBe("maintenance");
    expect(featureOf("billing.read")).toBeNull();
  });

  it("cleans stored values", () => {
    expect(cleanFeatures(["zones", "zones", "nope", "alerts"])).toEqual(["alerts", "zones"]);
    expect(cleanLimits({ vehicles: 2, drivers: -1, members: "3", historyDays: 1.7, junk: 4 })).toEqual({ vehicles: 2, historyDays: 1 });
  });

  it("knows when a limit is reached", () => {
    expect(atLimit({ vehicles: 2 }, "vehicles", 2)).toBe(true);
    expect(atLimit({ vehicles: 2 }, "vehicles", 1)).toBe(false);
    expect(atLimit({}, "vehicles", 1000)).toBe(false);
  });

  it("hides loads-only extras by default and locks the rest", () => {
    expect(DEFAULT_FEATURE_RULES.loads_map).toBe("hide");
    expect(DEFAULT_FEATURE_RULES.alerts).toBe("lock");
  });
});

describe("isHigherPlan", () => {
  const complete = { lockedFeatures: [] as Feature[], limits: { historyDays: 730 }, menu: "full" as const };
  const fleet = { lockedFeatures: ["cameras"] as Feature[], limits: { historyDays: 365 }, menu: "carrier" as const };
  const fleetFree = { lockedFeatures: ["cameras", "gps_trackers", "alerts"] as Feature[], limits: { vehicles: 2, historyDays: 1 }, menu: "carrier" as const };
  const broker = { lockedFeatures: ["live_map", "gps_trackers", "vehicles"] as Feature[], limits: { historyDays: 365 }, menu: "broker" as const };

  it("nothing is higher than the top plan", () => {
    for (const p of [fleet, fleetFree, broker]) expect(isHigherPlan(p, complete)).toBe(false);
  });
  it("a paid plan is higher than its free version; the top plan is higher than the paid one", () => {
    expect(isHigherPlan(fleet, fleetFree)).toBe(true);
    expect(isHigherPlan(complete, fleet)).toBe(true);
    expect(isHigherPlan(fleetFree, fleet)).toBe(false);
  });
  it("features that mean nothing to the company's kind don't count", () => {
    // A broker never misses carrier pages, so a plan that only adds them is not an upgrade.
    expect(isHigherPlan({ ...broker, lockedFeatures: [], limits: {} }, { ...broker, limits: {} })).toBe(false);
    expect(isHigherPlan(broker, { ...broker, limits: { historyDays: 30 } })).toBe(true);
  });
  it("a free plan on the full menu can move up to a carrier plan (broker-only pages don't count)", () => {
    const freeBasic = { lockedFeatures: ["alerts", "gps_trackers", "reports", "loads_map", "trip_history", "zones"] as Feature[], limits: { vehicles: 2, historyDays: 1 }, menu: "full" as const };
    const rioFleet = { lockedFeatures: ["broker_dashboard", "loads_map", "send_any_driver"] as Feature[], limits: { historyDays: 365 }, menu: "carrier" as const };
    expect(isHigherPlan(rioFleet, freeBasic)).toBe(true);
    // The top plan on the full menu: the carrier plan has a shorter history, so it is not higher.
    expect(isHigherPlan(rioFleet, complete)).toBe(false);
    // Nor is a broker plan with no history limit: it opens nothing the top plan lacks.
    expect(isHigherPlan({ lockedFeatures: [], limits: {}, menu: "broker" }, complete)).toBe(false);
  });
  it("the same plan is not higher than itself", () => {
    expect(isHigherPlan(fleet, fleet)).toBe(false);
  });
});
