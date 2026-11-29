"use client";
import { FEATURE_LABEL, LIMIT_NOUN, type LimitKey } from "@rio-gps/core/plan-features";
import { ChevronDown, Crown, Lock, Sparkles } from "lucide-react";
import Link from "next/link";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/cn";
import { usePlan } from "./plan-ui";

/** Most wanted first. */
const ORDER = ["gps_trackers", "trip_history", "alerts", "reports", "zones", "maintenance", "shipper_links", "emailed_reports", "csv_export", "loads_map", "team", "mobile_app", "loads", "drivers", "vehicles", "live_map"];
const KEYS: Exclude<LimitKey, "historyDays" | "trackers">[] = ["vehicles", "drivers", "loadsPerMonth"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Top bar, plans with limits or locked features (Free Basic and other small plans): the plan's
 * name opens usage and what is locked; Upgrade opens the request form. Replaces the big "Your
 * plan" card that used to sit on the dashboard. Nothing shows on plans without limits or locks.
 */
export function PlanBadge() {
  const { plan, requestUpgrade } = usePlan();
  if (!plan || (plan.lockShown.length === 0 && Object.keys(plan.limits).length === 0)) return null;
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
              "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-bold",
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
                <span className="block text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Your plan</span>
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
                      <div className="flex items-baseline justify-between text-[12.5px]">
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
                <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Not in your plan</span>
                <div className="flex flex-wrap gap-1">
                  {locked.slice(0, 8).map((f) => (
                    <span key={f} className="inline-flex h-6 items-center gap-1 rounded-full bg-muted px-2 text-[11.5px] font-semibold text-muted-foreground">
                      <Lock className="size-3" aria-hidden="true" /> {FEATURE_LABEL[f]}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 border-t border-border p-3">
            <Link href="/settings/plan" className="inline-flex h-8 items-center justify-center rounded-md border border-border text-[13px] font-semibold text-foreground no-underline hover:bg-muted">
              Compare plans
            </Link>
            <button type="button" onClick={() => requestUpgrade()} className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md border-0 bg-[linear-gradient(135deg,#1849c6,#0a2463)] text-[13px] font-semibold text-white">
              <Sparkles className="size-3.5" aria-hidden="true" /> Upgrade
            </button>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" onClick={() => requestUpgrade()} className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border-0 bg-[linear-gradient(135deg,#f59e0b,#d97706)] px-3 text-[12.5px] font-bold text-white shadow-sm hover:brightness-105">
        <Sparkles className="size-3.5" aria-hidden="true" /> Upgrade
      </button>
    </div>
  );
}
