"use client";
import {
  canEditInvoice,
  formatMoney,
  formatTaxRate,
  INVOICE_CURRENCIES,
  INVOICE_LIMITS,
  INVOICE_TERMS,
  invoiceDueDate,
  invoiceProblems,
  invoiceTermsLabel,
  invoiceTotals,
  parseMoney,
  parseTaxRate,
  type InvoiceCurrency,
  type InvoiceLine,
  type InvoiceProblemField
} from "@rio-gps/core/invoices";
import { AlertTriangle, Ban, CheckCircle2, Download, Plus, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { DateField } from "@/components/app/date-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { InvoiceDetailDto, InvoiceDraftDto } from "@/lib/company-invoices";
import { InvoiceStatusPill } from "./invoice-status";

/** A row as typed: amounts stay text until saved, so "8,000" and "8000.5" both work. */
interface Row {
  key: number;
  description: string;
  reference: string;
  date: string;
  quantity: string;
  price: string;
}
interface Form {
  billToName: string;
  billToAddress: string;
  billToEmail: string;
  issueDate: string;
  dueDate: string;
  currency: InvoiceCurrency;
  taxLabel: string;
  taxRate: string;
  notes: string;
  rows: Row[];
}

let rowKey = 1;
const moneyText = (cents: number) => (cents ? (cents / 100).toFixed(2) : "");
const toRow = (l: InvoiceLine): Row => ({ key: rowKey++, description: l.description, reference: l.reference ?? "", date: l.date ?? "", quantity: String(l.quantity), price: moneyText(l.unitCents) });
const blankRow = (): Row => ({ key: rowKey++, description: "", reference: "", date: "", quantity: "1", price: "" });

function toLines(rows: Row[]): { lines: InvoiceLine[]; bad: string | null } {
  let bad: string | null = null;
  const lines = rows.map((r) => {
    const unitCents = r.price.trim() === "" ? 0 : parseMoney(r.price);
    const quantity = Number(r.quantity.trim() || "1");
    if (unitCents === null) bad = "Enter each amount in dollars and cents, like 1250.00";
    return { description: r.description.trim(), reference: r.reference.trim() || null, date: r.date || null, quantity: Number.isFinite(quantity) ? quantity : 0, unitCents: unitCents ?? 0 };
  });
  return { lines, bad };
}

/**
 * New invoice / an existing invoice, in one popup that fits a laptop screen (1366×768).
 * - `loadId`: a new invoice for that load (its customer and a first line are filled in).
 * - `invoiceId`: open one; it can be changed while unpaid, by someone allowed to.
 * The server works out the number and every amount again when it saves.
 */
export function InvoiceDialog({ invoiceId, loadId, canWrite, onClose, onChanged }: { invoiceId?: string | null; loadId?: string | null; canWrite: boolean; onClose: () => void; onChanged: (invoice: InvoiceDetailDto) => void }) {
  const [invoice, setInvoice] = useState<InvoiceDetailDto | null>(null);
  const [draft, setDraft] = useState<InvoiceDraftDto | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Partial<Record<InvoiceProblemField, string>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);

  useEffect(() => {
    let off = false;
    const fill = (d: { billToName: string; billToAddress: string | null; billToEmail: string | null; issueDate: string; dueDate: string | null; currency: InvoiceCurrency; taxLabel: string; taxRateMilli: number; lines: InvoiceLine[]; notes?: string | null }) =>
      setForm({ billToName: d.billToName, billToAddress: d.billToAddress ?? "", billToEmail: d.billToEmail ?? "", issueDate: d.issueDate, dueDate: d.dueDate ?? "", currency: d.currency, taxLabel: d.taxLabel, taxRate: d.taxRateMilli ? formatTaxRate(d.taxRateMilli).replace("%", "") : "", notes: d.notes ?? "", rows: d.lines.map(toRow) });
    (invoiceId
      ? api<{ invoice: InvoiceDetailDto }>(`/api/invoices/${invoiceId}`).then((r) => {
          if (off) return;
          setInvoice(r.invoice);
          fill(r.invoice);
        })
      : api<{ draft: InvoiceDraftDto }>(`/api/invoices/draft${loadId ? `?loadId=${loadId}` : ""}`).then((r) => {
          if (off) return;
          setDraft(r.draft);
          fill(r.draft);
        })
    ).catch((e) => !off && setLoadError(errorMessage(e)));
    return () => {
      off = true;
    };
  }, [invoiceId, loadId]);

  const editable = canWrite && (!invoice || canEditInvoice(invoice.status));
  const parsed = useMemo(() => (form ? toLines(form.rows) : { lines: [], bad: null }), [form]);
  const taxRateMilli = form ? parseTaxRate(form.taxRate) : 0;
  const totals = invoiceTotals(parsed.lines, taxRateMilli ?? 0);
  const from = invoice?.from ?? draft?.from;
  const number = invoice?.number ?? draft?.number ?? "";
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const setRow = (key: number, patch: Partial<Row>) => setForm((f) => (f ? { ...f, rows: f.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) } : f));
  const terms = form && form.issueDate ? INVOICE_TERMS.find((d) => invoiceDueDate(form.issueDate, d) === form.dueDate) : undefined;

  async function save() {
    if (!form) return;
    const found = invoiceProblems({ billToName: form.billToName, billToEmail: form.billToEmail, issueDate: form.issueDate, dueDate: form.dueDate || null, currency: form.currency, taxRateMilli: taxRateMilli ?? -1, lines: parsed.lines });
    if (parsed.bad) found.lines = parsed.bad;
    setProblems(found);
    if (Object.keys(found).length) return;
    setBusy("save");
    try {
      const json = { ...(invoice ? {} : { loadId: draft?.loadId ?? null }), billToName: form.billToName, billToAddress: form.billToAddress, billToEmail: form.billToEmail, issueDate: form.issueDate, dueDate: form.dueDate || null, currency: form.currency, taxLabel: form.taxLabel, taxRateMilli, lines: parsed.lines, notes: form.notes };
      const r = invoice ? await api<{ invoice: InvoiceDetailDto }>(`/api/invoices/${invoice.id}`, { method: "PUT", json }) : await api<{ invoice: InvoiceDetailDto }>("/api/invoices", { method: "POST", json });
      toast.success(invoice ? `Invoice ${r.invoice.number} saved` : `Invoice ${r.invoice.number} created`);
      onChanged(r.invoice);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function act(action: "pay" | "unpay" | "void") {
    if (!invoice) return;
    setBusy(action);
    try {
      const r = await api<{ invoice: InvoiceDetailDto }>(`/api/invoices/${invoice.id}/status`, { method: "POST", json: { action } });
      toast.success(action === "pay" ? `Invoice ${invoice.number} marked paid` : action === "unpay" ? `Invoice ${invoice.number} marked unpaid` : `Invoice ${invoice.number} voided`);
      setInvoice(r.invoice);
      onChanged(r.invoice);
      if (action !== "unpay") onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const title = invoice ? `Invoice ${invoice.number}` : "New invoice";
  const description = invoice ? (
    <span className="flex flex-wrap items-center gap-2">
      <InvoiceStatusPill status={invoice.status} overdue={invoice.overdue} />
      {invoice.loadReference && <span>For load {invoice.loadReference}</span>}
      {invoice.createdByName && <span>· Made by {invoice.createdByName}</span>}
    </span>
  ) : draft?.loadReference ? (
    `For load ${draft.loadReference}. It gets its number when you save.`
  ) : (
    "It gets its number when you save."
  );
  const firstProblem = Object.values(problems)[0];
  // Whether payment instructions will print: known for a new invoice, and for admins on a saved one.
  const hasPay = invoice ? ("paymentInstructions" in invoice ? !!invoice.paymentInstructions : null) : (draft?.hasPaymentInstructions ?? null);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" title={title} description={description}>
        {loadError && <p className="m-0 py-6 text-center text-sm text-danger">{loadError}</p>}
        {!form && !loadError && <Skeleton className="h-[420px]" />}
        {form && (
          <form
            className="grid gap-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {draft && draft.existing.length > 0 && (
              <p className="m-0 flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
                <AlertTriangle className="mt-px size-4 shrink-0" aria-hidden="true" />
                <span>
                  This load already has invoice {draft.existing.map((e) => e.number).join(", ")}. Saving makes another one.
                </span>
              </p>
            )}
            <fieldset disabled={!editable} className="m-0 grid min-w-0 gap-3 border-0 p-0">
              <div className="grid gap-3 md:grid-cols-2">
                {/* Bill to */}
                <div className="grid min-w-0 grid-cols-1 content-start gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="inv-name">Bill to</Label>
                    <Input id="inv-name" value={form.billToName} maxLength={INVOICE_LIMITS.name} placeholder="Customer or broker name" aria-invalid={!!problems.billToName} onChange={(e) => set({ billToName: e.target.value })} autoFocus={!invoice && !form.billToName} />
                  </div>
                  <Textarea aria-label="Bill-to address" value={form.billToAddress} maxLength={INVOICE_LIMITS.address} rows={2} placeholder={"Street or PO box\nCity, state / province, ZIP / postal code"} className="min-h-[58px] resize-none" onChange={(e) => set({ billToAddress: e.target.value })} />
                  <Input type="email" aria-label="Bill-to email" value={form.billToEmail} maxLength={INVOICE_LIMITS.email} placeholder="Email (optional)" aria-invalid={!!problems.billToEmail} onChange={(e) => set({ billToEmail: e.target.value })} />
                </div>
                {/* From + dates */}
                <div className="grid min-w-0 grid-cols-1 content-start gap-2">
                  <div className="flex min-h-[62px] items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
                    {draft?.from.logoUrl && (
                      // eslint-disable-next-line @next/next/no-img-element -- a private, signed-in file route
                      <img src={draft.from.logoUrl} alt="" className="h-10 max-w-[96px] shrink-0 rounded bg-white object-contain p-0.5" />
                    )}
                    <div className="min-w-0 flex-1 text-xs text-muted-foreground">
                      <b className="block truncate text-sm text-foreground">{from?.name}</b>
                      <span className="block truncate">{[from?.address?.split("\n").join(", "), from?.phone, from?.email].filter(Boolean).join(" · ") || "Add your address and phone in Settings → Company → Invoices"}</span>
                    </div>
                    <div className="shrink-0 text-right text-xs text-muted-foreground">
                      {invoice ? "Invoice no." : "Next no."}
                      <b className="block text-sm tabular-nums text-foreground">{number}</b>
                    </div>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)] gap-2">
                    <div className="grid min-w-0 gap-1">
                      <Label htmlFor="inv-date">Invoice date</Label>
                      <DateField id="inv-date" required value={form.issueDate} title="Invoice date" onChange={(e) => set({ issueDate: e.target.value, ...(terms !== undefined ? { dueDate: invoiceDueDate(e.target.value, terms) } : {}) })} />
                    </div>
                    <div className="grid min-w-0 gap-1">
                      <Label htmlFor="inv-terms">Terms</Label>
                      <Select id="inv-terms" value={terms ?? "custom"} onChange={(e) => e.target.value !== "custom" && set({ dueDate: invoiceDueDate(form.issueDate, Number(e.target.value)) })}>
                        {INVOICE_TERMS.map((d) => (
                          <option key={d} value={d}>
                            {invoiceTermsLabel(d)}
                          </option>
                        ))}
                        <option value="custom">Other date</option>
                      </Select>
                    </div>
                    <div className="grid min-w-0 gap-1">
                      <Label htmlFor="inv-due">Due date</Label>
                      <DateField id="inv-due" required value={form.dueDate} min={form.issueDate} title="Due date" aria-invalid={!!problems.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />
                    </div>
                  </div>
                </div>
              </div>

              {/* Lines */}
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="grid grid-cols-[minmax(0,1fr)_108px_150px_52px_96px_92px_28px] items-center gap-2 bg-primary-soft/70 px-2.5 py-1.5 text-2xs font-semibold uppercase tracking-wide text-primary">
                  <span>Description of service</span>
                  <span>Load / trip no.</span>
                  <span>Date</span>
                  <span className="text-right">Qty</span>
                  <span className="text-right">Price</span>
                  <span className="text-right">Amount</span>
                  <span />
                </div>
                <div className="max-h-[132px] overflow-y-auto">
                  {form.rows.map((r, i) => {
                    const line = parsed.lines[i]!;
                    return (
                      <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_108px_150px_52px_96px_92px_28px] items-center gap-2 border-t border-border px-2.5 py-1.5">
                        <Input aria-label={`Line ${i + 1} description`} className="h-8" value={r.description} maxLength={INVOICE_LIMITS.description} placeholder="Freight: Toronto, ON → Montréal, QC" onChange={(e) => setRow(r.key, { description: e.target.value })} />
                        <Input aria-label={`Line ${i + 1} load or trip number`} className="h-8" value={r.reference} maxLength={INVOICE_LIMITS.reference} onChange={(e) => setRow(r.key, { reference: e.target.value })} />
                        <DateField value={r.date} title="Service date" placeholder="Date" className="[&>button:first-child]:h-8" onChange={(e) => setRow(r.key, { date: e.target.value })} />
                        <Input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className="h-8 px-2 text-right tabular-nums" value={r.quantity} onChange={(e) => setRow(r.key, { quantity: e.target.value.replace(/[^\d.]/g, "") })} />
                        <Input aria-label={`Line ${i + 1} price`} inputMode="decimal" className="h-8 px-2 text-right tabular-nums" value={r.price} placeholder="0.00" autoFocus={!invoice && !!form.billToName && i === 0} onChange={(e) => setRow(r.key, { price: e.target.value.replace(/[^\d.,$]/g, "") })} onBlur={() => { const c = parseMoney(r.price); if (c !== null) setRow(r.key, { price: moneyText(c) }); }} />
                        <span className="truncate text-right text-sm font-medium tabular-nums">{formatMoney(Math.round(line.quantity * line.unitCents))}</span>
                        {editable && form.rows.length > 1 ? (
                          <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => set({ rows: form.rows.filter((x) => x.key !== r.key) })} className="grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-danger-soft hover:text-danger">
                            <Trash2 className="size-4" aria-hidden="true" />
                          </button>
                        ) : (
                          <span />
                        )}
                      </div>
                    );
                  })}
                </div>
                {editable && form.rows.length < INVOICE_LIMITS.lines && (
                  <button type="button" onClick={() => set({ rows: [...form.rows, blankRow()] })} className="flex w-full cursor-pointer items-center gap-1.5 border-0 border-t border-border bg-transparent px-3 py-1.5 text-sm font-semibold text-primary hover:bg-muted/50">
                    <Plus className="size-4" aria-hidden="true" /> Add a line
                  </button>
                )}
              </div>

              {/* Notes, tax and totals */}
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_300px]">
                <div className="grid min-w-0 grid-cols-1 content-start gap-2">
                  <div className="grid grid-cols-[110px_minmax(0,1fr)_110px] gap-2">
                    <div className="grid gap-1">
                      <Label htmlFor="inv-cur">Currency</Label>
                      <Select id="inv-cur" value={form.currency} onChange={(e) => set({ currency: e.target.value as InvoiceCurrency })}>
                        {INVOICE_CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="grid gap-1">
                      <Label htmlFor="inv-taxname">Tax name</Label>
                      <Input id="inv-taxname" value={form.taxLabel} maxLength={INVOICE_LIMITS.taxLabel} placeholder="Tax, HST, GST…" onChange={(e) => set({ taxLabel: e.target.value })} />
                    </div>
                    <div className="grid gap-1">
                      <Label htmlFor="inv-tax">Tax %</Label>
                      <Input id="inv-tax" inputMode="decimal" className="text-right tabular-nums" value={form.taxRate} placeholder="0" aria-invalid={taxRateMilli === null} onChange={(e) => set({ taxRate: e.target.value.replace(/[^\d.]/g, "") })} />
                    </div>
                  </div>
                  <Textarea aria-label="Notes" value={form.notes} maxLength={INVOICE_LIMITS.notes} rows={2} placeholder="Notes printed on the invoice (optional)" className="min-h-[52px] resize-none" onChange={(e) => set({ notes: e.target.value })} />
                </div>
                <dl className="m-0 grid content-start gap-1 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm" aria-live="polite">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Subtotal</dt>
                    <dd className="m-0 tabular-nums">{formatMoney(totals.subtotalCents)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="truncate text-muted-foreground">
                      {form.taxLabel.trim() || "Tax"}
                      {taxRateMilli ? ` (${formatTaxRate(taxRateMilli)})` : ""}
                    </dt>
                    <dd className="m-0 tabular-nums">{formatMoney(totals.taxCents)}</dd>
                  </div>
                  <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-border pt-2">
                    <dt className="font-semibold">Total amount due</dt>
                    <dd className="m-0 text-lg font-bold tabular-nums">
                      {formatMoney(totals.totalCents)} <span className="text-xs font-semibold text-muted-foreground">{form.currency}</span>
                    </dd>
                  </div>
                  {hasPay !== null && (
                    <p className={cn("m-0 mt-0.5 text-2xs", hasPay ? "text-muted-foreground" : "text-warning")}>
                      {hasPay ? "Your payment instructions are printed below the total." : "No payment instructions yet. A company admin adds them in Settings → Company → Invoices."}
                    </p>
                  )}
                </dl>
              </div>
            </fieldset>

            {firstProblem && (
              <p role="alert" className="m-0 text-sm text-danger">
                {firstProblem}
              </p>
            )}

            <DialogFooter className="mt-1 items-center">
              {invoice && (
                <div className="mr-auto flex flex-wrap items-center gap-2">
                  <Button asChild variant="secondary">
                    <a href={`/api/invoices/${invoice.id}/pdf?download=1`}>
                      <Download aria-hidden="true" /> Download PDF
                    </a>
                  </Button>
                  {canWrite && invoice.status === "unpaid" && (
                    <Button type="button" variant="ghost" className="text-danger" onClick={() => setVoiding(true)}>
                      <Ban aria-hidden="true" /> Void
                    </Button>
                  )}
                </div>
              )}
              <Button type="button" variant="secondary" onClick={onClose}>
                {editable ? "Cancel" : "Close"}
              </Button>
              {invoice && canWrite && invoice.status === "paid" && (
                <Button type="button" variant="secondary" loading={busy === "unpay"} onClick={() => void act("unpay")}>
                  <Undo2 aria-hidden="true" /> Mark unpaid
                </Button>
              )}
              {invoice && canWrite && invoice.status === "unpaid" && (
                <Button type="button" variant="secondary" loading={busy === "pay"} onClick={() => void act("pay")}>
                  <CheckCircle2 aria-hidden="true" /> Mark paid
                </Button>
              )}
              {editable && (
                <Button type="submit" loading={busy === "save"}>
                  {invoice ? "Save changes" : "Create invoice"}
                </Button>
              )}
            </DialogFooter>
          </form>
        )}
        {voiding && invoice && (
          <ConfirmDialog
            open
            onOpenChange={(o) => !o && setVoiding(false)}
            title={`Void invoice ${invoice.number}?`}
            description="It stays in your list as Void and its number is not used again. This can't be undone."
            confirmLabel="Void invoice"
            destructive
            onConfirm={async () => {
              await act("void");
              setVoiding(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
