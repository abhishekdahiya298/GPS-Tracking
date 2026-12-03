"use client";
import { mapPrice, MAP_ITEM_LABEL, MAP_PROVIDER_LABEL, type CostLine, type UsageTotal } from "@rio-gps/core/map-usage";
import { DollarSign, Globe2, Map as MapIcon, Route, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Tile } from "@/app/(app)/dashboard/parts";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/states";
import { Alert } from "@/components/ui/alert";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { OrgUsage, PersonUsage } from "@/lib/map-usage";
import { money, monthLabel } from "@/lib/plan-format";

const n = (v: number) => v.toLocaleString("en-US");
const brief = (totals: UsageTotal[]) =>
  [...totals]
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((t) => `${MAP_ITEM_LABEL[t.item]} ${n(t.count)}`)
    .join(" · ");

/** Console → Map usage. */
export function MapUsageView({
  month,
  months,
  current,
  lines,
  orgs,
  charges,
  selected,
  keys
}: {
  month: string;
  months: string[];
  current: boolean;
  lines: CostLine[];
  orgs: OrgUsage[];
  charges: Record<string, { pkg: string; cents: number; /** Fullest monthly cap, 0..1+. */ capUse: number }>;
  selected: { id: string; name: string; people: PersonUsage[] } | null;
  keys: { here: boolean; google: boolean; googleBrowser: boolean };
}) {
  const router = useRouter();
  const bill = lines.reduce((t, l) => t + l.cents, 0);
  const sumBy = (p: string) => lines.filter((l) => l.provider === p).reduce((t, l) => t + l.count, 0);
  const charged = Object.values(charges).reduce((t, c) => t + c.cents, 0);
  const googleCustomers = Object.values(charges).filter((c) => c.pkg === "google").length;

  return (
    <>
      <PageHeader
        title="Map usage"
        description="Map and address lookups that cost RIO money or use a free allowance: by service, customer, person and driver. Months are UTC calendar months."
        actions={
          <Select aria-label="Month" value={month} onChange={(e) => router.push(`/admin/map-usage?month=${e.target.value}`)} className="w-44">
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </Select>
        }
      />
      {current && (
        <div className="mb-4">
          <Alert tone="info">{monthLabel(month)} isn&apos;t over yet. Counts reach this page within 5 minutes. Costs are estimates from the providers&apos; list prices; their own bills are the truth.</Alert>
        </div>
      )}
      <section aria-label="This month" className="stagger-in mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile href="#services" icon={DollarSign} look={bill > 0 ? "alert" : "moving"} label="Estimated provider bill" value={money(bill)} hint={bill > 0 ? "Over the free allowances" : "Inside the free allowances"} />
        <Tile href="#customers" icon={Users} look="teal" label="Charged to customers" value={money(charged)} hint="Map add-on prices this month" />
        <Tile href="#services" icon={Globe2} look="total" label="Google uses" value={n(sumBy("google"))} hint={`${googleCustomers} on the Google package${keys.google && keys.googleBrowser ? "" : " · keys not set"}`} />
        <Tile href="#services" icon={Route} look="total" label="Truck routes (HERE)" value={n(lines.filter((l) => l.item === "truck_route").reduce((t, l) => t + l.count, 0))} hint={keys.here ? "5,000 free a month" : "RIO_HERE_KEY not set"} />
      </section>

      <Card id="services" className="mb-4 scroll-mt-20">
        <CardHeader>
          <CardTitle>
            <MapIcon className="size-4" aria-hidden="true" /> By service
          </CardTitle>
        </CardHeader>
        {lines.length === 0 ? (
          <EmptyState title="Nothing counted this month" description="Lookups appear here once customers search addresses, open Google maps or plan truck routes." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Service</TH>
                <TH className="text-right">Used</TH>
                <TH>Free allowance</TH>
                <TH className="text-right">Over</TH>
                <TH className="text-right">Estimated cost</TH>
              </TR>
            </THead>
            <TBody>
              {lines.map((l) => {
                const price = mapPrice(l.provider, l.item);
                const free = Number.isFinite(price.freePerMonth) ? price.freePerMonth : null;
                const pct = free ? Math.min(100, Math.round((l.count / free) * 100)) : null;
                return (
                  <TR key={`${l.provider}.${l.item}`}>
                    <TD>
                      <b>{MAP_PROVIDER_LABEL[l.provider]}</b> · {MAP_ITEM_LABEL[l.item]}
                    </TD>
                    <TD className="text-right tabular-nums">{n(l.count)}</TD>
                    <TD>
                      {free !== null ? (
                        <span className="flex items-center gap-2">
                          <span className="h-1.5 w-28 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                            <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: pct! >= 100 ? "#b91c1c" : pct! >= 80 ? "#c2410c" : "#15803d" }} />
                          </span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {pct}% of {n(free)}
                          </span>
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">{price.freePerDay ? `${n(price.freePerDay)} a day` : "Free"}</span>
                      )}
                    </TD>
                    <TD className="text-right tabular-nums">{l.billable ? n(l.billable) : "—"}</TD>
                    <TD className="text-right font-semibold tabular-nums">{l.cents ? money(l.cents) : "$0.00"}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>

      <Card id="customers" className="mb-4 scroll-mt-20">
        <CardHeader>
          <CardTitle>
            <Users className="size-4" aria-hidden="true" /> By customer
          </CardTitle>
        </CardHeader>
        {orgs.length === 0 ? (
          <EmptyState title="No customer used paid map services" description="Standard maps (OpenFreeMap, Apple Maps, the Google Maps SDK in the app) are free and not counted." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Customer</TH>
                <TH>Most used</TH>
                <TH className="text-right">Uses</TH>
                <TH className="text-right">Share of provider bill</TH>
                <TH className="text-right">Charged</TH>
              </TR>
            </THead>
            <TBody>
              {orgs.map((o) => (
                <TR key={o.organizationId ?? "platform"}>
                  <TD>
                    {o.organizationId ? (
                      <Link href={`/admin/map-usage?month=${month}&org=${o.organizationId}#people`} className="font-semibold text-primary no-underline hover:underline">
                        {o.name}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">{o.name}</span>
                    )}
                    {o.organizationId && charges[o.organizationId]?.pkg === "google" && <span className="ml-2 rounded-full bg-info-soft px-2 py-0.5 text-xs font-semibold text-info">Google</span>}
                    {o.organizationId && (charges[o.organizationId]?.capUse ?? 0) >= 0.8 && (
                      <span className="ml-2 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">{(charges[o.organizationId]?.capUse ?? 0) >= 1 ? "Cap reached" : "Near cap"}</span>
                    )}
                  </TD>
                  <TD className="text-sm text-muted-foreground">{brief(o.totals)}</TD>
                  <TD className="text-right tabular-nums">{n(o.uses)}</TD>
                  <TD className="text-right tabular-nums">{money(o.costCents)}</TD>
                  <TD className="text-right font-semibold tabular-nums">
                    {o.organizationId && charges[o.organizationId] ? money(charges[o.organizationId]!.cents) : "—"}
                    {o.organizationId && (
                      <Link href={`/admin/customers/${o.organizationId}#maps`} className="ml-2 text-xs font-normal text-primary no-underline hover:underline">
                        Prices
                      </Link>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {selected && (
        <Card id="people" className="scroll-mt-20">
          <CardHeader>
            <CardTitle>
              <Users className="size-4" aria-hidden="true" /> {selected.name}: by person and driver
            </CardTitle>
          </CardHeader>
          {selected.people.length === 0 ? (
            <EmptyState title="Nothing counted" description="No map lookups for this customer in this month." />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Person</TH>
                  <TH>What</TH>
                  <TH className="text-right">Uses</TH>
                </TR>
              </THead>
              <TBody>
                {selected.people.map((p) => (
                  <TR key={`${p.userId ?? "-"}|${p.driverId ?? "-"}`}>
                    <TD className="font-semibold">{p.name}</TD>
                    <TD className="text-sm text-muted-foreground">{brief(p.totals)}</TD>
                    <TD className="text-right tabular-nums">{n(p.uses)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
