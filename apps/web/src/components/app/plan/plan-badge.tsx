"use client";
import { FEATURE_LABEL, LIMIT_NOUN, type LimitKey } from "@rio-gps/core/plan-features";
import { ChevronDown, Crown, Lock, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/cn";
import { usePlan } from "./plan-ui";

/** Most wanted first. */
const ORDER = ["gps_trackers", "trip_history", "alerts", "reports", "zones", "maintenance", "shipper_links", "emailed_reports", "csv_export", "loads_map", "team", "mobile_app", "loads", "drivers", "vehicles", "live_map"];
const KEYS: Exclude<LimitKey, "historyDays" | "trackers">[] = ["vehicles", "drivers", "loadsPerMonth"];

/** The free trial now: days left and whether the reminder period has started. Null when none. */
export function useTrial(): { days: number; soon: boolean; endsAt: string } | null {
  const { plan } = usePlan();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => setNow(Date.now()), []);
  if (!plan?.trialEndsAt || now === null) return null;
  const left = Date.parse(plan.trialEndsAt) - now;
  if (left <= 0) return null;
  const days = Math.max(1, Math.ceil(left / 86_400_000));
  return { days, soon: days <= plan.trialReminderDays, endsAt: plan.trialEndsAt };
}

const BANNER_KEY = "rio.trial.banner";

/** Last days of the trial (A47): one line on every page; "Remind me later" hides it for a day. */
export function TrialBanner() {
  const { plan, requestUpgrade } = usePlan();
  const trial = useTrial();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(Number(localStorage.getItem(BANNER_KEY) ?? 0) > Date.now());
    } catch {
      setHidden(false);
    }
  }, []);
  if (!plan || !trial?.soon || hidden) return null;
  const end = new Date(trial.endsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[#f5d58a] bg-[linear-gradient(90deg,#fff6db,#fffbea)] px-4 py-2 text-ui text-[#5b3d00] dark:border-warning/30 dark:bg-warning-soft dark:text-warning sm:px-6">
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-[#ffd166] text-navy" aria-hidden="true">
        <Sparkles className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <b>Your free trial ends on {end}.</b> Nothing stops after that: your account moves to the Free plan, with a shorter history. Choose a plan to keep everything.
      </span>
      <button type="button" onClick={() => requestUpgrade()} className="inline-flex h-8 cursor-pointer items-center rounded-lg border-0 bg-navy-2 px-3 text-ui font-bold text-white">
        Choose a plan
      </button>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.setItem(BANNER_KEY, String(Date.now() + 86_400_000));
          } catch {
            // storage is optional
          }
          setHidden(true);
        }}
        className="h-8 cursor-pointer border-0 bg-transparent px-1 text-ui font-semibold text-current"
      >
        Remind me later
      </button>
    </div>
  );
}

/** The card at the bottom of the side menu (A46): trial days left, or the Free plan with Upgrade. */
/** Whether the side menu shows the trial / Free plan card (then the footer drops its plan pill). */
export function useMenuPlanCard(): boolean {
  const { plan } = usePlan();
  const trial = useTrial();
  if (!plan) return false;
  // Early in a free trial nothing is sold: the card appears in the last days (Console → Sign-up → reminder days).
  if (trial) return trial.soon;
  return plan.canUpgrade && !plan.offers.some((o) => o.current) && plan.offers.length > 0;
}

