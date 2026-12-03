import { doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { loads } from "./loads";
import { organizations } from "./organizations";
import { users } from "./users";

/**
 * Map package and add-ons per company, set by platform admins (Console → Customers → Maps).
 * No row = the platform defaults (Standard package; add-ons follow the platform switch).
 * @rio-gps/core/map-packages reads it.
 */
export const organizationMapSettings = pgTable("organization_map_settings", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  /** "standard" (OpenFreeMap + Apple/Google phone maps + open-data search) or "google". */
  mapPackage: text("map_package").notNull().default("standard"),
  /** "inherit" (platform switch), "on" or "off". */
  truckRouting: text("truck_routing").notNull().default("inherit"),
  /** Add-ons are free until this day (YYYY-MM-DD), then billed at the prices below. */
  freeUntil: text("free_until"),
  /** Monthly caps per "provider.item" (e.g. {"here.truck_route": 500}); missing = no cap. */
  monthlyCaps: jsonb("monthly_caps").notNull().default({}),
  /** What RIO charges this company, in cents: {"truckRoutingMonthly": 1000, "here.truck_route": 300 (per 1,000)}. */
  prices: jsonb("prices").notNull().default({}),
  /** Default truck for loads tracked by phone (no vehicle): TruckProfile JSON; null = standard rig. */
  defaultTruck: jsonb("default_truck"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
});

/**
 * The truck-safe route for a load (HERE). HERE allows keeping results for 30 days, so rows are
 * deleted 30 days after they were made; a later request makes a new one.
 */
export const loadTruckRoutes = pgTable("load_truck_routes", {
  loadId: uuid("load_id")
    .primaryKey()
    .references(() => loads.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("here"),
  profile: jsonb("profile").notNull(),
  distanceM: integer("distance_m").notNull(),
  durationS: integer("duration_s").notNull(),
  /** [lon, lat] pairs. */
  line: jsonb("line").notNull(),
  warnings: jsonb("warnings").notNull().default([]),
  fromLat: doublePrecision("from_lat").notNull(),
  fromLon: doublePrecision("from_lon").notNull(),
  toLat: doublePrecision("to_lat").notNull(),
  toLon: doublePrecision("to_lon").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
});

/**
 * Coordinates that came from Google (Google package place search). Google lets us keep a place id
 * for good but its latitude/longitude for at most 30 days (Places Service Terms B.14.3). A daily job
 * replaces them with our own data (where the truck actually stopped) or refreshes them by place id.
 * entity: "load" (stop = pickup | delivery) or "place" (saved place, stop = "place").
 */
export const googlePlaceRefs = pgTable(
  "google_place_refs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    entity: text("entity").notNull(),
    entityId: uuid("entity_id").notNull(),
    stop: text("stop").notNull(),
    placeId: text("place_id").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex("google_place_refs_entity_unique").on(t.entity, t.entityId, t.stop), index("google_place_refs_fetched_idx").on(t.fetchedAt)]
);
