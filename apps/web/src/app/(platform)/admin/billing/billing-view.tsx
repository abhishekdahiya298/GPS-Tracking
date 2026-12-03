"use client";
import { useState } from "react";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { INVOICE_STATUSES, type InvoiceDto, type InvoiceStatus } from "@/lib/schemas/invoice";
import { AlertTriangle, CardSim, DollarSign, Download, Layers, Package, Radio, TrendingUp } from "lucide-react";
import { Tile } from "@/app/(app)/dashboard/parts";
import { IconTitle } from "@/components/app/icon-title";
import { cn } from "@/lib/cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { money, monthLabel } from "@/lib/plan-format";
import type { UsageLine } from "@/lib/plans";
import { CUSTOMER_STATUS } from "../customers/_shared/status-meta";

/**
 * Everything needed to invoice a month: each customer's plan, trackers, loads (included and
 * extra) and the amount. Counts come from the usage ledger, so they don't change when a
 * customer deletes or cancels loads afterwards.
 */
export function BillingView({ month, months, current, lines, archived, trend, simCents, invoices = {} }: { month: string; months: string[]; current: boolean; lines: UsageLine[]; archived: number; trend: { month: string; totalCents: number }[]; simCents: Record<string, number>; invoices?: Record<string, InvoiceDto> }) {
  const router = useRouter();
  const sum = (f: (l: UsageLine) => number) => lines.reduce((a, l) => a + f(l), 0);
  const review = lines.filter((l) => l.longLoads > 0);
  const total = sum((l) => l.amounts.totalCents);
  const simTotal = lines.reduce((a, l) => a + (simCents[l.organizationId] ?? 0), 0);
  const byPlan = Object.entries(
    lines.reduce<Record<string, number>>((acc, l) => {
      const k = l.plan?.planName ?? "No plan";
      acc[k] = (acc[k] ?? 0) + l.amounts.totalCents;
      return acc;
    }, {})
  )
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  const maxPlan = Math.max(1, ...byPlan.map(([, v]) => v));
  const maxMonth = Math.max(1, ...trend.map((t) => t.totalCents));
  const prev = trend.length > 1 ? trend[trend.length - 2]!.totalCents : 0;
  const change = prev > 0 ? Math.round(((total - prev) / prev) * 100) : null;

  return (
    <>
      <PageHeader
        title="Usage & billing"
        description="What each customer used in a month and what to invoice. Months are calendar months in each customer's time zone."
        actions={
          <>
            <Select aria-label="Month" value={month} onChange={(e) => router.push(`/admin/billing?month=${e.target.value}`)} className="w-44">
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </Select>
            <Button variant="secondary" asChild>
              <a href={`/api/admin/billing?month=${month}`} download>
                <Download /> Download CSV
              </a>
            </Button>
          </>
        }
      />
      {current && (
        <div className="mb-4">
          <Alert tone="info">{monthLabel(month)} isn&apos;t over yet: these are the amounts so far. Invoice once the month has ended.</Alert>
        </div>
      )}
      <section aria-label="This month" className="stagger-in mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tile href="#statement" icon={DollarSign} look="moving" label="Billed this month" value={money(total)} hint={change === null ? "Before taxes" : `${change >= 0 ? "+" : ""}${change}% vs last month`} />
        <Tile href="/admin/sims" icon={CardSim} look="alert" label="SIM cost" value={money(simTotal)} hint="Active SIMs with customers" />
        <Tile href="#statement" icon={TrendingUp} look="teal" label="Margin" value={money(total - simTotal)} hint={total > 0 ? `${Math.round(((total - simTotal) / total) * 100)}% of billed` : "Nothing billed yet"} />
        <Tile href="#statement" icon={Radio} look="total" label="Billed trackers" value={sum((l) => (l.plan?.modules.includes("gps") ? l.trackers : 0))} hint={`${lines.filter((l) => l.amounts.totalCents > 0).length} paying customers`} />
        <Tile href="#statement" icon={Package} look="purple" label="Loads tracked" value={sum((l) => l.loadsUsed)} hint={`${sum((l) => l.extraLoads)} over allowance`} className="col-span-2 md:col-span-1" />
      </section>
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <IconTitle icon={Layers}>Revenue by plan</IconTitle>
            <span className="text-xs text-muted-foreground">{monthLabel(month)}</span>
          </CardHeader>
          <CardContent className="grid gap-3 pt-0">
            {byPlan.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">Nothing billed this month.</p>
            ) : (
              byPlan.map(([name, cents]) => (
                <div key={name} className="grid grid-cols-[minmax(0,120px)_1fr_auto] items-center gap-3 text-sm">
                  <span className="truncate text-muted-foreground">{name}</span>
                  <span className="h-3 overflow-hidden rounded-full bg-muted">
                    <span className="block h-full rounded-full bg-[linear-gradient(90deg,#3b6fe0,#12357f)]" style={{ width: `${(cents / maxPlan) * 100}%` }} />
                  </span>
                  <b className="tabular-nums">{money(cents)}</b>
                </div>
              ))
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <IconTitle icon={TrendingUp}>Last 6 months</IconTitle>
            <span className="text-xs text-muted-foreground">billed, before taxes</span>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="flex h-36 items-end gap-3" role="img" aria-label={`Billed per month: ${trend.map((t) => `${monthLabel(t.month)} ${money(t.totalCents)}`).join(", ")}`}>
              {trend.map((t, i) => (
                <div key={t.month} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                  <span className="text-[10.5px] font-semibold tabular-nums text-muted-foreground">{money(t.totalCents)}</span>
                  <div className={cn("w-full max-w-9 rounded-t-md", i === trend.length - 1 ? "bg-[linear-gradient(180deg,#22c55e,#15803d)]" : "bg-[linear-gradient(180deg,#3b6fe0,#12357f)]")} style={{ height: `${Math.max(4, (t.totalCents / maxMonth) * 96)}px` }} />
                  <span className="text-[11px] text-muted-foreground">{monthLabel(t.month).split(" ")[0]?.slice(0, 3)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
      {review.length > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title="Check before invoicing">
            {review.map((l) => l.customerName).join(", ")}: {review.length === 1 ? "has" : "have"} loads tracked for more than 14 days. A load usually lasts a few days; a long one may be several shipments under one load.
          </Alert>
        </div>
      )}
      <Card id="statement" className="scroll-mt-20 overflow-hidden">
        {lines.length > 0 && <InvoiceSummary lines={lines} invoices={invoices} />}
        {lines.length === 0 ? (
          <EmptyState title="No usage this month" description="Customers appear here once they have a plan, trackers or loads." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Customer</TH>
                <TH>Plan</TH>
                <TH className="text-right">Trackers</TH>
                <TH className="text-right">Loads</TH>
                <TH className="text-right">Extra loads</TH>
                <TH className="text-right">Amount</TH>
                <TH className="text-right">SIM cost</TH>
                <TH className="text-right">Margin</TH>
                <TH>Invoice</TH>
              </TR>
            </THead>
            <TBody>
              {lines.map((l) => (
                <TR key={l.organizationId}>
                  <TD>
                    <Link href={`/admin/customers/${l.organizationId}`} className="font-medium text-foreground no-underline hover:text-primary hover:underline">
                      {l.customerName}
                    </Link>
                    {l.customerStatus !== "active" && (
                      <StatusBadge tone={CUSTOMER_STATUS[l.customerStatus as keyof typeof CUSTOMER_STATUS]?.tone ?? "neutral"} label={CUSTOMER_STATUS[l.customerStatus as keyof typeof CUSTOMER_STATUS]?.label ?? l.customerStatus} className="ml-2" />
                    )}
                    {l.longLoads > 0 && (
                      <span className="mt-0.5 flex items-center gap-1 text-xs text-warning">
                        <AlertTriangle className="size-3" aria-hidden="true" /> {l.longLoads} long load{l.longLoads === 1 ? "" : "s"}
                      </span>
                    )}
                  </TD>
                  <TD className="text-sm">{l.plan?.planName ?? <span className="text-muted-foreground">No plan</span>}</TD>
                  <TD className="text-right tabular-nums">
                    {l.plan?.modules.includes("gps") ? (
                      <>
                        {l.trackers}
                        <div className="text-xs text-muted-foreground">× {money(l.plan.perTrackerCents)}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TD>
                  <TD className="text-right tabular-nums">
                    {l.plan?.modules.includes("loads") ? (
                      <>
                        {l.loadsUsed}
                        <div className="text-xs text-muted-foreground">{l.plan.includedLoads > 0 ? `of ${l.plan.includedLoads} included` : "pay per load"}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TD>
                  <TD className="text-right tabular-nums">
                    {l.extraLoads > 0 ? (
                      <>
                        {l.extraLoads}
                        <div className="text-xs text-muted-foreground">× {money(l.plan?.extraLoadCents ?? 0)}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </TD>
                  <TD className="text-right font-semibold tabular-nums">
                    {money(l.amounts.totalCents)}
                    {l.amounts.mapAddonsCents > 0 && <div className="text-xs font-normal text-muted-foreground">incl. {money(l.amounts.mapAddonsCents)} maps</div>}
                    {l.amounts.monthlyFeeCents > 0 && <div className="text-xs font-normal text-muted-foreground">incl. {money(l.amounts.monthlyFeeCents)} fee</div>}
                  </TD>
                  <TD className="text-right tabular-nums text-danger">{simCents[l.organizationId] ? `−${money(simCents[l.organizationId]!)}` : <span className="text-muted-foreground">—</span>}</TD>
                  <TD className="text-right font-semibold tabular-nums text-success">{money(l.amounts.totalCents - (simCents[l.organizationId] ?? 0))}</TD>
                  <TD>
                    <InvoiceCell line={l} month={month} invoice={invoices[l.organizationId]} />
                  </TD>
                </TR>
              ))}
              <TR className="bg-muted/50 font-semibold">
                <TD>Total · {lines.length} customers</TD>
                <TD />
                <TD className="text-right tabular-nums">{sum((l) => (l.plan?.modules.includes("gps") ? l.trackers : 0))}</TD>
                <TD className="text-right tabular-nums">{sum((l) => l.loadsUsed)}</TD>
                <TD className="text-right tabular-nums">{sum((l) => l.extraLoads)}</TD>
                <TD className="text-right tabular-nums">{money(total)}</TD>
                <TD className="text-right tabular-nums text-danger">{simTotal ? `−${money(simTotal)}` : "—"}</TD>
                <TD className="text-right tabular-nums text-success">{money(total - simTotal)}</TD>
                <TD />
              </TR>
            </TBody>
          </Table>
        )}
        {archived > 0 && (
          <p className="m-0 border-t border-border px-5 py-3 text-xs text-muted-foreground">
            {archived} archived customer{archived === 1 ? " isn't" : "s aren't"} shown: archived customers are never billed. Restore a customer to bill them again.
          </p>
        )}
      </Card>
    </>
  );
}

const INVOICE_LOOK: Record<InvoiceStatus, { label: string; cls: string }> = {
  draft: { label: "Not sent", cls: "bg-muted text-muted-foreground" },
  sent: { label: "Sent · unpaid", cls: "bg-warning-soft text-warning" },
  paid: { label: "Paid", cls: "bg-success-soft text-success" },
  void: { label: "Void", cls: "bg-muted text-muted-foreground line-through" }
};

function InvoiceSummary({ lines, invoices }: { lines: UsageLine[]; invoices: Record<string, InvoiceDto> }) {
  const billable = lines.filter((l) => l.amounts.totalCents > 0);
  const by = (st: InvoiceStatus) => billable.filter((l) => (invoices[l.organizationId]?.status ?? "draft") === st);
  const paid = by("paid");
  const sent = by("sent");
  const notSent = by("draft");
  const cents = (ls: UsageLine[]) => ls.reduce((a, l) => a + (invoices[l.organizationId]?.amountCents ?? l.amounts.totalCents), 0);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3 text-sm">
      <b className="mr-1">Invoices</b>
      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", INVOICE_LOOK.paid.cls)}>
        {paid.length} paid · {money(cents(paid))}
      </span>
      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", INVOICE_LOOK.sent.cls)}>
        {sent.length} sent, unpaid · {money(cents(sent))}
      </span>
      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", INVOICE_LOOK.draft.cls)}>
        {notSent.length} not sent · {money(cents(notSent))}
      </span>
    </div>
  );
}

function InvoiceCell({ line, month, invoice }: { line: UsageLine; month: string; invoice?: InvoiceDto }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const status = invoice?.status ?? "draft";
  if (line.amounts.totalCents === 0 && !invoice) return <span className="text-xs text-muted-foreground">Nothing to bill</span>;
  async function set(next: InvoiceStatus) {
    setBusy(true);
    try {
      await api("/api/admin/invoices", { method: "PUT", json: { organizationId: line.organizationId, period: month, status: next, amountCents: invoice && next !== "draft" ? invoice.amountCents : line.amounts.totalCents } });
      toast.success(`${line.customerName}: ${INVOICE_LOOK[next].label.toLowerCase()}`);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="grid gap-0.5">
      <Select aria-label={`Invoice for ${line.customerName}`} value={status} disabled={busy} onChange={(e) => void set(e.target.value as InvoiceStatus)} className={cn("h-8 w-[150px] rounded-full border-0 text-xs font-semibold", INVOICE_LOOK[status].cls)}>
        {INVOICE_STATUSES.map((st) => (
          <option key={st} value={st}>
            {INVOICE_LOOK[st].label}
          </option>
        ))}
      </Select>
      {invoice?.paidAt ? <span className="text-[11px] text-muted-foreground">Paid {new Date(invoice.paidAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span> : invoice?.sentAt ? <span className="text-[11px] text-muted-foreground">Sent {new Date(invoice.sentAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span> : null}
      {invoice && invoice.status !== "draft" && invoice.amountCents !== line.amounts.totalCents && <span className="text-[11px] text-warning">Invoiced {money(invoice.amountCents)}; usage now {money(line.amounts.totalCents)}</span>}
    </span>
  );
}
