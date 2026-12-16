import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { listInvoices } from "@/lib/company-invoices";
import { lockedPageFor } from "@/lib/plan-gate";
import { requireTenantPage } from "@/lib/request-context";
import { InvoicesView } from "./invoices-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoices · RIO GPS" };

/** Invoices the company sends its customers: the list, with New invoice and each invoice in a popup. */
export default async function InvoicesPage() {
  const rc = await requireTenantPage("/invoices");
  const { ctx } = rc;
  const locked = await lockedPageFor(ctx, "invoicing", "Invoices", "Bill your customers for the loads you moved");
  if (locked) return locked;
  if (!contextHasPermission(ctx, "invoices.read")) redirect("/dashboard");
  return <InvoicesView initial={await listInvoices(ctx)} canManageSettings={contextHasPermission(ctx, "organization.manage")} />;
}
