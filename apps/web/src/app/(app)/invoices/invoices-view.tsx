"use client";
import { formatMoney } from "@rio-gps/core/invoices";
import { AlertTriangle, Ban, CheckCircle2, CircleDollarSign, Download, Eye, Layers, Plus, ReceiptText, Settings2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DateField, fmtDay } from "@/components/app/date-field";
import { FilterTiles } from "@/components/app/list-kit";
import { PageHeader } from "@/components/app/page-header";
import { SearchInput } from "@/components/app/search-input";
import { EmptyState } from "@/components/app/states";
import { Button, IconButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { InvoiceDto, InvoiceListDto, InvoiceListFilter } from "@/lib/company-invoices";
import { InvoiceDialog } from "./invoice-dialog";
import { InvoiceStatusPill } from "./invoice-status";

/**
 * Invoices: what is owed at the top, then every invoice with its status. Opening, creating and
 * marking paid all happen in place (popups), so nobody loses their spot in the list.
 * ?new=1 opens a blank invoice, ?new=<load id> one for that load, ?open=<invoice id> an existing one.
 */
export function InvoicesView({ initial, canManageSettings }: { initial: InvoiceListDto; canManageSettings: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [data, setData] = useState(initial);
  const [filter, setFilter] = useState<InvoiceListFilter>("all");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const asked = params.get("new");
  const [dialog, setDialog] = useState<{ invoiceId?: string; loadId?: string } | null>(() => (params.get("open") ? { invoiceId: params.get("open")! } : asked && initial.canWrite ? (asked === "1" ? {} : { loadId: asked }) : null));
  const { canWrite, summary } = data;

  const first = useRef(true);
  const reload = useCallback(async () => {
    try {
      const sp = new URLSearchParams({ filter });
      if (q) sp.set("q", q);
      if (from) sp.set("from", from);
      if (to) sp.set("to", to);
      setData(await api<InvoiceListDto>(`/api/invoices?${sp}`));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }, [filter, q, from, to]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void reload();
  }, [reload]);

  const closeDialog = () => {
    setDialog(null);
    if (params.get("new") || params.get("open")) router.replace("/invoices", { scroll: false });
  };
  async function act(i: InvoiceDto, action: "pay" | "unpay") {
    setBusy(i.id);
    try {
      await api(`/api/invoices/${i.id}/status`, { method: "POST", json: { action } });
      toast.success(action === "pay" ? `Invoice ${i.number} marked paid` : `Invoice ${i.number} marked unpaid`);
      await reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const newButton = canWrite && (
    <Button onClick={() => setDialog({})}>
      <Plus aria-hidden="true" /> New invoice
    </Button>
  );
  const filtered = filter !== "all" || !!q || !!from || !!to;

  return (
    <>
      <PageHeader
        icon={ReceiptText}
        title="Invoices"
        description="Bill your customers for the loads you moved, and keep track of what is paid."
        actions={
          <>
            {canManageSettings && (
              <Button asChild variant="secondary">
                <Link href="/settings/organization?s=invoices">
                  <Settings2 aria-hidden="true" /> Invoice settings
                </Link>
              </Button>
            )}
            {newButton}
          </>
        }
      />

      {summary.counts.all === 0 ? (
        <Card>
          <EmptyState
            icon={ReceiptText}
            title="No invoices yet"
            description={canWrite ? "Make your first invoice here, or open a delivered load and choose Create invoice: the customer, load number and route are filled in for you." : "Invoices your team makes will show here."}
            action={newButton}
          />
        </Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <FilterTiles<InvoiceListFilter>
              className="mb-0"
              label="Filter by status"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All", count: summary.counts.all, icon: Layers, color: "#133a8f" },
                { value: "unpaid", label: "Unpaid", count: summary.counts.unpaid, icon: CircleDollarSign, color: "#0369a1" },
                { value: "overdue", label: "Overdue", count: summary.counts.overdue, icon: AlertTriangle, color: "#b91c1c" },
                { value: "paid", label: "Paid", count: summary.counts.paid, icon: CheckCircle2, color: "#15803d" },
                { value: "void", label: "Void", count: summary.counts.void, icon: Ban, color: "#64748b" }
              ]}
              keep={4}
            />
            <div className="ml-auto flex h-11 items-center gap-3 rounded-xl border border-border bg-background px-3.5 shadow-card">
              <span className="text-ui font-medium text-muted-foreground">Unpaid total</span>
              {summary.unpaid.length === 0 ? (
                <b className="text-base tabular-nums">$0.00</b>
              ) : (
                summary.unpaid.map((u) => (
                  <b key={u.currency} className="text-base tabular-nums">
                    {formatMoney(u.cents)} <span className="text-2xs font-semibold text-muted-foreground">{u.currency}</span>
                  </b>
                ))
              )}
              {summary.counts.overdue > 0 && <span className="text-ui font-semibold text-danger">· {summary.counts.overdue} overdue</span>}
            </div>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Search number, customer or load…" label="Search invoices" className="sm:w-80" />
            <span className="ml-auto text-ui text-muted-foreground">Invoice date</span>
            <DateField value={from} max={to || undefined} placeholder="From" title="From this invoice date" className="w-40" onChange={(e) => setFrom(e.target.value)} />
            <DateField value={to} min={from || undefined} placeholder="To" title="To this invoice date" className="w-40" onChange={(e) => setTo(e.target.value)} />
          </div>
          <Card className="overflow-hidden">
            {data.invoices.length === 0 ? (
              <EmptyState title={filtered ? "Nothing matches these filters" : "No invoices yet"} />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Invoice</TH>
                    <TH>Customer</TH>
                    <TH>Load</TH>
                    <TH>Invoice date</TH>
                    <TH>Due date</TH>
                    <TH className="text-right">Total</TH>
                    <TH>Status</TH>
                    <TH className="w-px text-right">Actions</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.invoices.map((i) => (
                    <TR key={i.id} className={cn(i.status === "void" && "text-muted-foreground")}>
                      <TD>
                        <button type="button" onClick={() => setDialog({ invoiceId: i.id })} className={cn("cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 font-semibold tabular-nums text-primary hover:underline", i.status === "void" && "line-through")}>
                          {i.number}
                        </button>
                      </TD>
                      <TD className="max-w-[260px]">
                        <span className="block truncate font-medium" title={i.billToName}>
                          {i.billToName}
                        </span>
                      </TD>
                      <TD className="max-w-[160px]">
                        {i.loadId ? (
                          <Link href={`/loads/${i.loadId}`} className="block truncate text-primary no-underline hover:underline">
                            {i.loadReference}
                          </Link>
                        ) : (
                          <span className="block truncate text-muted-foreground">{i.loadReference ?? "–"}</span>
                        )}
                      </TD>
                      <TD className="whitespace-nowrap tabular-nums">{fmtDay(i.issueDate)}</TD>
                      <TD className={cn("whitespace-nowrap tabular-nums", i.overdue && "font-semibold text-danger")}>{i.dueDate ? fmtDay(i.dueDate) : "–"}</TD>
                      <TD className="whitespace-nowrap text-right font-semibold tabular-nums">
                        {formatMoney(i.totalCents)} <span className="text-2xs font-medium text-muted-foreground">{i.currency}</span>
                      </TD>
                      <TD>
                        <InvoiceStatusPill status={i.status} overdue={i.overdue} />
                      </TD>
                      <TD className="text-right">
                        <span className="inline-flex items-center justify-end gap-1.5">
                          {canWrite && i.status === "unpaid" && (
                            <Button size="sm" variant="secondary" loading={busy === i.id} onClick={() => void act(i, "pay")}>
                              <CheckCircle2 aria-hidden="true" /> Mark paid
                            </Button>
                          )}
                          {canWrite && i.status === "paid" && (
                            <Button size="sm" variant="ghost" loading={busy === i.id} onClick={() => void act(i, "unpay")}>
                              <Undo2 aria-hidden="true" /> Mark unpaid
                            </Button>
                          )}
                          <IconButton asChild label={`Download invoice ${i.number} as a PDF`} size="icon-sm" variant="secondary">
                            <a href={`/api/invoices/${i.id}/pdf?download=1`}>
                              <Download aria-hidden="true" />
                            </a>
                          </IconButton>
                          <IconButton label={`Open invoice ${i.number}`} size="icon-sm" variant="secondary" onClick={() => setDialog({ invoiceId: i.id })}>
                            <Eye aria-hidden="true" />
                          </IconButton>
                        </span>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
          {data.invoices.length >= 500 && <p className="m-0 mt-2 text-xs text-muted-foreground">Showing the newest 500. Search or pick dates to find older invoices.</p>}
        </>
      )}

      {dialog && <InvoiceDialog key={dialog.invoiceId ?? dialog.loadId ?? "new"} invoiceId={dialog.invoiceId} loadId={dialog.loadId} canWrite={canWrite} onClose={closeDialog} onChanged={() => void reload()} />}
    </>
  );
}
