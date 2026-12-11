import { planMenuOf } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, inArray, isNull } from "drizzle-orm";

export const FUEL_RECEIPT = "fuel_receipt";

/**
 * Plans whose companies run their own trucks and drivers: the carrier menu, or the full menu
 * (fleet + loads, e.g. RIO Complete, GPS + Loads) with the GPS module. Broker-only plans never
 * qualify. Same rule as the driver's truck documents (vehiclePaperworkOrganizations).
 */
export function isCarrierPlan(options: { menu?: unknown; loadsInMenu?: unknown } | null | undefined, modules: unknown): boolean {
  const menu = planMenuOf(options);
  return menu === "carrier" || (menu === "full" && Array.isArray(modules) && modules.includes("gps"));
}

/** One lookup for all accepted employers. Outside loads never qualify. */
export async function carrierIds(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const s = schema.subscriptions;
  const rows = await getDb().select({ id: s.organizationId, options: schema.plans.options, modules: s.modules })
    .from(s).innerJoin(schema.plans, eq(schema.plans.id, s.planId))
    .where(and(inArray(s.organizationId, ids), isNull(s.endedAt)));
  return new Set(rows.filter(r => isCarrierPlan(r.options as never, r.modules)).map(r => r.id));
}

/** Companies on a broker plan (loads only, no fleet): the driver app says "(broker)" after their name. */
export async function brokerIds(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const s = schema.subscriptions;
  const rows = await getDb().select({ id: s.organizationId, options: schema.plans.options })
    .from(s).innerJoin(schema.plans, eq(schema.plans.id, s.planId))
    .where(and(inArray(s.organizationId, [...new Set(ids)]), isNull(s.endedAt)));
  return new Set(rows.filter(r => planMenuOf(r.options as never) === "broker").map(r => r.id));
}
