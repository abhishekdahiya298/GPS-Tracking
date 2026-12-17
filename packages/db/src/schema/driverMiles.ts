import { sql } from "drizzle-orm";
import { bigserial, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { drivers } from "./drivers";
import { loads } from "./loads";
import { organizations } from "./organizations";
import { users } from "./users";

/**
 * Changes the office made to a driver's miles (owner, 2026-12-17). Append-only: every change is a
 * new row, never edited, so the history says who changed what, when and why. The newest row (by
 * `seq`) for a leg decides: "set" uses `meters`, "remove" counts nothing, "restore" goes back to
 * the map distance. A leg is one load's loaded miles, or the empty miles from `fromLoadId` to it.
 * A deleted load keeps its history (load_id goes null; the reference stays).
 */
export const driverMileAdjustments = pgTable(
  "driver_mile_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Order of changes (created_at is the transaction start, so two in one instant could tie). */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    driverId: uuid("driver_id")
      .notNull()
      .references(() => drivers.id, { onDelete: "cascade" }),
    loadId: uuid("load_id").references(() => loads.id, { onDelete: "set null" }),
    loadReference: text("load_reference").notNull(),
    /** "loaded" | "empty". */
    kind: text("kind").notNull(),
    /** Empty legs only: the load the empty miles start from. If it no longer matches, the change stays in history only. */
    fromLoadId: uuid("from_load_id").references(() => loads.id, { onDelete: "set null" }),
    fromLoadReference: text("from_load_reference"),
    /** "set" | "remove" | "restore". */
    action: text("action").notNull(),
    /** The new distance for "set"; null otherwise. */
    meters: integer("meters"),
    /** What the person typed and in which unit ("40", "mi"), so the statement shows exactly that. */
    enteredValue: integer("entered_value"),
    enteredUnit: text("entered_unit"),
    /** The map distance when the change was made. */
    originalMeters: integer("original_meters").notNull(),
    /** Shown to the driver in the app. */
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** The name at the time (the office history keeps it if the user is removed). */
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index("driver_mile_adjustments_leg_idx").on(t.organizationId, t.driverId, t.loadId, t.kind, t.seq),
    check("driver_mile_adjustments_kind", sql`${t.kind} in ('loaded', 'empty')`),
    check("driver_mile_adjustments_action", sql`${t.action} in ('set', 'remove', 'restore')`),
    check("driver_mile_adjustments_meters", sql`(${t.action} = 'set') = (${t.meters} is not null) and (${t.meters} is null or ${t.meters} >= 0)`)
  ]
);

/**
 * A closed miles period for one driver (paid). The legs are frozen in `legs` when it is closed, so
 * later load edits never change what was paid; the statement shows a note when today's numbers
 * differ. Reopening is recorded on the row (who, when, why); closing again makes a new row.
 */
export const driverMilePeriods = pgTable(
  "driver_mile_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    driverId: uuid("driver_id")
      .notNull()
      .references(() => drivers.id, { onDelete: "cascade" }),
    fromAt: timestamp("from_at", { withTimezone: true }).notNull(),
    toAt: timestamp("to_at", { withTimezone: true }).notNull(),
    /** The legs as closed (ChangedLeg[] from packages/core driver-miles). */
    legs: jsonb("legs").notNull(),
    loadedM: integer("loaded_m").notNull(),
    emptyM: integer("empty_m").notNull(),
    loads: integer("loads").notNull(),
    unitSystem: text("unit_system").notNull(),
    timeZone: text("time_zone").notNull(),
    note: text("note"),
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
    closedByName: text("closed_by_name"),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
    reopenedBy: uuid("reopened_by").references(() => users.id, { onDelete: "set null" }),
    reopenedByName: text("reopened_by_name"),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    reopenReason: text("reopen_reason")
  },
  (t) => [index("driver_mile_periods_driver_idx").on(t.organizationId, t.driverId, t.fromAt), check("driver_mile_periods_range", sql`${t.fromAt} < ${t.toAt}`)]
);
