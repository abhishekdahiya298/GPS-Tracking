"use client";
import {
  DEFAULT_MENU_LAYOUT,
  FEATURE_GROUPS,
  FEATURE_LABEL,
  LIMIT_LABEL,
  LIMITS,
  MENU_ITEM_ALWAYS,
  MENU_ITEM_FEATURE,
  MENU_ITEM_LABEL,
  MENU_ITEM_NOTE,
  MENU_ITEMS,
  PLAN_MENU_LABEL,
  PLAN_MENUS,
  type Feature,
  type FeatureRule,
  type LimitKey,
  type MenuItemKey,
  type MenuLayout,
  type MenuPlace,
  type PlanLimits,
  type PlanMenu
} from "@rio-gps/core/plan-features";
import { Check, ChevronDown, ChevronRight, Lock, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { PlanDto, PlanVisibility } from "@/lib/plans";
import { FAMILY, FAMILY_ORDER } from "./plans-cards";

type Draft = { locked: Set<Feature>; limits: PlanLimits; visibility: PlanVisibility; priceNote: string; menu: PlanMenu; layout: MenuLayout };
type Tab = "features" | "menu" | "limits";
const VIS_LABEL: Record<PlanVisibility, string> = { public: "Public sign-up", offered: "Offered", hidden: "Console only" };
const PLACE_LABEL: Record<MenuPlace, string> = { top: "Top", more: "More", off: "Off" };

const toDraft = (p: PlanDto): Draft => ({ locked: new Set(p.lockedFeatures), limits: { ...p.limits }, visibility: p.visibility, priceNote: p.priceNote ?? "", menu: p.menu, layout: { ...p.menuLayout } });
const sameLayout = (a: MenuLayout, b: MenuLayout) => MENU_ITEMS.every((k) => a[k] === b[k]);
const same = (a: Draft, b: Draft) =>
  a.visibility === b.visibility &&
  a.menu === b.menu &&
  a.priceNote === b.priceNote &&
  sameLayout(a.layout, b.layout) &&
  a.locked.size === b.locked.size &&
  [...a.locked].every((f) => b.locked.has(f)) &&
  LIMITS.every((k) => a.limits[k] === b.limits[k]);

/** Offered plans first (Fleet, Loads, Complete; free before paid); console-only and old plans behind a switch. */
const isMain = (p: PlanDto) => p.active && p.visibility !== "hidden";

/**
 * C23: what each plan includes, on one laptop screen. Three tabs: Features (groups fold, with a
 * "2 of 3" count per plan), Side menu (Top / More / Off per item, Lock / Hide when the plan
 * doesn't have it, with a live preview) and Limits & prices. Saving changes the catalog only:
 * customers keep their terms until their plan is changed.
 */
export function PlansMatrix({ plans, rules: initialRules }: { plans: PlanDto[]; rules: Record<Feature, FeatureRule> }) {
  const router = useRouter();
  const [showAll, setShowAll] = useState(false);
  const [tab, setTab] = useState<Tab>("features");
  const ordered = useMemo(() => [...plans].filter((p) => p.active || p.customers > 0).sort((a, b) => FAMILY_ORDER.indexOf(a.menu) - FAMILY_ORDER.indexOf(b.menu) || a.monthlyFeeCents + a.perTrackerCents - (b.monthlyFeeCents + b.perTrackerCents)), [plans]);
  const extra = ordered.filter((p) => !isMain(p));
  const shown = showAll ? ordered : ordered.filter(isMain);
  const initial = useMemo(() => Object.fromEntries(ordered.map((p) => [p.id, toDraft(p)])), [ordered]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(ordered.map((p) => [p.id, toDraft(p)])));
  const [rules, setRules] = useState(initialRules);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set([FEATURE_GROUPS[0]!.title, FEATURE_GROUPS[1]!.title]));
  const [preview, setPreview] = useState<string | null>(null);
  const changedPlans = ordered.filter((p) => !same(drafts[p.id]!, initial[p.id]!));
  const rulesChanged = (Object.keys(rules) as Feature[]).some((f) => rules[f] !== initialRules[f]);
  const changes = changedPlans.length + (Object.keys(rules) as Feature[]).filter((f) => rules[f] !== initialRules[f]).length;
  const previewPlan = shown.find((p) => p.id === preview) ?? shown[0];

  const edit = (id: string, fn: (d: Draft) => Draft) => setDrafts((all) => ({ ...all, [id]: fn(all[id]!) }));
  const toggle = (id: string, f: Feature) =>
    edit(id, (d) => {
      const locked = new Set(d.locked);
      if (locked.has(f)) locked.delete(f);
      else locked.add(f);
      return { ...d, locked };
    });
  const setLimit = (id: string, k: LimitKey, raw: string) =>
    edit(id, (d) => {
      const limits = { ...d.limits };
      const n = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(n) || n < 0) delete limits[k];
      else limits[k] = Math.floor(n);
      return { ...d, limits };
    });

  async function save() {
    setBusy(true);
    try {
      for (const p of changedPlans) {
        const d = drafts[p.id]!;
        await api(`/api/admin/plans/${p.id}`, {
          method: "PATCH",
          json: {
            name: p.name,
            active: p.active,
            modules: p.modules,
            monthlyFee: p.monthlyFeeCents / 100,
            perTracker: p.perTrackerCents / 100,
            includedLoads: p.includedLoads,
            extraLoad: p.extraLoadCents / 100,
            lockedFeatures: [...d.locked],
            limits: Object.fromEntries(LIMITS.map((k) => [k, d.limits[k] ?? ""])),
            visibility: d.visibility,
            priceNote: d.priceNote,
            menu: d.menu,
            menuLayout: d.layout
          }
        });
      }
      if (rulesChanged) await api("/api/admin/feature-rules", { method: "PUT", json: rules });
      toast.success("Plans saved. Existing customers keep their terms until you change their plan; menus change right away.");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const head = (
    <tr className="sticky top-0 z-20 bg-card align-bottom shadow-[0_1px_0_var(--color-border)]">
      <th className="sticky left-0 z-30 w-[236px] min-w-[236px] bg-card px-4 pb-2 pt-2.5 text-left text-xs font-semibold text-muted-foreground">
        {tab === "features" ? "Feature" : tab === "menu" ? "Menu item" : "Limit"}
      </th>
      {shown.map((p) => {
        const d = drafts[p.id]!;
        const fam = FAMILY[d.menu];
        const sel = tab === "menu" && previewPlan?.id === p.id;
        return (
          <th key={p.id} className={cn("min-w-[112px] px-1 pb-2 pt-0 text-center align-bottom", changedPlans.includes(p) && "bg-primary/5", sel && "bg-primary/10")}>
            <button type="button" onClick={() => setPreview(p.id)} className="grid w-full cursor-pointer justify-items-center gap-0.5 border-0 bg-transparent pt-2" style={{ boxShadow: `inset 0 3px 0 ${fam.color}` }} title={tab === "menu" ? "Preview this plan's menu" : undefined}>
              <span className="text-[10px] font-bold uppercase tracking-wide" style={{ color: fam.color }}>
                {fam.title}
              </span>
              <span className="max-w-full truncate text-[13px] font-bold">{p.name}</span>
            </button>
            {tab === "menu" && (
              <Select aria-label={`${p.name}: menu style`} className="mt-1 h-7 w-full min-w-0 px-1.5 text-[11.5px]" value={d.menu} onChange={(e) => edit(p.id, (x) => ({ ...x, menu: e.target.value as PlanMenu, layout: { ...DEFAULT_MENU_LAYOUT[e.target.value as PlanMenu] } }))}>
                {PLAN_MENUS.map((m) => (
                  <option key={m} value={m}>
                    {m === "full" ? "Full menu" : `${PLAN_MENU_LABEL[m]} menu`}
                  </option>
                ))}
              </Select>
            )}
          </th>
        );
      })}
    </tr>
  );

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-3.5 py-2.5">
        <div role="tablist" aria-label="Matrix sections" className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5">
          {(
            [
              ["features", "Features", FEATURE_GROUPS.reduce((n, g) => n + g.features.length, 0)],
              ["menu", "Side menu", MENU_ITEMS.length + 1],
              ["limits", "Limits & prices", LIMITS.length + 2]
            ] as const
          ).map(([k, label, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 px-3 text-[13px] font-semibold", tab === k ? "bg-background text-[#12357f] shadow-sm dark:text-foreground" : "bg-transparent text-muted-foreground hover:text-foreground")}>
              {label}
              <span className={cn("rounded-full px-1.5 text-[11px] font-bold", tab === k ? "bg-primary/10 text-primary" : "bg-border text-muted-foreground")}>{n}</span>
            </button>
          ))}
        </div>
        <div className="flex-1" />
        {extra.length > 0 && (
          <label className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-muted-foreground">
            <Switch checked={showAll} onCheckedChange={setShowAll} label="Show console-only and old plans" />
            Console-only &amp; old plans ({extra.length})
          </label>
        )}
        {tab === "features" && (
          <Button variant="secondary" size="sm" onClick={() => setOpen((o) => (o.size === FEATURE_GROUPS.length ? new Set() : new Set(FEATURE_GROUPS.map((g) => g.title))))}>
            {open.size === FEATURE_GROUPS.length ? "Close all" : "Open all"}
          </Button>
        )}
        {changes > 0 && <span className="text-xs font-semibold text-warning">{changes === 1 ? "1 change" : `${changes} changes`}</span>}
        <Button size="sm" onClick={() => void save()} loading={busy} disabled={changes === 0}>
          <Save /> Save changes
        </Button>
      </div>

      <div className={cn(tab === "menu" && "grid lg:grid-cols-[minmax(0,1fr)_224px]")}>
        <div className="max-h-[calc(100dvh-230px)] overflow-auto">
          <table className="w-full border-separate border-spacing-0 text-[13px]">
            <thead>{head}</thead>
            <tbody>
              {tab === "features" &&
                FEATURE_GROUPS.map((g) => {
                  const isOpen = open.has(g.title);
                  return (
                    <FeatureGroupRows key={g.title}>
                      <tr className="bg-muted/50">
                        <th scope="rowgroup" className="sticky left-0 z-10 bg-muted/50 px-2 py-1 text-left">
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() =>
                              setOpen((o) => {
                                const n = new Set(o);
                                if (n.has(g.title)) n.delete(g.title);
                                else n.add(g.title);
                                return n;
                              })
                            }
                            className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-left text-[11px] font-bold uppercase leading-tight tracking-wide text-[#334a74] hover:bg-muted dark:text-foreground"
                          >
                            {isOpen ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />}
                            {g.title}
                          </button>
                        </th>
                        {shown.map((p) => (
                          <td key={p.id} className="px-1.5 py-1 text-center">
                            <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-bold tabular-nums text-muted-foreground">
                              {g.features.filter((f) => !drafts[p.id]!.locked.has(f)).length} of {g.features.length}
                            </span>
                          </td>
                        ))}
                      </tr>
                      {isOpen &&
                        g.features.map((f) => (
                          <tr key={f} className="hover:bg-muted/30">
                            <th scope="row" className="sticky left-0 z-10 border-t border-border bg-card py-1 pl-8 pr-3 text-left font-medium">
                              <span className="block leading-tight">{FEATURE_LABEL[f]}</span>
                              <RuleSelect feature={f} rules={rules} setRules={setRules} />
                            </th>
                            {shown.map((p) => {
                              const on = !drafts[p.id]!.locked.has(f);
                              const color = FAMILY[drafts[p.id]!.menu].color;
                              return (
                                <td key={p.id} className="border-t border-border px-1.5 py-1 text-center">
                                  <button
                                    type="button"
                                    role="checkbox"
                                    aria-checked={on}
                                    aria-label={`${p.name}: ${FEATURE_LABEL[f]}`}
                                    onClick={() => toggle(p.id, f)}
                                    className="inline-grid size-5 cursor-pointer place-items-center rounded-md border-[1.5px] p-0 text-white"
                                    style={on ? { background: color, borderColor: color } : { background: "var(--color-background)", borderColor: "#c3ccd9" }}
                                  >
                                    {on && <Check className="size-3.5" strokeWidth={3.2} aria-hidden="true" />}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                    </FeatureGroupRows>
                  );
                })}

              {tab === "menu" && (
                <>
                  <tr>
                    <th scope="row" className="sticky left-0 z-10 border-t border-border bg-card px-4 py-1.5 text-left font-semibold">
                      Dashboard
                      <span className="block text-[11px] font-medium text-muted-foreground">Always first</span>
                    </th>
                    {shown.map((p) => (
                      <td key={p.id} className="border-t border-border px-1.5 py-1.5 text-center text-[11.5px] font-semibold text-muted-foreground">
                        Top · fixed
                      </td>
                    ))}
                  </tr>
                  {MENU_ITEMS.map((k) => {
                    const feature = MENU_ITEM_FEATURE[k];
                    return (
                      <tr key={k} className="hover:bg-muted/30">
                        <th scope="row" className="sticky left-0 z-10 border-t border-border bg-card px-4 py-1 text-left font-semibold">
                          <span className="block leading-tight">{MENU_ITEM_LABEL[k]}</span>
                          {feature ? <RuleSelect feature={feature} rules={rules} setRules={setRules} /> : <span className="block text-[11px] font-medium text-muted-foreground">{MENU_ITEM_NOTE[k]}</span>}
                        </th>
                        {shown.map((p) => {
                          const d = drafts[p.id]!;
                          const lockedHere = !!feature && d.locked.has(feature);
                          return (
                            <td key={p.id} className="border-t border-border px-1.5 py-1 text-center">
                              {lockedHere && d.layout[k] !== "off" ? (
                                rules[feature!] === "hide" ? (
                                  <span className="inline-flex h-[26px] items-center rounded-full bg-muted px-2.5 text-[11.5px] font-bold text-muted-foreground ring-1 ring-border" title="Not in the plan and hidden">
                                    Hidden
                                  </span>
                                ) : (
                                  <button type="button" onClick={() => edit(p.id, (x) => ({ ...x, layout: { ...x.layout, [k]: "off" } }))} className="inline-flex h-[26px] cursor-pointer items-center gap-1 rounded-full border-0 bg-orange-50 px-2.5 text-[11.5px] font-bold text-orange-800 ring-1 ring-orange-200 dark:bg-orange-400/15 dark:text-orange-200" title="Not in the plan: in More with a lock. Click to leave it out.">
                                    <Lock className="size-3" aria-hidden="true" /> More
                                  </button>
                                )
                              ) : (
                                <PlaceSeg
                                  label={`${p.name}: ${MENU_ITEM_LABEL[k]}`}
                                  value={d.layout[k]}
                                  noOff={MENU_ITEM_ALWAYS.includes(k)}
                                  onChange={(v) => edit(p.id, (x) => ({ ...x, layout: { ...x.layout, [k]: v } }))}
                                />
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </>
              )}

              {tab === "limits" && (
                <>
                  {LIMITS.map((k) => (
                    <tr key={k}>
                      <th scope="row" className="sticky left-0 z-10 border-t border-border bg-card px-4 py-1 text-left font-semibold">
                        {LIMIT_LABEL[k]}
                        <span className="block text-[11px] font-medium text-muted-foreground">{k === "historyDays" ? "Older trips hidden" : "Upgrade at the limit · empty = no limit"}</span>
                      </th>
                      {shown.map((p) => (
                        <td key={p.id} className="border-t border-border px-1.5 py-1">
                          <Input aria-label={`${p.name}: ${LIMIT_LABEL[k]}`} inputMode="numeric" className="h-8 text-center tabular-nums" placeholder="∞" value={drafts[p.id]!.limits[k] ?? ""} onChange={(e) => setLimit(p.id, k, e.target.value.replace(/[^\d]/g, ""))} />
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <th scope="row" className="sticky left-0 z-10 border-t border-border bg-card px-4 py-1 text-left font-semibold">
                      Price customers see
                      <span className="block text-[11px] font-medium text-muted-foreground">Empty = Free / Talk to us</span>
                    </th>
                    {shown.map((p) => (
                      <td key={p.id} className="border-t border-border px-1.5 py-1">
                        <Input aria-label={`${p.name}: price text`} className="h-8 text-center text-xs" maxLength={40} placeholder={isFree(p) ? "Free" : "Talk to us"} value={drafts[p.id]!.priceNote} onChange={(e) => edit(p.id, (d) => ({ ...d, priceNote: e.target.value }))} />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="sticky left-0 z-10 border-t border-border bg-card px-4 py-1 text-left font-semibold">
                      Who sees the plan
                      <span className="block text-[11px] font-medium text-muted-foreground">Public = new sign-ups can start on it</span>
                    </th>
                    {shown.map((p) => (
                      <td key={p.id} className="border-t border-border px-1.5 py-1">
                        <Select aria-label={`Who sees ${p.name}`} className="h-8 w-full min-w-0 px-1.5 text-xs" value={drafts[p.id]!.visibility} onChange={(e) => edit(p.id, (d) => ({ ...d, visibility: e.target.value as PlanVisibility }))}>
                          {(Object.keys(VIS_LABEL) as PlanVisibility[]).map((v) => (
                            <option key={v} value={v}>
                              {VIS_LABEL[v]}
                            </option>
                          ))}
                        </Select>
                      </td>
                    ))}
                  </tr>
                </>
              )}
            </tbody>
          </table>
          <p className="m-0 border-t border-border px-4 py-2 text-xs text-muted-foreground">
            {tab === "features"
              ? "Click a group to open or close it. The count is how many of the group's features each plan has. Lock shows a missing feature with a lock and the upgrade page; Hide leaves it out."
              : tab === "menu"
                ? "Top: on the menu. More: in the More pop-out. Off: not on this plan's menu. A feature the plan doesn't have goes to More with a lock (or is hidden), never on top."
                : "Limits stop customers at the number (they see an upgrade). Prices stay in the console; customers see the text above."}
          </p>
        </div>
        {tab === "menu" && previewPlan && <MenuPreview plan={previewPlan} draft={drafts[previewPlan.id]!} rules={rules} />}
      </div>
    </Card>
  );
}

function FeatureGroupRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function RuleSelect({ feature, rules, setRules }: { feature: Feature; rules: Record<Feature, FeatureRule>; setRules: (fn: (r: Record<Feature, FeatureRule>) => Record<Feature, FeatureRule>) => void }) {
  return (
    <label className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
      Not in plan:
      <select aria-label={`When ${FEATURE_LABEL[feature]} isn't in the plan`} value={rules[feature]} onChange={(e) => setRules((r) => ({ ...r, [feature]: e.target.value as FeatureRule }))} className="cursor-pointer border-0 bg-transparent p-0 text-[11px] font-bold text-orange-800 dark:text-orange-300">
        <option value="lock">Lock</option>
        <option value="hide">Hide</option>
      </select>
    </label>
  );
}

function PlaceSeg({ label, value, onChange, noOff }: { label: string; value: MenuPlace; onChange: (v: MenuPlace) => void; noOff?: boolean }) {
  const places: MenuPlace[] = noOff ? ["top", "more"] : ["top", "more", "off"];
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex gap-px rounded-lg bg-muted p-0.5">
      {places.map((pl) => (
        <button key={pl} type="button" role="radio" aria-checked={value === pl} onClick={() => onChange(pl)} className={cn("h-[26px] min-w-[32px] cursor-pointer rounded-md border-0 px-1 text-[11.5px] font-semibold", value === pl ? "bg-background text-[#12357f] shadow-sm dark:text-foreground" : "bg-transparent text-muted-foreground hover:text-foreground")}>
          {PLACE_LABEL[pl]}
        </button>
      ))}
    </span>
  );
}

/** What a customer on the plan sees, from the draft (before saving). */
function MenuPreview({ plan, draft, rules }: { plan: PlanDto; draft: Draft; rules: Record<Feature, FeatureRule> }) {
  const placed = (k: MenuItemKey) => {
    const f = MENU_ITEM_FEATURE[k];
    const place = draft.layout[k];
    if (place === "off") return null;
    if (f && draft.locked.has(f)) return rules[f] === "hide" ? null : "locked";
    return place;
  };
  const top = MENU_ITEMS.filter((k) => placed(k) === "top");
  const more = MENU_ITEMS.filter((k) => placed(k) === "more");
  const locked = MENU_ITEMS.filter((k) => placed(k) === "locked");
  const Row = ({ label, on, lock }: { label: string; on?: boolean; lock?: boolean }) => (
    <span className={cn("flex h-7 items-center gap-2 rounded-md px-2 text-xs", on ? "bg-[linear-gradient(90deg,#1849c6,#0d38a8)] font-semibold text-white" : lock ? "text-white/60" : "text-white/90")}>
      <span className="size-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {lock && <Lock className="size-3 text-orange-300" aria-label="Locked" />}
    </span>
  );
  return (
    <aside aria-label={`Menu preview for ${plan.name}`} className="grid content-start gap-2 border-t border-border bg-muted/30 p-3 lg:border-l lg:border-t-0">
      <div className="flex items-center justify-between gap-2">
        <b className="text-[12.5px]">Preview</b>
        <span className="truncate rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">{plan.name}</span>
      </div>
      <div className="grid gap-0.5 rounded-xl bg-[linear-gradient(180deg,#071a4a,#0a2463_60%,#0d2f80)] p-2">
        <Row label="Dashboard" on />
        {top.map((k) => (
          <Row key={k} label={MENU_ITEM_LABEL[k]} />
        ))}
        {(more.length > 0 || locked.length > 0) && <span className="px-2 pt-1.5 text-[9.5px] font-bold uppercase tracking-wider text-white/60">More</span>}
        {more.map((k) => (
          <Row key={k} label={MENU_ITEM_LABEL[k]} />
        ))}
        {locked.map((k) => (
          <Row key={k} label={MENU_ITEM_LABEL[k]} lock />
        ))}
      </div>
      <p className="m-0 text-[11.5px] text-muted-foreground">Click a plan&apos;s name to preview its menu. Customers on the plan see it after you save.</p>
    </aside>
  );
}

function isFree(p: PlanDto): boolean {
  return p.monthlyFeeCents === 0 && p.perTrackerCents === 0 && p.extraLoadCents === 0 && p.perTrailerCents === 0 && p.perDriverCents === 0;
}

export function priceText(p: PlanDto): string {
  const m = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
  if (p.monthlyFeeCents === 0 && p.perTrackerCents === 0 && p.extraLoadCents === 0) return "$0";
  return [p.monthlyFeeCents > 0 ? `${m(p.monthlyFeeCents)}/mo` : null, p.perTrackerCents > 0 ? `${m(p.perTrackerCents)}/tracker` : null].filter(Boolean).join(" + ") || "—";
}
