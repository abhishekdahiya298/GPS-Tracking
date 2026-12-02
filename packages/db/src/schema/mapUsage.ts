import { sql } from "drizzle-orm";
import { bigint, date, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./organizations";

/**
 * How many paid-or-limited map lookups each company, person and driver used per day (UTC), by
 * provider and item (@rio-gps/core/map-usage). Counted in Redis and added here every few minutes.
 * organization_id is null for platform work with no customer (e.g. the console).
 */
export const mapUsage = pgTable(
  "map_usage",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    day: date("day").notNull(),
    organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "cascade" }),
    // No foreign keys: counts outlive the person (a deleted user's usage still counts for the month).
    userId: uuid("user_id"),
    driverId: uuid("driver_id"),
    provider: text("provider").notNull(),
    item: text("item").notNull(),
    count: integer("count").notNull().default(0)
  },
  (t) => [
    uniqueIndex("map_usage_key_unique").on(
      t.day,
      sql`coalesce(${t.organizationId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`coalesce(${t.userId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`coalesce(${t.driverId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.provider,
      t.item
    ),
    index("map_usage_org_day_idx").on(t.organizationId, t.day)
  ]
);
