import { sql, type SQL } from "drizzle-orm";

/** Slug of the hidden company that holds independent drivers (driver app). Not a customer. */
export const DRIVERS_ORG_SLUG = "rio-gps-drivers";

/**
 * Which organizations count as customers in the platform console (overview, customer list,
 * plan stats). The hidden "RIO GPS drivers" company (home of independent drivers in the driver
 * app) is never a customer; "Hide demo accounts" also leaves demo / test companies out.
 * Expects the organizations table aliased as `o`.
 */
export function customerScope(hideDemo: boolean): SQL {
  return hideDemo ? sql`(o.slug <> ${DRIVERS_ORG_SLUG} and not o.is_demo)` : sql`o.slug <> ${DRIVERS_ORG_SLUG}`;
}
