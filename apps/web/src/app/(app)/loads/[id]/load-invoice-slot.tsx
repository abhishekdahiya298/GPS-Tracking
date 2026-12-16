"use client";
import { formatMoney } from "@rio-gps/core/invoices";
import { CheckCircle2, Download, Plus, ReceiptText } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { usePlan } from "@/components/app/plan/plan-ui";
import { Button, IconButton } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { InvoiceDto, InvoiceListDto } from "@/lib/company-invoices";
import { InvoiceDialog } from "../../invoices/invoice-dialog";
import { InvoiceStatusPill } from "../../invoices/invoice-status";

/**
 * The load's invoices, on the load page: each with its status, Open, Download PDF and Mark paid,
 * and "Create invoice" (the customer, load number and route are filled in). Self-contained: it
 * reads and changes invoices through /api/invoices itself. Shows nothing when the company's plan
 * doesn't include invoicing or the person's role can't see invoices.
 *
 * `canWrite` is the page's own "may change this load"; whether the person may also create and
 * mark invoices comes from the server with the list.
 */
export function LoadInvoiceSlot({ load, canWrite }: { load: { id: string; reference?: string | null }; canWrite: boolean }) {
  const { plan } = usePlan();
  const locked = !!plan?.lockedFeatures.includes("invoicing");
  const [data, setData] = useState<InvoiceListDto | null>(null);
  const [dialog, setDialog] = useState<{ invoiceId?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (locked) return;
    // A plain fetch: a refusal here (role or plan) just leaves the section out, with no popup.
    const res = await fetch(`/api/invoices?loadId=${load.id}`, { cache: "no-store" }).catch(() => null);
    setData(res?.ok ? ((await res.json()) as InvoiceListDto) : null);
  }, [load.id, locked]);
  useEffect(() => void reload(), [reload]);

  if (locked || !data) return null;
  const mayWrite = canWrite && data.canWrite;
  const invoices = data.invoices;
  if (!invoices.length && !mayWrite) return null;

  async function markPaid(i: InvoiceDto) {
    setBusy(i.id);
    try {
      await api(`/api/invoices/${i.id}/status`, { method: "POST", json: { action: "pay" } });
      toast.success(`Invoice ${i.number} marked paid`);
      await reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Invoices for this load" className="grid gap-2 rounded-xl border border-border bg-background p-4 shadow-card sm:px-5">
      <div className="flex items-center gap-2">
        <ReceiptText className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <h3 className="m-0 flex-1 text-ui font-bold">{invoices.length > 1 ? "Invoices" : "Invoice"}</h3>
        {mayWrite && (
          <Button size="sm" variant={invoices.some((i) => i.status !== "void") ? "ghost" : "secondary"} onClick={() => setDialog({})}>
            <Plus aria-hidden="true" /> {invoices.some((i) => i.status !== "void") ? "Another" : "Create invoice"}
          </Button>
        )}
      </div>
      {invoices.length === 0 ? (
        <p className="m-0 text-xs text-muted-foreground">Not invoiced yet.</p>
      ) : (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {invoices.map((i) => (
            <li key={i.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/50 px-2.5 py-1.5 text-ui">
              <button type="button" onClick={() => setDialog({ invoiceId: i.id })} className="cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 font-semibold tabular-nums text-primary hover:underline" title="Open this invoice">
                {i.number}
              </button>
              <InvoiceStatusPill status={i.status} overdue={i.overdue} />
              <span className="ml-auto whitespace-nowrap font-semibold tabular-nums">
                {formatMoney(i.totalCents)} <span className="text-2xs font-medium text-muted-foreground">{i.currency}</span>
              </span>
              <span className="flex items-center gap-1">
                {mayWrite && i.status === "unpaid" && (
                  <Button size="sm" variant="secondary" loading={busy === i.id} onClick={() => void markPaid(i)}>
                    <CheckCircle2 aria-hidden="true" /> Mark paid
                  </Button>
                )}
                <IconButton asChild label={`Download invoice ${i.number} as a PDF`} size="icon-sm" variant="secondary">
                  <a href={`/api/invoices/${i.id}/pdf?download=1`}>
                    <Download aria-hidden="true" />
                  </a>
                </IconButton>
                <Button size="sm" variant="secondary" onClick={() => setDialog({ invoiceId: i.id })}>
                  Open
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {dialog && <InvoiceDialog key={dialog.invoiceId ?? "new"} invoiceId={dialog.invoiceId} loadId={dialog.invoiceId ? undefined : load.id} canWrite={mayWrite} onClose={() => setDialog(null)} onChanged={() => void reload()} />}
    </section>
  );
}
