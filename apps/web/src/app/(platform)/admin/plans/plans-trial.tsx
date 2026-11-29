"use client";
import { LIMITS, type Feature } from "@rio-gps/core/plan-features";
import { Lock, Package, Save, Sparkles, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { SignupSettings, UpgradeContact } from "@/lib/entitlements";
import type { PlanDto } from "@/lib/plans";

/** Features worth switching per plan here; the full list stays in the Matrix tab. */
const ROW_FEATURES: { f: Feature; label: string }[] = [
  { f: "cameras", label: "Cameras" },
  { f: "gps_trackers", label: "GPS trackers" },
  { f: "alerts", label: "Alerts" },
  { f: "zones", label: "Zones" },
  { f: "reports", label: "Reports" },
  { f: "emailed_reports", label: "Emailed reports" },
  { f: "maintenance", label: "Maintenance" },
  { f: "shipper_links", label: "Shipper links" }
];

interface Draft {
  fee: string;
  showPrice: boolean;
  included: string;
  extra: string;
  history: string;
  vehicles: string;
  drivers: string;
  locked: Set<Feature>;
}

const draftOf = (p: PlanDto): Draft => ({
  fee: (p.monthlyFeeCents / 100).toString(),
  showPrice: p.showPrice,
  included: String(p.includedLoads),
  extra: (p.extraLoadCents / 100).toString(),
  history: p.limits.historyDays !== undefined ? String(p.limits.historyDays) : "",
  vehicles: p.limits.vehicles !== undefined ? String(p.limits.vehicles) : "",
  drivers: p.limits.drivers !== undefined ? String(p.limits.drivers) : "",
  locked: new Set(p.lockedFeatures)
});
const same = (a: Draft, b: Draft) => JSON.stringify({ ...a, locked: [...a.locked].sort() }) === JSON.stringify({ ...b, locked: [...b.locked].sort() });

/**
 * Plans & trial (A48): the free trial new companies get, and the numbers that matter for the two
 * plans for sale and their Free versions, in one table. Everything saves through the same APIs
 * as the Matrix tab and Sign-up & upgrades.
 */
export function PlansTrial({ plans, signup, contact }: { plans: PlanDto[]; signup: SignupSettings; contact: UpgradeContact }) {
  const router = useRouter();
  const cols = useMemo(() => plans.filter((p) => p.active && p.menu !== "full").sort((a, b) => Number(a.monthlyFeeCents === 0) - Number(b.monthlyFeeCents === 0)), [plans]);
  const paid = cols.filter((p) => p.monthlyFeeCents > 0 || p.perTrackerCents > 0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(cols.map((p) => [p.id, draftOf(p)])));
  const roleTrial = signup.roles.fleet.trialDays || signup.roles.broker.trialDays;
  const [trialOn, setTrialOn] = useState(roleTrial > 0);
  const [trialDays, setTrialDays] = useState(String(roleTrial || 30));
  const [remind, setRemind] = useState(String(signup.trialReminderDays));
  const [fleetPlan, setFleetPlan] = useState(signup.roles.fleet.planId ?? "");
  const [brokerPlan, setBrokerPlan] = useState(signup.roles.broker.planId ?? "");
  const [apply, setApply] = useState(true);
  const [busy, setBusy] = useState(false);

  const set = (id: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id]!, ...patch } }));
  const toggle = (id: string, f: Feature) =>
    setDrafts((d) => {
      const locked = new Set(d[id]!.locked);
      if (locked.has(f)) locked.delete(f);
      else locked.add(f);
      return { ...d, [id]: { ...d[id]!, locked } };
    });
  const changed = cols.filter((p) => !same(drafts[p.id]!, draftOf(p)));
  const trialChanged = trialOn !== roleTrial > 0 || (trialOn && Number(trialDays) !== roleTrial) || Number(remind) !== signup.trialReminderDays || fleetPlan !== (signup.roles.fleet.planId ?? "") || brokerPlan !== (signup.roles.broker.planId ?? "");
  const dirty = changed.length > 0 || trialChanged;

  async function save() {
    setBusy(true);
    try {
      for (const p of changed) {
        const d = drafts[p.id]!;
        const num = (v: string) => (v.trim() === "" ? "" : Number(v));
        await api(`/api/admin/plans/${p.id}`, {
          method: "PATCH",
          json: {
            name: p.name,
            active: p.active,
            modules: p.modules,
            monthlyFee: Number(d.fee) || 0,
            perTracker: p.perTrackerCents / 100,
            includedLoads: Number(d.included) || 0,
            extraLoad: Number(d.extra) || 0,
            lockedFeatures: [...d.locked],
            limits: { ...Object.fromEntries(LIMITS.map((k) => [k, p.limits[k] ?? ""])), historyDays: num(d.history), vehicles: num(d.vehicles), drivers: num(d.drivers) },
            visibility: p.visibility,
            priceNote: p.priceNote ?? "",
            showPrice: d.showPrice,
            applyToCustomers: apply
          }
        });
      }
      if (trialChanged) {
        const days = trialOn ? Math.max(1, Math.min(90, Number(trialDays) || 30)) : 0;
        const role = (planId: string, cur: SignupSettings["roles"]["fleet"]) => ({ ...cur, planId: planId || null, trialDays: days });
        await api("/api/admin/signup-settings", {
          method: "PUT",
          json: {
            signup: { ...signup, trialReminderDays: Math.max(0, Math.min(30, Number(remind) || 0)), roles: { ...signup.roles, fleet: role(fleetPlan, signup.roles.fleet), operator: role(fleetPlan, signup.roles.operator), broker: role(brokerPlan, signup.roles.broker) } },
            contact
          }
        });
      }
      toast.success("Plans and trial saved");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const num = (id: string, key: keyof Draft, suffix: string, opts: { placeholder?: string; w?: string; step?: string } = {}) => (
    <span className="inline-flex items-center gap-1.5">
      <Input aria-label={`${cols.find((p) => p.id === id)?.name} ${suffix}`} type="number" min={0} step={opts.step ?? "1"} inputMode="decimal" value={drafts[id]![key] as string} placeholder={opts.placeholder} onChange={(e) => set(id, { [key]: e.target.value })} className={cn("h-9 px-2 tabular-nums", opts.w ?? "w-[84px]")} />
      <span className="text-[12px] text-muted-foreground">{suffix}</span>
    </span>
  );

  return (
    <div className="grid gap-4">
      <Card className="grid gap-4 p-4 md:grid-cols-[minmax(0,1.3fr)_repeat(4,minmax(0,1fr))]">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#ffd166] text-[#0a2463]" aria-hidden="true">
            <Sparkles className="size-[18px]" />
          </span>
          <span className="min-w-0">
            <label className="flex cursor-pointer items-center gap-2 text-[15px] font-bold text-[#0a2463] dark:text-foreground">
              <input type="checkbox" checked={trialOn} onChange={(e) => setTrialOn(e.target.checked)} className="size-4 accent-primary" />
              Free trial for new companies
            </label>
            <span className="block text-[12.5px] text-muted-foreground">They get the paid plan of their type for free, then drop to its Free plan. Nothing is blocked.</span>
          </span>
        </div>
        <label className="grid content-start gap-1 text-[13px] font-semibold">
          Trial length
          <span className="inline-flex items-center gap-1.5">
            <Input type="number" min={1} max={90} value={trialDays} disabled={!trialOn} onChange={(e) => setTrialDays(e.target.value)} className="h-9 w-20" />
            <span className="text-[12px] font-normal text-muted-foreground">days</span>
          </span>
        </label>
        <label className="grid content-start gap-1 text-[13px] font-semibold">
          Remind before the end
          <span className="inline-flex items-center gap-1.5">
            <Input type="number" min={0} max={30} value={remind} disabled={!trialOn} onChange={(e) => setRemind(e.target.value)} className="h-9 w-20" />
            <span className="text-[12px] font-normal text-muted-foreground">days</span>
          </span>
        </label>
        <label className="grid content-start gap-1 text-[13px] font-semibold">
          Carriers start on
          <select value={fleetPlan} onChange={(e) => setFleetPlan(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            <option value="">The Fleet Free plan</option>
            {paid.filter((p) => p.menu === "carrier").map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid content-start gap-1 text-[13px] font-semibold">
          Brokers start on
          <select value={brokerPlan} onChange={(e) => setBrokerPlan(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            <option value="">The Broker Free plan</option>
            {paid.filter((p) => p.menu === "broker").map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </Card>

      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[900px] border-collapse text-sm">
          <thead>
            <tr className="bg-[#f2f6fc] dark:bg-muted/50">
              <th className="w-[230px] px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wider text-[#334a74] dark:text-muted-foreground">Setting</th>
              {cols.map((p) => {
                const free = p.monthlyFeeCents === 0 && p.perTrackerCents === 0;
                const Icon = free ? Lock : p.menu === "broker" ? Package : Truck;
                return (
                  <th key={p.id} className="px-3 py-2.5 text-left">
                    <span className="flex items-center gap-2">
                      <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg text-white", free ? "bg-[linear-gradient(135deg,#64748b,#334155)]" : p.menu === "broker" ? "bg-[linear-gradient(135deg,#0f766e,#115e59)]" : "bg-[linear-gradient(135deg,#1849c6,#0a2463)]")} aria-hidden="true">
                        <Icon className="size-4" />
                      </span>
                      <span className="leading-tight">
                        <b className="block text-[14px] text-[#0a2463] dark:text-foreground">{p.name}</b>
                        <span className="block text-[11.5px] font-normal text-muted-foreground">
                          {free ? "After the trial" : "For sale"} · {p.customers} {p.customers === 1 ? "company" : "companies"}
                        </span>
                      </span>
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            <Row label="Price a month" sub="Shown in Choose your plan">
              {cols.map((p) => (
                <td key={p.id} className="px-3 py-2">
                  {num(p.id, "fee", "$ / month", { step: "0.01" })}
                </td>
              ))}
            </Row>
            <Row label="Show price to customers" sub={'Off: "Ask for price"'}>
              {cols.map((p) => (
                <td key={p.id} className="px-3 py-2">
                  <input type="checkbox" aria-label={`Show ${p.name} price`} checked={drafts[p.id]!.showPrice} onChange={(e) => set(p.id, { showPrice: e.target.checked })} className="size-4 accent-primary" />
                </td>
              ))}
            </Row>
            <Row label="Loads included a month" sub="0 = no load allowance">
              {cols.map((p) => (
                <td key={p.id} className="px-3 py-2">
                  {num(p.id, "included", "loads")}
                </td>
              ))}
            </Row>
            <Row label="Price per extra load" sub="After the included loads; never blocks">
              {cols.map((p) => (
                <td key={p.id} className="px-3 py-2">
                  {num(p.id, "extra", "$", { step: "0.01" })}
                </td>
              ))}
            </Row>
            <Row label="Trip & load history" sub="Empty = no limit">
              {cols.map((p) => (
                <td key={p.id} className="px-3 py-2">
                  {num(p.id, "history", "days", { placeholder: "No limit" })}
                </td>
              ))}
            </Row>
            <Row label="Vehicles · drivers" sub="Empty = no limit (we don't stop adding)">
              {cols.map((p) => (
                <td key={p.id} className="px-3 py-2">
                  <span className="flex flex-wrap gap-2">
                    {num(p.id, "vehicles", "trucks", { placeholder: "∞", w: "w-[64px]" })}
                    {num(p.id, "drivers", "drivers", { placeholder: "∞", w: "w-[64px]" })}
                  </span>
                </td>
              ))}
            </Row>
            {ROW_FEATURES.map(({ f, label }) => (
              <Row key={f} label={label}>
                {cols.map((p) => {
                  const on = !drafts[p.id]!.locked.has(f);
                  return (
                    <td key={p.id} className="px-3 py-2">
                      <button
                        type="button"
                        aria-pressed={on}
                        aria-label={`${label} on ${p.name}`}
                        onClick={() => toggle(p.id, f)}
                        className={cn("inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[12px] font-bold", on ? "bg-success-soft text-success ring-1 ring-inset ring-success/30" : "bg-warning-soft text-warning ring-1 ring-inset ring-warning/30")}
                      >
                        {on ? "On" : <><Lock className="size-3" aria-hidden="true" /> Locked</>}
                      </button>
                    </td>
                  );
                })}
              </Row>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background/95 px-4 py-3 shadow-pop backdrop-blur">
        <label className="flex cursor-pointer items-center gap-2 text-[13px]">
          <input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} className="size-4 accent-primary" />
          Also update companies already on these plans
        </label>
        <span className="flex-1 text-[12.5px] text-muted-foreground">{dirty ? `${changed.length} plan${changed.length === 1 ? "" : "s"}${trialChanged ? " and the trial" : ""} changed` : "No changes"}</span>
        <Button onClick={save} loading={busy} disabled={!dirty}>
          <Save /> Save changes
        </Button>
      </div>
    </div>
  );
}

function Row({ label, sub, children }: { label: string; sub?: string; children: React.ReactNode }) {
  return (
    <tr className="border-t border-border">
      <td className="px-3 py-2">
        <b className="block text-[13px]">{label}</b>
        {sub && <span className="block text-[11.5px] text-muted-foreground">{sub}</span>}
      </td>
      {children}
    </tr>
  );
}
