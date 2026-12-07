import { date, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./organizations";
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
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, t => [index("vehicle_documents_org_vehicle_idx").on(t.organizationId, t.vehicleId)]);
