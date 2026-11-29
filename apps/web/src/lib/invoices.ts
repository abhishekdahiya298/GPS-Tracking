import { getDb, schema } from "@rio-gps/db";
import { and, eq, sql } from "drizzle-orm";
import { InvoiceInput, type InvoiceDto, type InvoiceStatus } from "./schemas/invoice";
import { writeAudit } from "./audit";
import { NotFoundError } from "./errors";

/**
 * Monthly invoices RIO sends by hand (C12): per customer and month, whether it's been sent
 * and paid, and for how much. Platform admins only.
 */

export { INVOICE_STATUSES, InvoiceInput, type InvoiceDto, type InvoiceStatus } from "./schemas/invoice";

export async function listInvoices(period: string): Promise<Record<string, InvoiceDto>> {
  const rows = await getDb().select().from(schema.invoices).where(eq(schema.invoices.period, period));
  return Object.fromEntries(
    rows.map((r) => [
      r.organizationId,
      { organizationId: r.organizationId, period: r.period, status: r.status as InvoiceStatus, amountCents: r.amountCents, sentAt: r.sentAt?.toISOString() ?? null, paidAt: r.paidAt?.toISOString() ?? null, note: r.note }
    ])
  );
}

/** Records the invoice for one customer and month; sent / paid times are stamped when first reached. */
export async function setInvoice(actorUserId: string, input: InvoiceInput, meta: { ipAddress: string | null; userAgent: string | null }): Promise<InvoiceDto> {
  const db = getDb();
  const [org] = await db.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.id, input.organizationId));
  if (!org) throw new NotFoundError("Customer not found");
  const now = new Date();
  const [prev] = await db.select().from(schema.invoices).where(and(eq(schema.invoices.organizationId, input.organizationId), eq(schema.invoices.period, input.period)));
  const sentAt = input.status === "sent" || input.status === "paid" ? (prev?.sentAt ?? now) : input.status === "draft" ? null : (prev?.sentAt ?? null);
  const paidAt = input.status === "paid" ? (prev?.paidAt ?? now) : null;
  const values = { status: input.status, amountCents: input.amountCents, note: input.note ?? prev?.note ?? null, sentAt, paidAt, updatedBy: actorUserId, updatedAt: now };
  const [row] = await db
    .insert(schema.invoices)
    .values({ organizationId: input.organizationId, period: input.period, ...values })
    .onConflictDoUpdate({ target: [schema.invoices.organizationId, schema.invoices.period], set: values })
    .returning();
  await writeAudit({ action: "platform.invoice_status", actorUserId, organizationId: input.organizationId, targetType: "invoice", targetId: row!.id, metadata: { period: input.period, status: input.status, amountCents: input.amountCents }, ...meta });
  return { organizationId: row!.organizationId, period: row!.period, status: row!.status as InvoiceStatus, amountCents: row!.amountCents, sentAt: row!.sentAt?.toISOString() ?? null, paidAt: row!.paidAt?.toISOString() ?? null, note: row!.note };
}

/** Customers with an invoice sent but not paid, oldest first (for the console overview). */
export async function unpaidInvoices(): Promise<{ count: number; cents: number }> {
  const [r] = await getDb().execute<{ n: number; cents: number }>(sql`select count(*)::int as n, coalesce(sum(amount_cents), 0)::int as cents from invoices where status = 'sent'`);
  return { count: r?.n ?? 0, cents: r?.cents ?? 0 };
}
