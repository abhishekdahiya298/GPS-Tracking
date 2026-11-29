import { z } from "zod";

/** Invoice statuses and input (shared by the console screen and the API). */
export const INVOICE_STATUSES = ["draft", "sent", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const InvoiceInput = z.object({
  organizationId: z.string().uuid(),
  period: z.string().regex(/^\d{4}-\d{2}$/, "Month like 2026-11"),
  status: z.enum(INVOICE_STATUSES),
  amountCents: z.coerce.number().int().min(0).max(100_000_000),
  note: z.string().trim().max(500).nullable().optional()
});
export type InvoiceInput = z.infer<typeof InvoiceInput>;

export interface InvoiceDto {
  organizationId: string;
  period: string;
  status: InvoiceStatus;
  amountCents: number;
  sentAt: string | null;
  paidAt: string | null;
  note: string | null;
}

