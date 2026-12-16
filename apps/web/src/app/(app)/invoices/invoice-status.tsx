import { INVOICE_STATUS_LABEL, type InvoiceStatus } from "@rio-gps/core/invoices";
import { StatusBadge, type StatusTone } from "@/components/app/status-badge";

const TONE: Record<InvoiceStatus, StatusTone> = { unpaid: "info", paid: "success", void: "neutral" };

/** Paid / Unpaid / Void, and "Overdue" in red for an unpaid invoice past its due date (words, never colour alone). */
export function InvoiceStatusPill({ status, overdue }: { status: InvoiceStatus; overdue?: boolean }) {
  return overdue && status === "unpaid" ? <StatusBadge tone="danger" label="Overdue" /> : <StatusBadge tone={TONE[status]} label={INVOICE_STATUS_LABEL[status]} />;
}
