"use client";
import { stopTime, etaStop } from "@rio-gps/core/stop-time";
/**
 * Drivers → Loads (A09L): every load of your own drivers on one list. One row per load: who
 * drives it and how we follow it, pickup → delivery with times, where it is (progress), ETA and
 * paperwork. Every action opens as a popup on this screen (quick view, change driver, paperwork,
 * share link, edit, cancel) and closing it leaves the list exactly where it was.
 */
import { Copy, Download, Eye, FileText, Fuel, Mail, MoreHorizontal, Package, Pencil, Plus, Share2, Smartphone, Cpu, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { PageHeader } from "@/components/app/page-header";
import { SearchInput } from "@/components/app/search-input";
import { EmptyState } from "@/components/app/states";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { LOAD_STATUS_META, shortPlace } from "@/lib/load-meta";
import type { LoadSummaryDto } from "@/lib/loads";
import { DriverAvatar } from "../drivers-view";
import { CancelLoadDialog, ChangeDriverDialog, LoadQuickView, NowLine, PaperworkDialog, PickDriverDialog, progress, ShareLinkDialog, type NewLoadDriverPick } from "../../loads/load-popups";
import { NewLoadDialog } from "../../loads/new-load-dialog";

type Chip = "all" | "road" | "pickup" | "nodriver" | "later" | "delivered" | "paperwork";
type When = "week" | "today" | "any";
type Popup = { kind: "quick" | "driver" | "paperwork" | "share" | "edit" | "cancel"; load: LoadSummaryDto } | null;

const ENDED = ["delivered", "cancelled", "declined"];
const noDriver = (l: LoadSummaryDto) => !l.driverName && !l.driverPhone && l.trackingMode === "phone";
const isOnRoad = (l: LoadSummaryDto) => l.status === "in_transit" || l.status === "at_delivery" || l.status === "tracking";

function chipOf(l: LoadSummaryDto, now: number): Chip[] {
  const out: Chip[] = ["all"];
  if (isOnRoad(l)) out.push("road");
  if (l.status === "at_pickup") out.push("pickup");
  if (noDriver(l) && !ENDED.includes(l.status)) out.push("nodriver");
  if (l.status === "invited" && l.pickup.appointmentAt && Date.parse(l.pickup.appointmentAt) > now) out.push("later");
  if (l.status === "delivered") out.push("delivered");
  if (l.paperwork && l.paperwork.missing > 0 && l.status !== "cancelled") out.push("paperwork");
  return out;
}

const CHIPS: { k: Chip; label: string; color: string }[] = [
  { k: "all", label: "All", color: "#0a2463" },
  { k: "road", label: "On the road", color: "#15803d" },
  { k: "pickup", label: "At pickup", color: "#b45309" },
  { k: "nodriver", label: "Needs a driver", color: "#b91c1c" },
  { k: "later", label: "Starts later", color: "#475569" },
  { k: "delivered", label: "Delivered", color: "#15803d" },
  { k: "paperwork", label: "Paperwork missing", color: "#b91c1c" }
];

const STATUS_PILL: Record<string, string> = {
  invited: "bg-muted text-muted-foreground",
  tracking: "bg-info-soft text-info",
  at_pickup: "bg-warning-soft text-warning",
  in_transit: "bg-primary-soft text-primary",
  at_delivery: "bg-[#e3d6fb] text-[#5a1fc0] dark:bg-white/10 dark:text-foreground",
  delivered: "bg-success-soft text-success",
  cancelled: "bg-muted text-muted-foreground",
  declined: "bg-danger-soft text-danger"
};

function toCsv(rows: LoadSummaryDto[]): string {
  const esc = (v: string | null | undefined) => `"${(v ?? "").replace(/"/g, '""')}"`;
  const head = ["Load", "Customer", "Status", "Driver", "Follows", "Pickup", "Pickup time", "Delivery", "Delivery time", "ETA", "Paperwork"];
  return [
    head.join(","),
    ...rows.map((l) =>
      [l.reference, l.customerName, LOAD_STATUS_META[l.status]?.label, l.driverName, l.trackingMode === "vehicle" ? `${l.vehicle?.name ?? ""} tracker` : "Phone", l.pickup.address, l.pickup.appointmentAt, l.delivery.address, l.delivery.appointmentAt, l.eta?.at, l.paperwork ? `${l.paperwork.requiredDone}/${l.paperwork.requiredCount}` : ""]
        .map(esc)
        .join(",")
    )
  ].join("\n");
}

export function DriverLoadsView({ loads, q, canWrite, canManageEmails, tabs, notice, broker }: { loads: LoadSummaryDto[]; q: string; canWrite: boolean; canManageEmails?: boolean; tabs?: ReactNode; notice?: ReactNode; /** Loads page of a broker plan (any carrier's drivers). */ broker?: { orgName: string } }) {
  const router = useRouter();
  const t = useTime();
  const u = useUnits();
  const [chip, setChip] = useState<Chip>("all");
  const [when, setWhen] = useState<When>("week");
  const [sort, setSort] = useState<"soonest" | "late" | "ref">("soonest");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [popup, setPopup] = useState<Popup>(null);
  const [queue, setQueue] = useState<LoadSummaryDto[]>([]);
  const [creating, setCreating] = useState(false);
  const [newFor, setNewFor] = useState<NewLoadDriverPick | null>(null);
  const refresh = () => router.refresh();
  const now = Date.now();

  // Time window: a load belongs to the week/day of its pickup (or when it was made, without one); active loads always show.
  const inWindow = (l: LoadSummaryDto) => {
    if (when === "any" || !ENDED.includes(l.status)) return true;
    const at = Date.parse(l.pickup.appointmentAt ?? l.createdAt);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    if (when === "week") start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return at >= start.getTime();
  };
  const windowed = useMemo(() => loads.filter(inWindow), [loads, when]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => {
    const c: Record<Chip, number> = { all: 0, road: 0, pickup: 0, nodriver: 0, later: 0, delivered: 0, paperwork: 0 };
    for (const l of windowed) for (const k of chipOf(l, now)) c[k]++;
    return c;
  }, [windowed, now]);
  const rows = useMemo(() => {
    const list = windowed.filter((l) => chipOf(l, now).includes(chip));
    const etaAt = (l: LoadSummaryDto) => (l.eta ? Date.parse(l.eta.at) : ENDED.includes(l.status) ? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER - 1);
    return [...list].sort((a, b) =>
      sort === "ref"
        ? a.reference.localeCompare(b.reference)
        : sort === "late"
          ? (b.eta?.lateByMinutes ?? -1) - (a.eta?.lateByMinutes ?? -1)
          : Number(ENDED.includes(a.status)) - Number(ENDED.includes(b.status)) || Number(isOnRoad(b)) - Number(isOnRoad(a)) || etaAt(a) - etaAt(b)
    );
  }, [windowed, chip, sort, now]);
  const picked = rows.filter((l) => checked.has(l.id));
  const all = rows.length > 0 && rows.every((l) => checked.has(l.id));
  const onRoad = loads.filter(isOnRoad).length;
  const needDriver = loads.filter((l) => noDriver(l) && !ENDED.includes(l.status)).length;

  function exportCsv(list: LoadSummaryDto[]) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([toCsv(list)], { type: "text/csv" }));
    a.download = `loads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  const close = () => {
    if (popup?.kind === "driver" && queue.length) {
      const [next, ...rest] = queue;
      setQueue(rest);
      setPopup({ kind: "driver", load: next! });
      return;
    }
    setPopup(null);
  };

  return (
    <>
      <PageHeader
        icon={broker ? Package : Users}
        title={broker ? "Loads" : "Drivers & loads"}
        description={`${windowed.length} load${windowed.length === 1 ? "" : "s"} ${when === "week" ? "this week" : when === "today" ? "today" : "in all"} · ${onRoad} on the road${needDriver ? ` · ${needDriver} need${needDriver === 1 ? "s" : ""} a driver` : ""}`}
        actions={
          <>
            {canManageEmails && (
              <Button asChild variant="secondary">
                <Link href="/settings/organization#load-emails"><Mail /> Email settings</Link>
              </Button>
            )}
            <Button variant="secondary" onClick={() => exportCsv(rows)}>
              <Download /> Export
            </Button>
            {broker && (
              <Button asChild variant="secondary">
                <Link href="/loads/map">Live loads map</Link>
              </Button>
            )}
            {canWrite &&
              <Button onClick={() => setCreating(true)}>
                <Plus /> New load
              </Button>}
          </>
        }
      />
      {tabs}
      {notice}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <div role="radiogroup" aria-label="Filter loads" className="flex flex-wrap gap-1.5">
          {CHIPS.filter((c) => c.k === "all" || counts[c.k] > 0 || chip === c.k).map((c) => {
            const on = chip === c.k;
            return (
              <button
                key={c.k}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setChip(c.k)}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition-colors"
                style={on ? { background: c.color, borderColor: c.color, color: "#fff" } : { background: `color-mix(in srgb, ${c.color} 9%, var(--color-background))`, borderColor: `color-mix(in srgb, ${c.color} 28%, transparent)`, color: c.color }}
              >
                {c.label} <span className="tabular-nums">{counts[c.k]}</span>
              </button>
            );
          })}
        </div>
        <div role="radiogroup" aria-label="When" className="ml-auto flex gap-1 rounded-full border border-border bg-background p-0.5">
          {(
            [
              ["week", "This week"],
              ["today", "Today"],
              ["any", "All time"]
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={when === k} onClick={() => setWhen(k)} className={cn("h-7 cursor-pointer rounded-full border-0 px-3 text-xs font-semibold", when === k ? "bg-primary-soft text-primary" : "bg-transparent text-muted-foreground hover:text-foreground")}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <Card className="min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <div className="w-full max-w-sm">
            <SearchInput
              value={q}
              onChange={(v) => {
                const p = new URLSearchParams(window.location.search);
                if (v) p.set("q", v);
                else p.delete("q");
                router.replace(`?${p.toString()}`, { scroll: false });
              }}
              placeholder="Search load, driver, truck or place…"
              label="Search loads"
              className="sm:w-full"
            />
          </div>
          <Select aria-label="Sort loads" className="w-auto" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="soonest">Sort: Soonest first</option>
            <option value="late">Sort: Latest first</option>
            <option value="ref">Sort: Load number</option>
          </Select>
          <span className="ml-auto hidden text-xs text-muted-foreground md:block">Click a row for the load&apos;s quick view</span>
        </div>

        {picked.length > 0 && (
          <div role="toolbar" aria-label="Selected loads" className="flex flex-wrap items-center gap-2 bg-[linear-gradient(120deg,#0a2463,#12357f)] px-4 py-2 text-white animate-in fade-in-0">
            <span className="text-sm font-semibold">
              {picked.length} load{picked.length === 1 ? "" : "s"} selected
            </span>
            <span className="flex-1" />
            {canWrite && !broker && (
              <button
                type="button"
                onClick={() => {
                  const list = picked.filter((l) => !ENDED.includes(l.status));
                  if (!list.length) return;
                  setQueue(list.slice(1));
                  setPopup({ kind: "driver", load: list[0]! });
                }}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-white px-3 text-sm font-semibold text-[#0a2463]"
              >
                <Users className="size-4" aria-hidden="true" /> Assign driver
              </button>
            )}
            <button type="button" onClick={() => setPopup({ kind: "share", load: picked[0]! })} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-white/12 px-3 text-sm font-semibold text-white ring-1 ring-white/25 hover:bg-white/20">
              <Share2 className="size-4" aria-hidden="true" /> Share link
            </button>
            <button type="button" onClick={() => exportCsv(picked)} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-white/12 px-3 text-sm font-semibold text-white ring-1 ring-white/25 hover:bg-white/20">
              <Download className="size-4" aria-hidden="true" /> Export
            </button>
            <button type="button" onClick={() => setChecked(new Set())} className="h-8 cursor-pointer border-0 bg-transparent px-2 text-sm font-semibold text-white/80 hover:text-white">
              Clear
            </button>
          </div>
        )}

        {rows.length === 0 ? (
          <EmptyState icon={Package} title={loads.length ? "No loads in this view" : "No loads yet"} description={loads.length ? "Try another filter, or All time." : "Create a load and give it to one of your drivers."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px] border-collapse text-sm">
              <thead>
                <tr className="group/row border-b border-border bg-canvas/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  <th className="w-10 px-3 py-2.5">
                    <input type="checkbox" aria-label="Select all loads" className={cn("size-4 accent-[var(--primary)] transition-opacity", checked.size > 0 ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100")} checked={all} onChange={() => setChecked(all ? new Set() : new Set(rows.map((l) => l.id)))} />
                  </th>
                  <th className="px-2 py-2.5">Load</th>
                  <th className="px-2 py-2.5">{broker ? "Carrier · driver" : "Driver · follows"}</th>
                  <th className="px-2 py-2.5">Pickup → delivery</th>
                  <th className="px-2 py-2.5">Where it is</th>
                  <th className="px-2 py-2.5">ETA</th>
                  <th className="px-2 py-2.5">Docs</th>
                  <th className="w-[112px] px-3 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((l) => {
                  const p = progress(l);
                  const late = l.eta?.late;
                  const ended = ENDED.includes(l.status);
                  const pw = l.paperwork;
                  const delivered = l.status === "delivered";
                  return (
                    <tr key={l.id} onClick={() => setPopup({ kind: "quick", load: l })} className={cn("group/row cursor-pointer transition-colors hover:bg-primary-soft/30", checked.has(l.id) && "bg-primary-soft/40", late && "bg-danger-soft/25")}>
                      <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${l.reference}`}
                          className={cn("size-4 accent-[var(--primary)] transition-opacity", checked.size > 0 ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100")}
                          checked={checked.has(l.id)}
                          onChange={() =>
                            setChecked((cur) => {
                              const n = new Set(cur);
                              if (n.has(l.id)) n.delete(l.id);
                              else n.add(l.id);
                              return n;
                            })
                          }
                        />
                      </td>
                      <td className="max-w-[140px] px-2 py-2.5">
                        <Link href={`/loads/${l.id}`} onClick={(e) => e.stopPropagation()} className="block truncate font-bold text-primary no-underline hover:underline">
                          {l.reference}
                        </Link>
                        <span className="block truncate text-xs text-muted-foreground">{l.customerName ?? l.carrierName ?? l.delivery.name ?? shortPlace(null, l.delivery.address)}</span>
                      </td>
                      <td className="max-w-[190px] px-2 py-2.5">
                        {noDriver(l) ? (
                          <button
                            type="button"
                            disabled={!canWrite || ended}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPopup({ kind: "driver", load: l });
                            }}
                            className="flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left disabled:cursor-default"
                          >
                            <span className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground">
                              <Users className="size-4" aria-hidden="true" />
                            </span>
                            <span>
                              <b className="block text-[13px]">No driver yet</b>
                              <span className="block text-xs text-primary">Pick a driver</span>
                            </span>
                          </button>
                        ) : (
                          <span className="flex min-w-0 items-center gap-2">
                            <DriverAvatar name={l.driverName ?? l.vehicle?.name ?? "?"} className="size-8 text-xs" />
                            <span className="min-w-0">
                              {broker && l.carrierName && <span className="block truncate text-[11.5px] font-semibold text-muted-foreground">{l.carrierName}</span>}
                              <b className="block truncate text-[13px]">{l.driverName ?? l.vehicle?.name ?? l.driverPhone}</b>
                              <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                                {l.trackingMode === "vehicle" ? <Cpu className="size-3 shrink-0" aria-hidden="true" /> : <Smartphone className="size-3 shrink-0" aria-hidden="true" />}
                                {l.trackingMode === "vehicle" ? `${l.vehicle?.name ?? "Truck"} tracker` : "Phone"}
                              </span>
                            </span>
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2.5">
                        {/* A fixed-width block: table cells ignore max-width, so long names would run into the next column. */}
                        <div className="w-[260px]">
                        {(
                          [
                            [l.pickup, "#15803d"],
                            [l.delivery, "#b91c1c"]
                          ] as const
                        ).map(([s, c], i) => (
                          <span key={i} className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
                            <i className="size-2 shrink-0 rounded-full" style={{ background: c }} aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate">{shortPlace(s.name, s.address)}</span>
                            {s.appointmentAt && <span className="shrink-0 text-[11.5px] text-muted-foreground">{stopTime(s, s.appointmentAt, t.timeFormat)}</span>}
                          </span>
                        ))}
                        </div>
                      </td>
                      <td className="w-[200px] px-2 py-2.5">
                        <span className="flex items-center justify-between gap-2">
                          <span className={cn("inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold", noDriver(l) && !ended ? "bg-danger-soft text-danger" : STATUS_PILL[l.status])}>{noDriver(l) && !ended ? "Needs a driver" : (LOAD_STATUS_META[l.status]?.label ?? l.status)}</span>
                          <span className="text-[11.5px] font-semibold tabular-nums">
                            {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")} / {u.fmtDist(p.total / 1000, 0)}
                          </span>
                        </span>
                        <span className="relative mt-1.5 block h-1.5 rounded-full bg-muted">
                          <span className="block h-full rounded-full" style={{ width: `${delivered ? 100 : p.pct}%`, background: late ? "#b91c1c" : delivered ? "#15803d" : "#1d4ed8" }} />
                          {(isOnRoad(l) || delivered) && <span aria-hidden="true" className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-background" style={{ left: `${delivered ? 100 : p.pct}%`, borderColor: late ? "#b91c1c" : "#1d4ed8" }} />}
                        </span>
                        <NowLine load={l} className="mt-1.5" />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-[13px] font-bold">
                        {delivered ? (
                          <span className="text-success">Delivered</span>
                        ) : l.eta ? (
                          late && l.eta.lateByMinutes ? (
                            <span className="text-danger">{l.eta.lateByMinutes >= 60 ? `${Math.floor(l.eta.lateByMinutes / 60)} h ${l.eta.lateByMinutes % 60} min late` : `${l.eta.lateByMinutes} min late`}</span>
                          ) : (
                            <span className="text-success">{stopTime(etaStop(l), l.eta.at, t.timeFormat, true)}</span>
                          )
                        ) : (
                          <span className="font-normal text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2.5">
                        {pw && pw.requiredCount > 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPopup({ kind: "paperwork", load: l });
                            }}
                            className={cn("inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-0 px-2 text-[11.5px] font-semibold tabular-nums", pw.missing > 0 && (delivered || l.status === "in_transit" || l.status === "at_delivery") ? "bg-danger-soft text-danger" : pw.missing > 0 ? "bg-muted text-muted-foreground" : "bg-success-soft text-success")}
                          >
                            <FileText className="size-3" aria-hidden="true" />
                            {pw.requiredDone}/{pw.requiredCount}
                          </button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                        {pw?.fuelCount !== undefined && (
                          <button type="button" className="mt-1 flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border-0 bg-primary-soft px-2 py-1 text-xs font-semibold text-primary hover:underline"
                            aria-label={`Fuel receipts for ${l.reference}, ${pw.fuelCount}`}
                            onClick={e => { e.stopPropagation(); setPopup({ kind: "paperwork", load: l }); }}>
                            <Fuel className="size-3.5" aria-hidden="true" /> Fuel ({pw.fuelCount})
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <span className="inline-flex items-center gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => setPopup({ kind: "quick", load: l })}>
                            Open
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="sm" variant="secondary" aria-label={`More for ${l.reference}`} className="px-2">
                                <MoreHorizontal aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-[240px]">
                              <DropdownMenuLabel className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
                                {l.reference}
                                {l.driverName ? ` · ${l.driverName}` : ""}
                              </DropdownMenuLabel>
                              <DropdownMenuItem onSelect={() => setPopup({ kind: "quick", load: l })}>
                                <Eye aria-hidden="true" /> <MenuText title="Quick view" sub="Addresses, progress, paperwork" />
                              </DropdownMenuItem>
                              {canWrite && !ended && !broker && (
                                <DropdownMenuItem onSelect={() => setPopup({ kind: "driver", load: l })}>
                                  <Users aria-hidden="true" /> <MenuText title={noDriver(l) ? "Assign driver" : "Change driver"} sub="Pick another driver or truck" />
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem onSelect={() => setPopup({ kind: "paperwork", load: l })}>
                                <FileText aria-hidden="true" /> <MenuText title="Paperwork" sub="See, upload or ask the driver" />
                              </DropdownMenuItem>
                              {!ended && (
                                <DropdownMenuItem onSelect={() => setPopup({ kind: "share", load: l })}>
                                  <Share2 aria-hidden="true" /> <MenuText title="Share tracking link" sub="For your customer" />
                                </DropdownMenuItem>
                              )}
                              {canWrite && !ended && (
                                <DropdownMenuItem onSelect={() => setPopup({ kind: "edit", load: l })}>
                                  <Pencil aria-hidden="true" /> <MenuText title="Edit load" sub="Stops, times, reference" />
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(l.reference)}>
                                <Copy aria-hidden="true" /> Copy load number
                              </DropdownMenuItem>
                              {canWrite && !ended && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem destructive onSelect={() => setPopup({ kind: "cancel", load: l })}>
                                    <Trash2 aria-hidden="true" /> <MenuText title="Cancel load" sub="Asks why; tracking stops" />
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          <span>
            {rows.length} of {windowed.length}
          </span>
          <span>Driving now → ETA soonest first. Late and missing paperwork stand out in red.</span>
        </div>
      </Card>

      {popup?.kind === "quick" && (
        <LoadQuickView
          load={popup.load}
          onClose={close}
          onChangeDriver={canWrite && !broker && !ENDED.includes(popup.load.status) ? () => setPopup({ kind: "driver", load: popup.load }) : undefined}
          onShare={() => setPopup({ kind: "share", load: popup.load })}
        />
      )}
      {popup?.kind === "driver" && <ChangeDriverDialog key={popup.load.id} load={popup.load} onClose={close} onDone={refresh} />}
      {popup?.kind === "paperwork" && <PaperworkDialog load={popup.load} canWrite={canWrite} onClose={close} />}
      {popup?.kind === "share" && <ShareLinkDialog load={popup.load} onClose={close} />}
      {popup?.kind === "edit" && <NewLoadDialog edit={popup.load} onClose={close} onCreated={refresh} />}
      {popup?.kind === "cancel" && <CancelLoadDialog load={popup.load} onClose={close} onDone={refresh} />}
      {creating && broker && <NewLoadDialog broker={broker} onClose={() => setCreating(false)} onCreated={refresh} />}
      {creating && !broker && (
        <PickDriverDialog
          onClose={() => setCreating(false)}
          onPick={(d) => {
            setCreating(false);
            setNewFor(d);
          }}
        />
      )}
      {newFor && <NewLoadDialog driver={newFor} onClose={() => setNewFor(null)} onCreated={refresh} />}
    </>
  );
}

function MenuText({ title, sub }: { title: string; sub?: string }) {
  return (
    <span className="grid min-w-0">
      <span className="truncate">{title}</span>
      {sub && <span className="truncate text-[11.5px] font-normal text-muted-foreground">{sub}</span>}
    </span>
  );
}
