import { sql } from "drizzle-orm";
import { bigint, boolean, doublePrecision, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./organizations";
import { users } from "./users";
import { vehicles } from "./vehicles";

/** phone: the driver's phone through the driver link. vehicle: one of the organization's own RIO trackers. */
export const loadTrackingModeEnum = pgEnum("load_tracking_mode", ["phone", "vehicle"]);

/** Mirrors LOAD_STATUSES in @rio-gps/core/loads. */
export const loadStatusEnum = pgEnum("load_status", ["invited", "tracking", "at_pickup", "in_transit", "at_delivery", "delivered", "cancelled", "declined"]);

/**
 * A broker's shipment, tracked through the driver's phone for the length of the load only.
 *
 * Privacy: the driver's position is collected only between the driver accepting the invite
 * (consent, recorded in acceptedAt / consentUserAgent) and the load ending. The driver can
 * stop sharing at any time (sharingStoppedAt). Positions belong to the load and are deleted
 * with it.
 *
 * Tokens: the driver link and the shipper link each carry 256 random bits; only their SHA-256
 * is stored. Rotating the driver token (re-sending the invite) invalidates the old link.
 */
export const loads = pgTable(
  "loads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The broker's load number, e.g. "L-10432". Unique per organization. */
    reference: text("reference").notNull(),
    status: loadStatusEnum("status").notNull().default("invited"),
    carrierName: text("carrier_name"),
    /** Who the load is for (the shipper / customer) and their reference. */
    customerName: text("customer_name"),
    /** The number the driver gives at the shipper (pickup #, PO, BOL). */
    pickupNumber: text("pickup_number"),
    /** The number the driver gives at the final delivery (optional). */
    deliveryNumber: text("delivery_number"),
    /** Why it was cancelled (asked in the Cancel load popup). */
    cancelReason: text("cancel_reason"),
    /** Road distance through every stop in order (lib/road-distance.ts), when a routing service is set up. */
    routeDistanceM: integer("route_distance_m"),
    /** How route_distance_m was found (lib/road-distance.ts ROUTE_SOURCE), so older routes can be redone once. Null = before 2026-12-18. */
    routeDistanceSource: text("route_distance_source"),
    driverName: text("driver_name"),
    /** E.164, e.g. +14165550123. Required for phone tracking, optional for a vehicle. */
    driverPhone: text("driver_phone"),
    /** Team load: the second driver. Both drivers are equal: each sees the load in the app, sends paperwork, and either phone can follow it. */
    coDriverName: text("co_driver_name"),
    coDriverPhone: text("co_driver_phone"),
    trackingMode: loadTrackingModeEnum("tracking_mode").notNull().default("phone"),
    /** The organization's vehicle whose tracker follows this load (vehicle mode). */
    vehicleId: uuid("vehicle_id").references(() => vehicles.id, { onDelete: "set null" }),
    notes: text("notes"),

    intermediateStops: jsonb("intermediate_stops").$type<Array<{
      kind: "pickup" | "delivery";
      name: string | null;
      address: string;
      latitude: number;
      longitude: number;
      radiusM: number;
      appointmentAt: string | null;
      /** Pickup # or delivery # for this stop (PO, BOL, appointment #). */
      number?: string | null;
      /** Time zone chosen for this stop; absent = from the address. */
      timeZone?: string | null;
      /** No appointment (first come, first served): appointmentAt is when the place opens, windowEndAt when it closes. */
      fcfs?: boolean;
      windowEndAt?: string | null;
    }>>().notNull().default([]),
    stopIndex: integer("stop_index").notNull().default(0),
    pickupName: text("pickup_name"),
    pickupAddress: text("pickup_address").notNull(),
    pickupLat: doublePrecision("pickup_lat").notNull(),
    pickupLon: doublePrecision("pickup_lon").notNull(),
    pickupRadiusM: integer("pickup_radius_m").notNull().default(500),
    pickupAppointmentAt: timestamp("pickup_appointment_at", { withTimezone: true }),
    /** Time zone the dispatcher chose for this stop; null = from the stop's address. */
    pickupTimeZone: text("pickup_time_zone"),
    /** No appointment (first come, first served): pickupAppointmentAt is when the place opens, pickupWindowEndAt when it closes (null = no closing time given). */
    pickupFcfs: boolean("pickup_fcfs").notNull().default(false),
    pickupWindowEndAt: timestamp("pickup_window_end_at", { withTimezone: true }),

    deliveryName: text("delivery_name"),
    deliveryAddress: text("delivery_address").notNull(),
    deliveryLat: doublePrecision("delivery_lat").notNull(),
    deliveryLon: doublePrecision("delivery_lon").notNull(),
    deliveryRadiusM: integer("delivery_radius_m").notNull().default(500),
    deliveryAppointmentAt: timestamp("delivery_appointment_at", { withTimezone: true }),
    /** Time zone the dispatcher chose for this stop; null = from the stop's address. */
    deliveryTimeZone: text("delivery_time_zone"),
    /** No appointment (first come, first served): deliveryAppointmentAt is when the place opens, deliveryWindowEndAt when it closes (null = no closing time given). */
    deliveryFcfs: boolean("delivery_fcfs").notNull().default(false),
    deliveryWindowEndAt: timestamp("delivery_window_end_at", { withTimezone: true }),

    driverTokenHash: text("driver_token_hash").notNull(),
    shipperTokenHash: text("shipper_token_hash"),
    inviteSentAt: timestamp("invite_sent_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    consentUserAgent: text("consent_user_agent"),
    /** Set while the driver has paused sharing; cleared when they resume. */
    sharingStoppedAt: timestamp("sharing_stopped_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** When the truck/phone arrived at the final delivery (geofence entry, the position's own time): on time or late is judged here (bugs-edge E-04). */
    deliveryArrivedAt: timestamp("delivery_arrived_at", { withTimezone: true }),
    /** Bumped by every edit (web, app): a save from a form opened on an older version is refused (bugs-edge E-10). Positions don't change it. */
    version: integer("version").notNull().default(0),

    lastLat: doublePrecision("last_lat"),
    lastLon: doublePrecision("last_lon"),
    lastAccuracyM: doublePrecision("last_accuracy_m"),
    lastSpeedKph: doublePrecision("last_speed_kph"),
    lastPositionAt: timestamp("last_position_at", { withTimezone: true }),

    /** Alert bookkeeping so each problem is raised once: the stop a "late" alert was sent for, and when "no signal" was raised (cleared by the next position). */
    lateAlertTarget: text("late_alert_target"),
    /** This load's paperwork list when it differs from the company's (A41); null = company settings. */
    paperwork: jsonb("paperwork"),
    /** When the load packet (PDF) was last emailed. */
    emailedLoadIssues: text("emailed_load_issues").array().notNull().default(sql`'{}'::text[]`),
    packetSentAt: timestamp("packet_sent_at", { withTimezone: true }),
    /** Last paperwork reminder sent to the driver. */
    paperworkRemindedAt: timestamp("paperwork_reminded_at", { withTimezone: true }),
    staleAlertedAt: timestamp("stale_alerted_at", { withTimezone: true }),

    /** Hidden from the everyday lists (ended loads only); still counted for the plan and kept with its paperwork. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("loads_org_reference_unique").on(t.organizationId, t.reference),
    index("loads_org_created_idx").on(t.organizationId, t.createdAt),
    uniqueIndex("loads_driver_token_unique").on(t.driverTokenHash),
    index("loads_vehicle_idx")
      .on(t.vehicleId)
      .where(sql`${t.vehicleId} is not null`),
    uniqueIndex("loads_shipper_token_unique")
      .on(t.shipperTokenHash)
      .where(sql`${t.shipperTokenHash} is not null`),
    // A driver's open load by phone (driver lists, Driver + Load); without it every driver scans all loads.
    index("loads_open_driver_phone_idx")
      .on(t.organizationId, t.driverPhone)
      .where(sql`${t.status} not in ('delivered', 'cancelled', 'declined')`),
    // The second driver's open load by phone (team loads).
    index("loads_open_co_driver_phone_idx")
      .on(t.organizationId, t.coDriverPhone)
      .where(sql`${t.coDriverPhone} is not null and ${t.status} not in ('delivered', 'cancelled', 'declined')`),
    // A truck's open load (Drivers list "on PO-1", "No load" filter): skips the finished loads.
    index("loads_open_vehicle_idx")
      .on(t.organizationId, t.vehicleId)
      .where(sql`${t.status} not in ('delivered', 'cancelled', 'declined')`)
  ]
);

/** The load's timeline (status changes, invites, consent). Append-only. */
export const loadEvents = pgTable(
  "load_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    loadId: uuid("load_id")
      .notNull()
      .references(() => loads.id, { onDelete: "cascade" }),
    /** Mirrors LOAD_EVENT_TYPES in @rio-gps/core/loads (plain text so new kinds need no migration). */
    type: text("type").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** null for driver and automatic events. */
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    detail: jsonb("detail")
  },
  (t) => [index("load_events_load_idx").on(t.loadId, t.at)]
);

/** Positions from the driver's phone, only while the load is tracked. Deleted with the load. */
export const loadPings = pgTable(
  "load_pings",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    loadId: uuid("load_id")
      .notNull()
      .references(() => loads.id, { onDelete: "cascade" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    accuracyM: doublePrecision("accuracy_m"),
    speedKph: doublePrecision("speed_kph"),
    headingDeg: doublePrecision("heading_deg"),
    /** "web" (driver page) or "app" (mobile driver mode). */
    source: text("source").notNull().default("web")
  },
  (t) => [uniqueIndex("load_pings_load_recorded_unique").on(t.loadId, t.recordedAt)]
);

/**
 * Road routes between two points, kept for empty miles (one load's delivery to the driver's next
 * pickup). Key from roadPairKey in packages/core/src/driver-miles.ts. Filled in the background
 * by lib/road-distance.ts; until then the statement shows the estimate ("about").
 */
export const roadDistances = pgTable("road_distances", {
  pairKey: text("pair_key").primaryKey(),
  meters: integer("meters").notNull(),
  source: text("source").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
});