export function MenuPlanCard({ light = false }: { light?: boolean }) {
  const { plan, requestUpgrade } = usePlan();
  const trial = useTrial();
  if (!plan) return null;
  const box = light ? "border-[#e3e8f2] bg-white text-navy dark:border-border dark:bg-white/[0.04] dark:text-foreground" : "border-white/20 bg-white/[0.08] text-white";
  if (trial && !trial.soon) return null;
  if (trial) {
    const total = 30;
    const pct = Math.min(100, Math.max(4, ((total - trial.days) / total) * 100));
    return (
      <div className={cn("relative mx-3 mt-2 grid gap-1.5 rounded-xl border px-3 py-2.5", box)}>
        <div className="flex items-center gap-2 text-ui">
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-[#ffd166] text-navy" aria-hidden="true">
            <Sparkles className="size-3.5" />
          </span>
          <b>Free trial</b>
          <span className={cn("ml-auto text-[12px] font-bold", trial.soon ? (light ? "text-danger" : "text-[#ff8a8a]") : light ? "text-[#b45309]" : "text-[#ffd166]")}>{trial.days} {trial.days === 1 ? "day" : "days"} left</span>
        </div>
        <div className={cn("h-1.5 overflow-hidden rounded-full", light ? "bg-[#eef2f8]" : "bg-white/15")} aria-hidden="true">
          <div className="h-full rounded-full bg-[linear-gradient(90deg,#ffd166,#ff9f43)]" style={{ width: `${pct}%` }} />
        </div>
        <button type="button" onClick={() => requestUpgrade()} className={cn("mt-0.5 h-8 cursor-pointer rounded-lg border-0 text-ui font-bold", light ? "bg-navy-2 text-white" : "bg-white text-navy hover:bg-[#e8effd]")}>
          See plans
        </button>
      </div>
    );
  }
  if (!plan.canUpgrade || plan.offers.some((o) => o.current) || plan.offers.length === 0) return null;
  const days = plan.limits.historyDays;
  return (
    <div className={cn("relative mx-3 mt-2 grid gap-1.5 rounded-xl border px-3 py-2.5", box)}>
      <div className="flex items-center gap-2 text-ui">
        <span className={cn("grid size-6 shrink-0 place-items-center rounded-md", light ? "bg-[#eef2f8]" : "bg-white/20")} aria-hidden="true">
          <Lock className="size-3.5" />
        </span>
        <b className="min-w-0 truncate">{plan.planName}</b>
        {days ? <span className="ml-auto whitespace-nowrap text-2xs opacity-75">{days}-day history</span> : null}
      </div>
      <button type="button" onClick={() => requestUpgrade()} className="mt-0.5 inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 bg-[linear-gradient(135deg,#f59e0b,#d97706)] text-ui font-bold text-white">
        <Sparkles className="size-3.5" aria-hidden="true" /> Upgrade
      </button>
    </div>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Top bar, plans with limits or locked features (Free Basic and other small plans): the plan's
 * name opens usage and what is locked; Upgrade opens the request form. Replaces the big "Your
 * plan" card that used to sit on the dashboard. Nothing shows on plans without limits or locks.
 */
export function PlanBadge() {
  const { plan, requestUpgrade } = usePlan();
  const trial = useTrial();
  if (!plan) return null;
  // Free trial (A47): new customers see no plan or upgrade prompts; in the last days (reminder days,
  // set in Console → Sign-up) the days left show in red with "Choose a plan".
  if (trial && !trial.soon) return null;
  if (trial) {
    return (
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => requestUpgrade()}
          className={cn(
            "inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-ui font-bold",
            trial.soon ? "border-danger/35 bg-danger-soft text-danger" : "border-[#f5d58a] bg-[#fff6db] text-[#8a5a00] dark:border-warning/40 dark:bg-warning-soft dark:text-warning"
          )}
          title={`${plan.planName} free trial until ${new Date(trial.endsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}
        >
          <span aria-hidden="true" className={cn("size-2 rounded-full", trial.soon ? "bg-danger" : "bg-[#f59e0b]")} />
          <span className="hidden sm:inline">{trial.soon ? `Trial ends in ${trial.days} ${trial.days === 1 ? "day" : "days"}` : `Free trial · ${trial.days} days left`}</span>
          <span className="sm:hidden">{trial.days}d left</span>
        </button>
        <button type="button" onClick={() => requestUpgrade()} className="hidden h-8 cursor-pointer items-center rounded-full border border-primary/25 bg-primary-soft px-3 text-ui font-bold text-primary md:inline-flex">
          {trial.soon ? "Choose a plan" : "See plans"}
        </button>
      </div>
    );
  }
  // Paid plans get no badge; free ones (or any with locks or limits) show it with Upgrade.
  // The top plan (nothing higher to move to) never shows upsell.
  if (!plan.canUpgrade || plan.offers.some((o) => o.current)) return null;
  if (plan.lockShown.length === 0 && Object.keys(plan.limits).length === 0) return null;
  const keys = KEYS.filter((k) => plan.limits[k] !== undefined);
  const full = keys.find((k) => plan.usage[k] >= plan.limits[k]!);
  const locked = [...plan.lockShown].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return (
    <div className="flex items-center gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(
              "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-ui font-bold",
              full ? "border-warning/40 bg-warning-soft text-warning" : "border-primary/25 bg-primary-soft text-primary"
            )}
            aria-label={`Your plan: ${plan.planName}. Show usage`}
          >
            <Crown className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden max-w-[140px] truncate sm:inline">{plan.planName}</span>
            {full && <span className="hidden whitespace-nowrap font-semibold md:inline">· {LIMIT_NOUN[full]} full</span>}
            <ChevronDown className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80 p-0">
          <div className="grid gap-3 p-3">
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-lg bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white">
                <Crown className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-2xs font-bold uppercase tracking-wide text-muted-foreground">Your plan</span>
                <b className="block truncate text-sm">{plan.planName}</b>
              </span>
            </div>
            {keys.length > 0 && (
              <div className="grid gap-2">
                {keys.map((k) => {
                  const max = plan.limits[k]!;
                  const used = plan.usage[k];
                  return (
                    <div key={k} className="grid gap-1">
                      <div className="flex items-baseline justify-between text-ui">
                        <span>{cap(LIMIT_NOUN[k])}</span>
                        <span className="tabular-nums">
                          <b>{used}</b> of {max}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div className={cn("h-full rounded-full", used >= max ? "bg-warning" : "bg-primary")} style={{ width: `${max > 0 ? Math.min(100, (used / max) * 100) : 100}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {locked.length > 0 && (
              <div className="grid gap-1">
                <span className="text-2xs font-bold uppercase tracking-wide text-muted-foreground">Not in your plan</span>
                <div className="flex flex-wrap gap-1">
                  {locked.slice(0, 8).map((f) => (
                    <span key={f} className="inline-flex h-6 items-center gap-1 rounded-full bg-muted px-2 text-2xs font-semibold text-muted-foreground">
                      <Lock className="size-3" aria-hidden="true" /> {FEATURE_LABEL[f]}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 border-t border-border p-3">
            <Link href="/settings/plan" className="inline-flex h-8 items-center justify-center rounded-md border border-border text-ui font-semibold text-foreground no-underline hover:bg-muted">
              Compare plans
            </Link>
            <button type="button" onClick={() => requestUpgrade()} className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md border-0 bg-[linear-gradient(135deg,#1849c6,#0a2463)] text-ui font-semibold text-white">
              <Sparkles className="size-3.5" aria-hidden="true" /> Upgrade
            </button>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" onClick={() => requestUpgrade()} aria-label="Upgrade" className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border-0 bg-[linear-gradient(135deg,#f59e0b,#d97706)] px-2 text-ui font-bold text-white shadow-sm hover:brightness-105 sm:px-3">
        <Sparkles className="size-3.5" aria-hidden="true" /> <span className="hidden sm:inline">Upgrade</span>
      </button>
    </div>
  );
}
