import { planMenuOf } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, inArray, isNull } from "drizzle-orm";

export const FUEL_RECEIPT = "fuel_receipt";

/** One lookup for all accepted employers. Outside loads never qualify. */
export async function carrierIds(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const s = schema.subscriptions;
  const rows = await getDb().select({ id: s.organizationId, options: schema.plans.options })
    .from(s).innerJoin(schema.plans, eq(schema.plans.id, s.planId))
    .where(and(inArray(s.organizationId, ids), isNull(s.endedAt)));
  return new Set(rows.filter(r => planMenuOf(r.options) === "carrier").map(r => r.id));
}
