import { sql } from "drizzle-orm";
import { bigint, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { loads } from "./loads";
import { organizations } from "./organizations";
import { users } from "./users";

/**
 * Invoices a company sends its own customers (a carrier bills the broker or customer it hauled
 * for; a broker bills its shipper). Not to be confused with `invoices` in billing.ts, which is
 * what RIO bills a company for its plan.
 *
 * `company_invoice_settings`: one row per company: how invoices are numbered (prefix + running
 * number), default terms and tax, the contact details printed on them, and the free-text payment
 * instructions (bank details: company admins only). The row is also the lock that keeps two
 * invoices from getting the same number (SELECT … FOR UPDATE while a number is taken).
 */
export const companyInvoiceSettings = pgTable("company_invoice_settings", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  /** Capital letters and digits, may be empty: "INV" → "INV-0007". */
  prefix: text("prefix").notNull().default("INV"),
  /** The running number the next invoice gets. Only ever moves forward when an invoice is made. */
  nextNumber: integer("next_number").notNull().default(1),
  /** Zero-padding of the running number (4 → "0007"). */
  numberDigits: integer("number_digits").notNull().default(4),
  /** Payment terms: days from the invoice date to the due date (0 = due on receipt). */
  dueDays: integer("due_days").notNull().default(30),
  /** USD | CAD; null = from the company's time zone (Canada → CAD). */
  currency: text("currency"),
  taxLabel: text("tax_label").notNull().default("Tax"),
  /** Thousandths of a percent: 13% = 13000, 9.975% = 9975. */
  taxRateMilli: integer("tax_rate_milli").notNull().default(0),
  /** Printed on every invoice (bank, e-transfer, cheque details). Shown in settings to company admins only. */
  paymentInstructions: text("payment_instructions"),
  /** The company's details as printed on invoices (the organization row has only its name). */
  address: text("address"),
  phone: text("phone"),
  email: text("email"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
});

/**
 * One invoice. Everything printed is a snapshot taken when it was made or last edited (the
 * company's details, logo, bill-to, payment instructions), so an old invoice never changes when
 * settings change. Money is whole cents. A void invoice keeps its number: numbers are never reused.
 */
export const companyInvoices = pgTable(
  "company_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The load it bills, when made from one. The invoice stays when the load is deleted. */
    loadId: uuid("load_id").references(() => loads.id, { onDelete: "set null" }),
    /** The load's number when the invoice was made (kept after the load is gone). */
    loadReference: text("load_reference"),
    /** "INV-0007": unique per company. */
    number: text("number").notNull(),
    /** unpaid | paid | void (core INVOICE_STATUSES). */
    status: text("status").notNull().default("unpaid"),
    issueDate: date("issue_date").notNull(),
    dueDate: date("due_date"),
    /** USD | CAD */
    currency: text("currency").notNull().default("USD"),
    billToName: text("bill_to_name").notNull(),
    billToAddress: text("bill_to_address"),
    billToEmail: text("bill_to_email"),
    /** The company as printed: name, address, phone, email. */
    fromCompany: jsonb("from_company").$type<{ name: string; address: string | null; phone: string | null; email: string | null }>().notNull(),
    /** The company logo file printed on this invoice (document store key); kept while an invoice uses it. */
    logoKey: text("logo_key"),
    /** Rows of the table: description, load / trip number, date, quantity, unit price and amount (cents). */
    lineItems: jsonb("line_items")
      .$type<Array<{ description: string; reference: string | null; date: string | null; quantity: number; unitCents: number; amountCents: number }>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }).notNull().default(0),
    taxLabel: text("tax_label").notNull().default("Tax"),
    taxRateMilli: integer("tax_rate_milli").notNull().default(0),
    taxCents: bigint("tax_cents", { mode: "number" }).notNull().default(0),
    totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
    notes: text("notes"),
    /** The company's payment instructions as printed on this invoice. */
    paymentInstructions: text("payment_instructions"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("company_invoices_org_number_unique").on(t.organizationId, t.number),
    // The list: newest invoice date first, per company.
    index("company_invoices_org_issue_idx").on(t.organizationId, t.issueDate),
    // A load's invoices (the load page).
    index("company_invoices_org_load_idx")
      .on(t.organizationId, t.loadId)
      .where(sql`${t.loadId} is not null`)
  ]
);
