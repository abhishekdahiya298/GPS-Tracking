"use client";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/app/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/client/api";
import type { PlanDto } from "@/lib/plans";
import { PLAN_MENU_LABEL, PLAN_MENUS, type Feature, type FeatureRule } from "@rio-gps/core/plan-features";
import { PlansCards } from "./plans-cards";
import { PlansMatrix } from "./plans-matrix";
import { PlansTrial } from "./plans-trial";
import type { SignupSettings, UpgradeContact } from "@/lib/entitlements";
import { FormDialog, type FieldSpec, type FormValues } from "../_shared/form-dialog";

const dollars = (cents: number) => (cents / 100).toFixed(2);

function planFields(p: PlanDto | null): FieldSpec[] {
  return [
    { name: "name", label: "Plan name", kind: "text", required: true, maxLength: 60, defaultValue: p?.name ?? "", placeholder: "e.g. Loads Pro" },
    { name: "gps", label: "GPS tracking", kind: "checkbox", defaultValue: p ? p.modules.includes("gps") : true, half: true, description: "Live map, vehicles, trackers, trips, zones, reports, maintenance." },
    { name: "loads", label: "Loads", kind: "checkbox", defaultValue: p ? p.modules.includes("loads") : true, half: true, description: "Broker loads tracked by the driver's phone (or the customer's own trucks when GPS is included)." },
    { name: "monthlyFee", label: "Monthly fee ($)", kind: "money", defaultValue: dollars(p?.monthlyFeeCents ?? 0), half: true },
    { name: "perTracker", label: "Per truck tracker per month ($)", kind: "money", defaultValue: dollars(p?.perTrackerCents ?? 0), half: true, description: "GPS plans." },
    { name: "perTrailer", label: "Per trailer tracker per month ($)", kind: "money", defaultValue: dollars(p?.perTrailerCents ?? 0), half: true, description: "Shown on the price list." },
    { name: "perDriver", label: "Per driver (phone only) per month ($)", kind: "money", defaultValue: dollars(p?.perDriverCents ?? 0), half: true, description: "Shown on the price list." },
    { name: "includedLoads", label: "Loads included per month", kind: "text", numeric: true, defaultValue: String(p?.includedLoads ?? 0), half: true, description: "0 = every load is billed." },
    { name: "extraLoad", label: "Price per extra load ($)", kind: "money", defaultValue: dollars(p?.extraLoadCents ?? 0), half: true },
    {
      name: "menu",
      label: "Side menu",
      kind: "select",
      defaultValue: p?.menu ?? "full",
      options: PLAN_MENUS.map((m) => ({ value: m, label: PLAN_MENU_LABEL[m] })),
      description: "Carrier: Drivers & loads is one item, no broker pages. Broker: load pages only, no vehicles or trackers. Full: both."
    },
    { name: "active", label: "Offered to new customers", kind: "checkbox", defaultValue: p?.active ?? true, half: true }
  ];
}

const body = (v: FormValues, p: PlanDto | null) => ({
  // Features, limits and visibility are edited in the matrix; the card dialog keeps them.
  lockedFeatures: p?.lockedFeatures ?? [],
  limits: p?.limits ?? {},
  visibility: p?.visibility ?? "offered",
  priceNote: p?.priceNote ?? "",
  name: v.name,
  modules: [v.gps && "gps", v.loads && "loads"].filter(Boolean),
  monthlyFee: v.monthlyFee || 0,
  perTracker: v.perTracker || 0,
  perTrailer: v.perTrailer || 0,
  perDriver: v.perDriver || 0,
  menu: v.menu || "full",
  includedLoads: v.includedLoads || 0,
  extraLoad: v.extraLoad || 0,
  active: Boolean(v.active)
});

export function PlansView({ plans, rules, signup, contact }: { plans: PlanDto[]; rules: Record<Feature, FeatureRule>; signup: SignupSettings; contact: UpgradeContact }) {
  const router = useRouter();
  const [editing, setEditing] = useState<PlanDto | "new" | null>(null);
  const [view, setView] = useState<"trial" | "matrix" | "cards">("trial");
  const current = editing === "new" ? null : editing;

  return (
    <>
      <PageHeader
        title="Plans"
        description="Two plans for sale, RIO Fleet (carriers) and RIO Broker, each with a Free version companies drop to after the free trial."
        actions={
          <div className="flex items-center gap-2">
            <div role="tablist" aria-label="View" className="inline-flex rounded-lg bg-muted p-0.5 ring-1 ring-border">
              {(["trial", "cards", "matrix"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={`h-8 cursor-pointer rounded-md border-0 px-3 text-sm font-semibold capitalize ${view === v ? "bg-background text-navy shadow-sm dark:text-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
                >
                  {v === "trial" ? "Plans & trial" : v}
                </button>
              ))}
            </div>
            <Button onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden="true" /> New plan
            </Button>
          </div>
        }
      />
      {view === "trial" ? (
        <PlansTrial plans={plans} signup={signup} contact={contact} />
      ) : view === "matrix" ? (
        <PlansMatrix plans={plans} rules={rules} />
      ) : (
        <PlansCards plans={plans} onEdit={(p) => setEditing(p)} />
      )}
      {editing && (
        <FormDialog
          title={current ? `Edit ${current.name}` : "New plan"}
          intro={
            current && current.customers > 0 ? (
              <Alert tone="info">
                {current.customers} {current.customers === 1 ? "customer is" : "customers are"} on this plan and keep their current price. To move them to the new price, change their plan on their customer page.
              </Alert>
            ) : undefined
          }
          fields={planFields(current)}
          wide
          confirmLabel={current ? "Save plan" : "Create plan"}
          onOpenChange={(o) => !o && setEditing(null)}
          onSubmit={async (v) => {
            if (current) await api(`/api/admin/plans/${current.id}`, { method: "PATCH", json: body(v, current) });
            else await api("/api/admin/plans", { method: "POST", json: body(v, null) });
            toast.success(current ? "Plan saved" : "Plan created");
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
