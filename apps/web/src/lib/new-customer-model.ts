import type { Feature, PlanMenu } from "@rio-gps/core";

/** What the console's "New customer" wizard needs to know about a plan. Pure, unit-tested. */
export interface NewCustomerPlan {
  id: string;
  name: string;
  menu: PlanMenu;
  monthlyFeeCents: number;
  lockedFeatures: readonly Feature[];
}

const isFree = (p: NewCustomerPlan) => p.monthlyFeeCents <= 0 || /\bfree\b/i.test(p.name);
const hasTrackers = (p: NewCustomerPlan) => p.menu !== "broker" && !p.lockedFeatures.includes("gps_trackers");

/**
 * The plan the wizard starts on. Customers made in the console are usually fleets that bought
 * trackers from RIO, so: a paid plan with GPS trackers (fewest locks first, then the cheapest),
 * else any paid plan, else the first one. Never a Free plan by accident of list order.
 */
export function defaultNewCustomerPlan<T extends NewCustomerPlan>(plans: readonly T[]): T | undefined {
  const rank = (p: T) => [hasTrackers(p) && !isFree(p) ? 0 : !isFree(p) ? 1 : 2, p.lockedFeatures.length, p.monthlyFeeCents] as const;
  return [...plans].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
  })[0];
}

/** The "Next:" line after the customer is created, in words that fit the plan. */
export function newCustomerNextStep(plan: NewCustomerPlan | undefined): string {
  if (!plan) return "Next: open the customer page to finish setting them up.";
  if (hasTrackers(plan)) return "Next: register their GPS trackers on the customer page, then they assign them to trucks under Vehicles.";
  if (plan.menu === "broker") return "Next: the admin can sign in and create their first load. Carriers' drivers follow it in the RIO GPS app.";
  return "Next: the admin can sign in, add drivers and send them the RIO GPS app. GPS trackers are not part of this plan.";
}
