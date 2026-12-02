import { sql } from "drizzle-orm";
import { doublePrecision, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { loads } from "./loads";
import { organizations } from "./organizations";
import { users } from "./users";

/**
 * A company's own places (address book) for load stops: shippers, receivers, yards. Offered first
 * while typing a stop. Coordinates here are the company's own data (typed, pinned by a person, or
 * learned from where its trucks actually stopped), so they can be kept for good.
 *
 * source: "load" (first seen on a load), "visit" (moved to where trucks actually stop),
 * "manual" (a person set the pin; learning never moves it again).
 */
export const savedPlaces = pgTable(
  "saved_places",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name"),
    address: text("address").notNull(),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    radiusM: integer("radius_m").notNull().default(500),
    source: text("source").notNull().default("load"),
    notes: text("notes"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex("saved_places_org_name_address_unique").on(t.organizationId, sql`lower(coalesce(${t.name}, ''))`, sql`lower(${t.address})`), index("saved_places_org_used_idx").on(t.organizationId, t.lastUsedAt)]
);

/** Where a truck actually stopped at a saved place on one load (one row per load and stop). */
export const savedPlaceVisits = pgTable(
  "saved_place_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    placeId: uuid("place_id")
      .notNull()
      .references(() => savedPlaces.id, { onDelete: "cascade" }),
    loadId: uuid("load_id")
      .notNull()
      .references(() => loads.id, { onDelete: "cascade" }),
    stop: text("stop").notNull(),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    /** Positions the spot was worked out from (slow or stopped, inside the stop's area). */
    points: integer("points").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull()
  },
  (t) => [uniqueIndex("saved_place_visits_load_stop_unique").on(t.loadId, t.stop), index("saved_place_visits_place_idx").on(t.placeId, t.at)]
);
