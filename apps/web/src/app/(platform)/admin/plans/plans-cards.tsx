"use client";
import { ink } from "@/lib/ink";
import { FEATURE_LABEL, LIMIT_LABEL, LIMITS, type PlanMenu } from "@rio-gps/core/plan-features";
import { Boxes, Layers, Package, Pencil, Truck, Users } from "lucide-react";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { money } from "@/lib/plan-format";
import type { PlanDto } from "@/lib/plans";

/** The three plan families (C20): the side menu a plan uses decides its family. */
export const FAMILY: Record<PlanMenu, { title: string; tag: string; color: string; Icon: typeof Truck }> = {
  carrier: { title: "RIO Fleet", tag: "Carriers · GPS + own drivers", color: "#0f766e", Icon: Truck },
  broker: { title: "RIO Broker", tag: "Brokers · loads with any carrier", color: "#6d28d9", Icon: Package },
  full: { title: "RIO Complete", tag: "Carrier + broker", color: "#15803d", Icon: Layers }
};

export const FAMILY_ORDER: PlanMenu[] = ["carrier", "broker", "full"];

const isFree = (p: PlanDto) => p.monthlyFeeCents === 0 && p.perTrackerCents === 0 && p.extraLoadCents === 0 && p.perTrailerCents === 0 && p.perDriverCents === 0;

function limitsLine(p: PlanDto): string {
  const parts = LIMITS.filter((k) => p.limits[k] !== undefined).map((k) => `${LIMIT_LABEL[k]}: ${p.limits[k]}`);
  return parts.length ? parts.join(" · ") : "No limits";
}

function prices(p: PlanDto): [string, string][] {
  if (isFree(p)) return [["Price", "Free"]];
  const rows: [string, string][] = [];
  if (p.monthlyFeeCents > 0) rows.push(["Monthly fee", money(p.monthlyFeeCents)]);
  if (p.modules.includes("gps")) {
    if (p.perTrackerCents > 0) rows.push(["Per truck tracker", money(p.perTrackerCents)]);
    if (p.perTrailerCents > 0) rows.push(["Per trailer tracker", money(p.perTrailerCents)]);
  }
  if (p.perDriverCents > 0) rows.push(["Per driver (phone)", money(p.perDriverCents)]);
  if (p.modules.includes("loads")) {
    if (p.includedLoads > 0) rows.push(["Loads included", p.includedLoads.toLocaleString("en-US")]);
    if (p.extraLoadCents > 0) rows.push([p.includedLoads > 0 ? "Extra load" : "Per load", money(p.extraLoadCents)]);
  }
  return rows;
}

/**
 * Plans as families (RIO Fleet, RIO Broker, older RIO Complete), each with its free and paid
 * versions. Prices here are internal: customers never see the numbers, only Free or Talk to us.
 */
export function PlansCards({ plans, onEdit }: { plans: PlanDto[]; onEdit: (p: PlanDto) => void }) {
  const offered = plans.filter((p) => p.active);
  const old = plans.filter((p) => !p.active);
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {FAMILY_ORDER.map((m) => {
            const f = FAMILY[m];
            const list = offered.filter((p) => p.menu === m);
            return (
              <section key={m} className="overflow-hidden rounded-2xl border border-border bg-card shadow-card" style={{ boxShadow: `inset 0 4px 0 ${f.color}` }}>
                <header className="flex items-center gap-3 px-4 pb-3 pt-5" style={{ background: `linear-gradient(120deg, ${f.color}14, transparent 70%)` }}>
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl text-white" style={{ background: `linear-gradient(150deg, ${f.color}cc, ${f.color})` }}>
                    <f.Icon className="size-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <b className="block text-lg" style={{ color: ink(f.color) }}>
                      {f.title}
                    </b>
                    <span className="block text-xs text-muted-foreground">{f.tag}</span>
                  </span>
                </header>
                <div className="grid gap-3 p-4 pt-1">
                  {list.length === 0 && <p className="m-0 text-sm text-muted-foreground">No plan uses this menu yet. Pick it in a plan&apos;s Side menu.</p>}
                  {list.map((p) => (
                    <article key={p.id} className="rounded-xl border border-border p-3">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <b className="text-[15px]">{p.name}</b>
                            {isFree(p) && <StatusBadge tone="neutral" label="Free version" />}
                            {p.visibility === "public" && <StatusBadge tone="success" label="Public sign-up" />}
                            {p.visibility === "hidden" && <StatusBadge tone="neutral" label="Console only" />}
                          </div>
                          <p className="m-0 mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                            <Users className="size-3.5" aria-hidden="true" /> {p.customers} customer{p.customers === 1 ? "" : "s"} · {limitsLine(p)}
                          </p>
                        </div>
                        <Button size="sm" variant="secondary" onClick={() => onEdit(p)}>
                          <Pencil className="size-3.5" /> Edit
                        </Button>
                      </div>
                      <dl className="m-0 mt-3 grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-xs">
                        {prices(p).map(([k, v]) => (
                          <div key={k} className="contents">
                            <dt className="text-muted-foreground">{k}</dt>
                            <dd className="m-0 text-right font-semibold tabular-nums">{v}</dd>
                          </div>
                        ))}
                      </dl>
                      {p.lockedFeatures.length > 0 && (
                        <p className="m-0 mt-2 text-xs text-muted-foreground">
                          <b className="text-foreground">Not included:</b> {p.lockedFeatures.map((x) => FEATURE_LABEL[x]).join(", ")}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
      </div>
      <p className="m-0 flex items-center gap-2 text-xs text-muted-foreground">
        <Boxes className="size-4" aria-hidden="true" /> Prices are for RIO only. Customers see &quot;Free&quot; or &quot;Talk to us&quot; and ask for an upgrade; you change their plan from their customer page.
      </p>
      {old.length > 0 && (
        <details className="rounded-xl border border-border bg-card px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold">Older plans, not offered ({old.length})</summary>
          <ul className="m-0 mt-2 grid list-none gap-2 p-0">
            {old.map((p) => (
              <li key={p.id} className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="text-xs text-muted-foreground">{p.customers} customer{p.customers === 1 ? "" : "s"}</span>
                <Button size="sm" variant="ghost" onClick={() => onEdit(p)}>
                  <Pencil className="size-3.5" /> Edit
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
