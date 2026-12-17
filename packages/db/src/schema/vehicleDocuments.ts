import { date, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { drivers } from "./drivers";
import { organizations } from "./organizations";
import { users } from "./users";
import { vehicles } from "./vehicles";

export const vehicleDocuments = pgTable("vehicle_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "cascade" }),
  category: text("category").notNull(),
  title: text("title").notNull(),
  contentType: text("content_type").notNull(),
  fileKey: text("file_key").notNull(),
  expiresOn: date("expires_on"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** The 30-day trash: see load_documents. Before 0062 a removed vehicle document was deleted outright. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedByUserId: uuid("deleted_by_user_id").references(() => users.id, { onDelete: "set null" }),
  deleteReason: text("delete_reason"),
  purgedAt: timestamp("purged_at", { withTimezone: true })
}, t => [
  index("vehicle_documents_org_vehicle_idx").on(t.organizationId, t.vehicleId),
  index("vehicle_documents_trash_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null and ${t.purgedAt} is null`)
]);

/**
 * Service and repair history for a vehicle with what it cost and the invoice or receipt: added by
 * the company (web, owner app) or by the vehicle's driver from the driver app. Separate from
 * maintenance_records, which are the "serviced" marks of a recurring reminder.
 */
export const vehicleServiceRecords = pgTable(
  "vehicle_service_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "cascade" }),
    /** Mirrors SERVICE_KINDS in @rio-gps/core/vehicle-service (plain text so new kinds need no migration). */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    servicedOn: date("serviced_on").notNull(),
    /** In cents of `currency`; null when no amount was given. */
    costCents: integer("cost_cents"),
    currency: text("currency").notNull().default("CAD"),
    vendor: text("vendor"),
    odometerKm: integer("odometer_km"),
    note: text("note"),
    /** The invoice or receipt in the document store (never public); null = no file. */
    fileKey: text("file_key"),
    fileName: text("file_name"),
    contentType: text("content_type"),
    bytes: integer("bytes"),
    /** Who added it: a driver from the driver app, or a team member. */
    driverId: uuid("driver_id").references(() => drivers.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** The 30-day trash: see load_documents. The invoice or receipt is kept until the purge. */
    deletedByUserId: uuid("deleted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    deletedByDriverId: uuid("deleted_by_driver_id").references(() => drivers.id, { onDelete: "set null" }),
    deleteReason: text("delete_reason"),
    purgedAt: timestamp("purged_at", { withTimezone: true })
  },
  (t) => [
    index("vehicle_service_records_vehicle_idx").on(t.organizationId, t.vehicleId, t.servicedOn),
    index("vehicle_service_records_driver_idx").on(t.driverId).where(sql`${t.driverId} is not null`),
    index("vehicle_service_records_trash_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null and ${t.purgedAt} is null`)
  ]
);
