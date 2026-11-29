"use client";
import { Check, Package, Sparkles, Truck } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { PlanAccessDto, PlanOffer } from "@/lib/entitlements";

const WHAT: Record<"carrier" | "broker", { who: string; items: string[]; grad: string; Icon: typeof Truck }> = {
  carrier: {
    who: "Carriers with their own trucks",
    items: ["Live map, GPS trackers and Cameras", "Drivers & loads, no limit on drivers or trucks", "Alerts, zones, reports and maintenance"],
    grad: "bg-[linear-gradient(135deg,#1849c6,#0a2463)]",
    Icon: Truck
  },
  broker: {
    who: "Brokers who follow loads on drivers' phones",
    items: ["Loads on drivers' phones, no hardware", "Live loads map and shipper links", "Paperwork: BOL, POD and photos"],
    grad: "bg-[linear-gradient(135deg,#0f766e,#115e59)]",
    Icon: Package
  }
};

/**
 * "Choose your plan" (A47): the paid plans, the company's own type first. Prices show only when
 * the platform turned them on for that plan ("Ask for price" otherwise). Choosing sends a request:
 * RIO GPS calls back and switches it on; no card is taken here.
 */
export function ChoosePlanDialog({ plan, onTalk, onClose }: { plan: PlanAccessDto; onTalk: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const trial = plan.trialEndsAt && Date.parse(plan.trialEndsAt) > Date.now();
  const days = plan.limits.historyDays;

  async function choose(o: PlanOffer) {
    setBusy(o.name);
    setError(null);
    try {
      await api("/api/upgrade-request", { method: "POST", json: { needs: ["plan_change"], plan: o.name, contactWay: "phone" } });
      setSent(o.name);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={sent ? "Request sent" : "Choose your plan"} description={sent ? undefined : trial ? `You're on the free trial of ${plan.planName}.` : `${plan.planName} now: everything keeps working${days ? `, history is ${days} days` : ""}.`} className="max-w-[760px]">
        {sent ? (
          <div className="grid gap-3 px-5 py-5 text-sm">
            <p className="m-0">
              Thanks. We&apos;ll call you to switch on <b>{sent}</b>, usually the same day.
            </p>
            <div className="flex justify-end">
              <Button onClick={onClose}>Done</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-3 px-5 py-4 sm:grid-cols-2">
              {plan.offers.map((o) => {
                const w = WHAT[o.menu === "broker" ? "broker" : "carrier"];
                const mine = o.menu === (plan.menu === "broker" ? "broker" : "carrier");
                return (
                  <section key={o.name} aria-label={o.name} className={cn("grid content-start gap-3 rounded-2xl border bg-background p-4", mine ? "border-2 border-primary" : "border-border")}>
                    <div className="flex items-center gap-2.5">
                      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl text-white", w.grad)} aria-hidden="true">
                        <w.Icon className="size-[18px]" />
                      </span>
                      <span className="min-w-0 flex-1 leading-tight">
                        <b className="block text-[16px] text-[#0a2463] dark:text-foreground">{o.name}</b>
                        <span className="block text-[12.5px] text-muted-foreground">{w.who}</span>
                      </span>
                      {o.current ? (
                        <span className="rounded-full bg-success-soft px-2 py-0.5 text-[10.5px] font-extrabold uppercase text-success">{trial ? "On trial" : "Your plan"}</span>
                      ) : mine ? (
                        <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10.5px] font-extrabold uppercase text-primary">Your type</span>
                      ) : null}
                    </div>
                    <div className="leading-tight">
                      <b className="block text-[22px] tracking-tight">{o.price ?? "Ask for price"}</b>
                      <span className="text-[12px] text-muted-foreground">{o.loadsNote ?? (o.price ? "Billed monthly" : "We'll send you a quote that fits your fleet")}</span>
                    </div>
                    <ul className="m-0 grid list-none gap-1.5 p-0 text-[13px]">
                      {[...w.items, o.historyDays ? `${o.historyDays} days of trip and load history` : null].filter(Boolean).map((i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                          {i}
                        </li>
                      ))}
                    </ul>
                    <Button disabled={(o.current && !trial) || busy !== null} loading={busy === o.name} onClick={() => choose(o)} variant={mine ? "primary" : "secondary"}>
                      {o.current && !trial ? "Your plan" : <><Sparkles /> {o.current ? `Keep ${o.name} after the trial` : `Choose ${o.name}`}</>}
                    </Button>
                  </section>
                );
              })}
            </div>
            {error && (
              <p role="alert" className="m-0 mx-5 mb-2 text-[12.5px] text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3 text-[12.5px] text-muted-foreground">
              <span className="min-w-0 flex-1">Choosing sends a request; we call you and switch it on. No card needed.</span>
              <button type="button" onClick={onTalk} className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-primary hover:underline">
                Talk to us first
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
