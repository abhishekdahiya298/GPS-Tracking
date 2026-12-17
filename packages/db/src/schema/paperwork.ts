import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { drivers } from "./drivers";
import { loads } from "./loads";
import { organizations } from "./organizations";
import { users } from "./users";

/**
 * Load paperwork settings per company (A39): which items the driver sends at pickup and delivery
 * (Off / Optional / Required) and who gets the load packet. `items` follows PaperworkItem in
 * apps/web/src/lib/paperwork.ts; null means the RIO GPS defaults.
 */
export const paperworkSettings = pgTable("paperwork_settings", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  items: jsonb("items"),
  /** Extra emails for the load packet. */
  recipients: jsonb("recipients").notNull().default(sql`'[]'::jsonb`),
  /** Also send the packet to the person who created the load. */
  toCreator: boolean("to_creator").notNull().default(true),
  /** delivered | complete | manual */
  loadAlertEmail: text("load_alert_email").notNull().default("once"),
  sendWhen: text("send_when").notNull().default("delivered"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
});

/**
 * A document or photo sent for a load (A40): by the driver from the app, or uploaded by the team.
 * The file lives in the document store under `fileKey` (never public); time and place are
 * recorded where it was taken.
 */
export const loadDocuments = pgTable(
  "load_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    loadId: uuid("load_id")
      .notNull()
      .references(() => loads.id, { onDelete: "cascade" }),
    /** The paperwork item it answers (e.g. "pickup_bol"), or "other". */
    itemKey: text("item_key").notNull(),
    stop: text("stop").notNull(),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name"),
    contentType: text("content_type").notNull(),
    bytes: integer("bytes").notNull(),
    /** scan | camera | upload */
    method: text("method"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    capturedAt: timestamp("captured_at", { withTimezone: true }),
    driverId: uuid("driver_id").references(() => drivers.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Company documents (stop "office", e.g. a rate confirmation): add this file to the load packet. */
    includeInPacket: boolean("include_in_packet").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /**
     * The 30-day trash (PR safe document delete): who moved it there (a team member, or the driver
     * who sent it) and why. The file stays in the document store until the daily purge erases it and
     * sets purged_at; until then the office can restore it.
     */
    deletedByUserId: uuid("deleted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    deletedByDriverId: uuid("deleted_by_driver_id").references(() => drivers.id, { onDelete: "set null" }),
    deleteReason: text("delete_reason"),
    purgedAt: timestamp("purged_at", { withTimezone: true })
  },
  (t) => [
    index("load_documents_load_idx").on(t.loadId, t.createdAt),
    index("load_documents_driver_idx").on(t.driverId).where(sql`${t.driverId} is not null`),
    index("load_documents_trash_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null and ${t.purgedAt} is null`)
  ]
);

/**
 * A hired driver's own paperwork that the carrier keeps on file (licence, medical card, contract,
 * insurance...). Only the driver's company sees, adds or removes these; brokers never do.
 */
export const driverDocuments = pgTable(
  "driver_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    driverId: uuid("driver_id")
      .notNull()
      .references(() => drivers.id, { onDelete: "cascade" }),
    /** licence | medical | contract | id | insurance | other */
    kind: text("kind").notNull(),
    title: text("title"),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name"),
    contentType: text("content_type").notNull(),
    bytes: integer("bytes").notNull(),
    expiresOn: text("expires_on"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /**
     * The 30-day trash (PR safe document delete): who moved it there (a team member, or the driver
     * who sent it) and why. The file stays in the document store until the daily purge erases it and
     * sets purged_at; until then the office can restore it.
     */
    deletedByUserId: uuid("deleted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    deletedByDriverId: uuid("deleted_by_driver_id").references(() => drivers.id, { onDelete: "set null" }),
    deleteReason: text("delete_reason"),
    purgedAt: timestamp("purged_at", { withTimezone: true })
  },
  (t) => [
    index("driver_documents_driver_idx").on(t.organizationId, t.driverId),
    index("driver_documents_trash_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null and ${t.purgedAt} is null`)
  ]
);
