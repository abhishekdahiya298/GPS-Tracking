"use client";
import { Segmented } from "@/components/ui/segmented";
import { stopTime, etaStop } from "@rio-gps/core/stop-time";
import { LOAD_MANUAL_STAGE_LABEL, manualStagesFor, type LoadManualStage } from "@rio-gps/core/loads";
import { appointmentWords } from "@rio-gps/core/appointments";
/**
 * Drivers → Loads (A09L): every load of your own drivers on one list. One row per load: who
 * drives it and how we follow it, pickup → delivery with times, where it is (progress), ETA and
 * paperwork. Every action opens as a popup on this screen (quick view, change driver, paperwork,
 * share link, edit, cancel) and closing it leaves the list exactly where it was.
 */
import { Milestone, Hourglass, AlarmClock, Archive, CalendarClock, MapPinned, Truck, XCircle, Copy, Download, Eye, FileText, FileWarning, Fuel, Layers, Navigation, PackageCheck, PackageOpen, UserX, type LucideIcon, Mail, MoreHorizontal, Package, Pencil, Plus, Share2, Smartphone, Cpu, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { loadsCsv } from "@/lib/load-csv";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/app/data-table";
import { FilterTiles } from "@/components/app/list-kit";
import { RelativeTime } from "@/components/app/local-time";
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
import { isLoadLate, loadStatusLabel, shortPlace } from "@/lib/load-meta";
import type { LoadSummaryDto } from "@/lib/loads";
import { isOnRoad, needsDriver, type LoadChip, type LoadListPage, type LoadListQuery, type LoadWindow } from "@/lib/load-list-core";
import { useListParams } from "@/components/app/use-list-params";
import { DriverAvatar } from "../drivers-view";
import { CancelLoadDialog, ChangeDriverDialog, LoadQuickView, NowLine, PaperworkDialog, PickDriverDialog, progress, ShareLinkDialog, type NewLoadDriverPick } from "../../loads/load-popups";
import { NewLoadDialog } from "../../loads/new-load-dialog";

type Chip = LoadChip;
type When = LoadWindow;
type Popup = { kind: "quick" | "driver" | "paperwork" | "share" | "edit" | "cancel"; load: LoadSummaryDto } | null;

const ENDED = ["delivered", "cancelled", "declined"];
const noDriver = needsDriver;

const CHIPS: { k: Chip; label: string; icon: LucideIcon; color: string }[] = [
  { k: "all", label: "All loads", icon: Layers, color: "#133a8f" },
  { k: "heading", label: "Heading to pickup", icon: Navigation, color: "#0369a1" },
  { k: "pickup", label: "At pickup", icon: PackageOpen, color: "#c2410c" },
  { k: "transit", label: "In transit", icon: Truck, color: "#15803d" },
  { k: "atdelivery", label: "At delivery", icon: MapPinned, color: "#6d28d9" },
  { k: "road", label: "On the road", icon: Navigation, color: "#15803d" },
  { k: "late", label: "Late", icon: AlarmClock, color: "#b91c1c" },
  { k: "nodriver", label: "Needs a driver", icon: UserX, color: "#b91c1c" },
  { k: "waiting", label: "Waiting for driver", icon: Hourglass, color: "#b45309" },
  { k: "later", label: "Starts later", icon: CalendarClock, color: "#64748b" },
  { k: "delivered", label: "Delivered", icon: PackageCheck, color: "#15803d" },
  { k: "cancelled", label: "Cancelled", icon: XCircle, color: "#64748b" },
  { k: "paperwork", label: "Paperwork missing", icon: FileWarning, color: "#b91c1c" },
  { k: "archived", label: "Archived", icon: Archive, color: "#64748b" }
];

const STATUS_PILL: Record<string, string> = {
  invited: "bg-muted text-muted-foreground",
  tracking: "bg-info-soft text-info",
  at_pickup: "bg-warning-soft text-warning",
  in_transit: "bg-primary-soft text-primary",
  at_delivery: "bg-[#e3d6fb] text-accent-purple dark:bg-white/10 dark:text-foreground",
  delivered: "bg-success-soft text-success",
  cancelled: "bg-muted text-muted-foreground",
  declined: "bg-danger-soft text-danger"
};


export function DriverLoadsView({ data, query, canWrite, canManageEmails, notice, broker }: { data: LoadListPage; query: LoadListQuery; canWrite: boolean; canManageEmails?: boolean; notice?: ReactNode; /** Loads page of a broker plan (any carrier's drivers). */ broker?: { orgName: string } }) {
  const router = useRouter();
  const t = useTime();
  const u = useUnits();
  const { set, pending } = useListParams();
  const chip: Chip = query.chip;
  const when: When = query.when;
  const sort = query.sort;
  const q = query.q;
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [popup, setPopup] = useState<Popup>(null);
  const [queue, setQueue] = useState<LoadSummaryDto[]>([]);
  const [creating, setCreating] = useState(false);
  const [newFor, setNewFor] = useState<NewLoadDriverPick | null>(null);
  const refresh = () => router.refresh();
  /** Archive a finished load (off the lists, under Archived, everything kept) or bring it back. */
  async function setStage(l: LoadSummaryDto, stage: LoadManualStage) {
    try {
      await api(`/api/loads/${l.id}/status`, { method: "POST", json: { action: "stage", stage } });
      toast.success(`Load ${l.reference} is now ${LOAD_MANUAL_STAGE_LABEL[stage].toLowerCase()}.`);
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
  async function archive(l: LoadSummaryDto, on: boolean) {
    try {
      await api(`/api/loads/${l.id}/status`, { method: "POST", json: { action: on ? "archive" : "restore" } });
      toast.success(on ? `Load ${l.reference} archived. Find it under Archived.` : `Load ${l.reference} is back on the list.`);
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
  const rows = data.items;
  const picked = rows.filter((l) => checked.has(l.id));
  const { counts, onRoad, needDriver } = data;

  function exportCsv(list: LoadSummaryDto[]) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([loadsCsv(list, t.timeZone)], { type: "text/csv;charset=utf-8" }));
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


  const statusLabel = (l: LoadSummaryDto) => (noDriver(l) && !ENDED.includes(l.status) ? "Needs a driver" : loadStatusLabel(l));
  const statusPill = (l: LoadSummaryDto) => (noDriver(l) && !ENDED.includes(l.status) ? "bg-danger-soft text-danger" : (STATUS_PILL[l.status] ?? ""));
  const lateText = (min: number) => (min >= 2880 ? `${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h` : min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
  const etaText = (l: LoadSummaryDto): { text: string; tone: "success" | "danger" | "muted"; sub?: string } =>
    l.status === "delivered"
      ? { text: "Delivered", tone: "success" }
      : l.appointment?.state === "missed"
        ? { text: "Late", tone: "danger", sub: appointmentWords(l, l.appointment, { format: t.timeFormat }) ?? undefined }
      : l.eta
        ? l.eta.late && l.eta.lateByMinutes
          ? { text: `${lateText(l.eta.lateByMinutes)} late`, tone: "danger", sub: stopTime(etaStop(l), l.eta.at, t.timeFormat, true) }
          : { text: stopTime(etaStop(l), l.eta.at, t.timeFormat, true), tone: "success", sub: l.eta.lateByMinutes !== null ? "On time" : undefined }
        : { text: "—", tone: "muted" };

  /*
   * One column list drives the table. Widths are shares of the table, so every column fits the
   * screen (no sideways scroll); hideBelow drops the least important columns on narrow screens
   * (their details stay one click away in the quick view).
   */
  const columns: ColumnDef<LoadSummaryDto, unknown>[] = [
    {
      id: "load",
      header: "Load",
      meta: { width: "11%", className: "align-top" },
      // Load number, who it is for, and the numbers the dock will ask for.
      cell: ({ row: { original: l } }) => (
        <div className="grid min-w-0 gap-0.5">
          <Link href={`/loads/${l.id}`} onClick={(e) => e.stopPropagation()} className="text-sm font-bold text-primary no-underline [overflow-wrap:anywhere] hover:underline">
            {l.reference}
          </Link>
          <span className="text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">{l.customerName ?? l.carrierName ?? l.delivery.name ?? shortPlace(null, l.delivery.address)}</span>
          {(l.pickupNumber || l.deliveryNumber) && (
            <span className="mt-0.5 grid gap-0.5 text-2xs leading-tight text-muted-foreground">
              {l.pickupNumber && (
                <span className="[overflow-wrap:anywhere]">
                  Pickup # <b className="font-semibold text-foreground">{l.pickupNumber}</b>
                </span>
              )}
              {l.deliveryNumber && (
                <span className="[overflow-wrap:anywhere]">
                  Delivery # <b className="font-semibold text-foreground">{l.deliveryNumber}</b>
                </span>
              )}
            </span>
          )}
          {/* Team load and no-appointment stops, as on the app's load cards. */}
          {(l.coDriverPhone || l.pickup.fcfs || l.delivery.fcfs || l.archivedAt) && (
            <span className="mt-0.5 flex flex-wrap gap-1">
              {l.coDriverPhone && <span className="rounded-full bg-primary-soft px-1.5 py-px text-2xs font-semibold text-primary" title={`Team load with ${l.coDriverName ?? "a second driver"}`}>Team</span>}
              {(l.pickup.fcfs || l.delivery.fcfs) && <span className="rounded-full bg-muted px-1.5 py-px text-2xs font-semibold text-foreground" title="No appointment: first come, first served">FCFS</span>}
              {l.archivedAt && <span className="rounded-full bg-muted px-1.5 py-px text-2xs font-semibold text-muted-foreground">Archived</span>}
            </span>
          )}
        </div>
      )
    },
    {
      id: "driver",
      header: broker ? "Carrier · driver" : "Driver · tracked by",
      meta: { width: "16%", className: "align-top" },
      cell: ({ row: { original: l } }) => {
        const ended = ENDED.includes(l.status);
        if (noDriver(l))
          return (
            <button
              type="button"
              disabled={!canWrite || ended}
              onClick={() => setPopup({ kind: "driver", load: l })}
              className="flex min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left disabled:cursor-default"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground">
                <Users className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <b className="block text-ui">No driver yet</b>
                {canWrite && !ended && <span className="block text-xs text-primary">Pick a driver</span>}
              </span>
            </button>
          );
        const name = l.driverName ?? l.vehicle?.name ?? l.driverPhone;
        return (
          <span className="flex min-w-0 items-start gap-2">
            <DriverAvatar name={l.driverName ?? l.vehicle?.name ?? "?"} className="size-8 text-xs" />
            <span className="grid min-w-0 gap-px">
              {broker && l.carrierName && <span className="text-2xs font-semibold text-muted-foreground [overflow-wrap:anywhere]">{l.carrierName}</span>}
              <b className="text-ui [overflow-wrap:anywhere]">{name}</b>
              {l.driverPhone && l.driverPhone !== name && <span className="text-2xs tabular-nums text-muted-foreground">{l.driverPhone}</span>}
              {l.coDriverPhone && <span className="text-2xs text-muted-foreground [overflow-wrap:anywhere]">+ {l.coDriverName ?? l.coDriverPhone} (team)</span>}
              <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                {l.trackingMode === "vehicle" ? <Cpu className="size-3 shrink-0" aria-hidden="true" /> : <Smartphone className="size-3 shrink-0" aria-hidden="true" />}
                <span className="[overflow-wrap:anywhere]">{l.trackingMode === "vehicle" ? `${l.vehicle?.name ?? "Truck"} tracker` : "Driver's phone"}</span>
              </span>
            </span>
          </span>
        );
      }
    },
    {
      id: "route",
      header: "Pickup → delivery",
      meta: { className: "align-top" },
      // A small timeline: pickup on top, delivery below, joined by a line; extra stops are counted between them.
      cell: ({ row: { original: l } }) => {
        const extra = l.intermediateStops.length;
        const stop = (s: LoadSummaryDto["pickup"], color: string, last: boolean) => (
          <span className="grid min-w-0 grid-cols-[8px_minmax(0,1fr)] gap-x-2 text-ui">
            <span className="flex flex-col items-center" aria-hidden="true">
              <i className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: color }} />
              {!last && <i className="mt-1 w-px flex-1 bg-border" />}
            </span>
            <span className={cn("min-w-0", !last && "pb-1.5")}>
              <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
                <b className="min-w-0 font-semibold [overflow-wrap:anywhere]">{shortPlace(s.name, s.address)}</b>
                {s.appointmentAt && <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">{stopTime(s, s.appointmentAt, t.timeFormat)}</span>}
              </span>
              {/* The full address, wrapped: nothing is cut off. */}
              {s.address && s.address !== shortPlace(s.name, s.address) && <span className="block text-2xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">{s.address}</span>}
              {!last && extra > 0 && (
                <span className="mt-1 inline-flex h-4 items-center rounded-full bg-muted px-1.5 text-3xs font-semibold text-muted-foreground">
                  + {extra} more stop{extra === 1 ? "" : "s"}
                </span>
              )}
            </span>
          </span>
        );
        return (
          <div className="min-w-0">
            {stop(l.pickup, "var(--color-stop-pickup)", false)}
            {stop(l.delivery, "var(--color-stop-delivery)", true)}
          </div>
        );
      }
    },
    {
      id: "where",
      header: "Where it is",
      meta: { width: "19%", hideBelow: 620, className: "align-top" },
      cell: ({ row: { original: l } }) => {
        const p = progress(l);
        const ended = ENDED.includes(l.status);
        const delivered = l.status === "delivered";
        const started = isOnRoad(l) || l.status === "at_pickup" || delivered;
        const bar = isLoadLate(l) ? "var(--color-status-stopped)" : delivered ? "var(--color-status-moving)" : "var(--color-status-progress)";
        return (
          <div className="grid min-w-0 gap-1.5">
            {/* 1. Status and how far along. */}
            <span className="flex min-w-0 items-center justify-between gap-2">
              <span className={cn("inline-flex h-5 min-w-0 items-center gap-1 rounded-full px-2 text-2xs font-semibold", statusPill(l))}>
                {isOnRoad(l) && <i className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
                {statusLabel(l)}
              </span>
              <span className="shrink-0 text-2xs tabular-nums text-muted-foreground" title={`${u.fmtDist(p.done / 1000, 0)} of ${u.fmtDist(p.total / 1000, 0)}`}>
                {started ? <b className="text-ui font-bold text-foreground">{Math.round(delivered ? 100 : p.pct)}%</b> : <>{u.fmtDist(p.total / 1000, 0)} trip</>}
              </span>
            </span>
            {/* 2. Progress bar: pickup on the left, delivery on the right. */}
            {started && (
              <span className="relative block h-1.5 rounded-full bg-muted" role="img" aria-label={`${Math.round(delivered ? 100 : p.pct)}% of the way`}>
                <span className="block h-full rounded-full" style={{ width: `${delivered ? 100 : p.pct}%`, background: bar }} />
                <span aria-hidden="true" className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-background shadow-sm" style={{ left: `clamp(6px, ${delivered ? 100 : p.pct}%, calc(100% - 6px))`, borderColor: bar }} />
              </span>
            )}
            {/* 3. Where it is now and what is left. */}
            {delivered ? (
              <span className="text-2xs text-muted-foreground">Arrived at delivery</span>
            ) : ended ? null : started ? (
              <span className="grid min-w-0 gap-0.5">
                <NowLine load={l} wrap />
                <span className="pl-4 text-2xs tabular-nums text-muted-foreground">
                  {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")} of {u.fmtDist(p.total / 1000, 0)} done
                </span>
                {/* How fresh this is, and anything that needs attention. */}
                {l.sharingStopped ? (
                  <span className="ml-4 inline-flex w-fit items-center gap-1 rounded-full bg-warning-soft px-1.5 text-2xs font-semibold text-warning">Driver paused sharing</span>
                ) : l.stale ? (
                  <span className="ml-4 inline-flex w-fit items-center gap-1 rounded-full bg-warning-soft px-1.5 text-2xs font-semibold text-warning">No recent location</span>
                ) : l.lastPosition ? (
                  <span className="pl-4 text-2xs text-muted-foreground">
                    {(l.lastPosition.speedKph ?? 0) >= 5 ? `${u.fmtSpeed(l.lastPosition.speedKph ?? 0)} · ` : "Stopped · "}
                    <RelativeTime iso={l.lastPosition.at} />
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-2xs text-muted-foreground">{noDriver(l) ? "Pick a driver to start tracking" : "Starts when the driver accepts"}</span>
            )}
          </div>
        );
      }
    },
    {
      id: "eta",
      header: "ETA",
      meta: { width: "10%", hideBelow: 780, className: "align-top" },
      cell: ({ row: { original: l } }) => {
        const e = etaText(l);
        return (
          <span className="grid min-w-0 gap-0.5">
            <span className={cn("text-ui leading-tight [overflow-wrap:anywhere]", e.tone === "muted" ? "text-muted-foreground" : "font-bold", e.tone === "success" && "text-success", e.tone === "danger" && "text-danger")}>{e.text}</span>
            {e.sub && <span className="text-2xs leading-tight text-muted-foreground [overflow-wrap:anywhere]">{e.sub}</span>}
          </span>
        );
      }
    },
    {
      id: "docs",
      header: "Docs",
      meta: { width: "8%", hideBelow: 900, className: "align-top" },
      cell: ({ row: { original: l } }) => {
        const pw = l.paperwork;
        const delivered = l.status === "delivered";
        return (
          <>
                        {pw && pw.requiredCount > 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPopup({ kind: "paperwork", load: l });
                            }}
                            className={cn("inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-0 px-2 text-2xs font-semibold tabular-nums", pw.missing > 0 && (delivered || l.status === "in_transit" || l.status === "at_delivery") ? "bg-danger-soft text-danger" : pw.missing > 0 ? "bg-muted text-muted-foreground" : "bg-success-soft text-success")}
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
          </>
        );
      }
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { width: "112px", className: "text-right align-top" },
      cell: ({ row: { original: l } }) => {
        const ended = ENDED.includes(l.status);
        return (
          <>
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
                              <DropdownMenuLabel className="text-2xs uppercase tracking-wide text-muted-foreground">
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
                              {/* When the tracker or phone missed a stop: say where the load really is. One line each, so the menu still fits a 768 px high screen. */}
                              {canWrite &&
                                manualStagesFor(l.status).map((stage) => (
                                  <DropdownMenuItem key={stage} onSelect={() => void setStage(l, stage)}>
                                    <Milestone aria-hidden="true" /> Set status: {LOAD_MANUAL_STAGE_LABEL[stage]}
                                  </DropdownMenuItem>
                                ))}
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
                              {canWrite && ended && (
                                <DropdownMenuItem onSelect={() => void archive(l, !l.archivedAt)}>
                                  <Archive aria-hidden="true" /> <MenuText title={l.archivedAt ? "Bring back to the list" : "Archive"} sub={l.archivedAt ? "Shows under All loads again" : "Off your lists; paperwork kept"} />
                                </DropdownMenuItem>
                              )}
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
          </>
        );
      }
    }
  ];

  return (
    <>
      <PageHeader
        icon={broker ? Package : Users}
        title={broker ? "Loads" : "Drivers & loads"}
        description={`${data.inWindow} load${data.inWindow === 1 ? "" : "s"} ${when === "week" ? "this week" : when === "today" ? "today" : "in all"} · ${onRoad} on the road${needDriver ? ` · ${needDriver} need${needDriver === 1 ? "s" : ""} a driver` : ""}`}
        actions={
          <>
            {canManageEmails && (
              <Button asChild variant="secondary">
                <Link href="/settings/organization#load-emails"><Mail /> Email settings</Link>
              </Button>
            )}
            <Button asChild variant="secondary">
              <a href={`/api/loads/export?${new URLSearchParams({ chip, when, sort, q }).toString()}`} download>
                <Download /> Export
              </a>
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
      {notice}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FilterTiles label="Filter loads" className="" keep={1} value={chip} onChange={(k) => set({ chip: k === "all" ? null : k })} options={CHIPS.map((c) => ({ value: c.k, label: c.label, count: counts[c.k], icon: c.icon, color: c.color }))} />
        <Segmented
          label="When"
          size="md"
          className="ml-auto"
          value={when}
          onChange={(k) => set({ when: k === "week" ? null : k })}
          options={[
            { value: "week", label: "This week" },
            { value: "today", label: "Today" },
            { value: "any", label: "All time" }
          ]}
        />
      </div>

      <Card className="min-w-0 overflow-hidden">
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
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-white px-3 text-sm font-semibold text-navy"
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

        <DataTable
          fit
          selection={{ selected: checked, onChange: setChecked, label: (l) => l.reference }}
          toolbar={
            <>
          <div className="w-full max-w-sm">
            <SearchInput
              value={q}
              onChange={(v) => set({ q: v || null })}
              placeholder="Search load, driver, truck or place…"
              label="Search loads"
              className="sm:w-full"
            />
          </div>
          <Select aria-label="Sort loads" className="w-auto" value={sort} onChange={(e) => set({ sort: e.target.value === "soonest" ? null : e.target.value })}>
            <option value="soonest">Sort: Soonest first</option>
            <option value="late">Sort: Most late first</option>
            <option value="ref">Sort: Load number</option>
            <option value="newest">Sort: Newest first</option>
            <option value="pickup">Sort: Pickup time</option>
            <option value="delivery">Sort: Delivery time</option>
          </Select>
            </>
          }
          columns={columns}
          data={rows}
          getRowId={(l) => l.id}
          total={data.total}
          page={data.page}
          pageSize={data.pageSize}
          loading={pending}
          sort=""
          direction="asc"
          onSort={() => undefined}
          onPage={(p) => set({ page: p })}
          onPageSize={(n) => set({ pageSize: n === 25 ? null : n })}
          onRowClick={(l) => setPopup({ kind: "quick", load: l })}
          rowLabel={(l) => `Open ${l.reference}`}
          rowClassName={(l) => isLoadLate(l) && !checked.has(l.id) && "bg-danger-soft/25"}
          mobileRow={(l) => <LoadCard load={l} label={statusLabel(l)} pill={statusPill(l)} eta={etaText(l)} />}
          empty={<EmptyState icon={Package} title={counts.all || q ? "No loads in this view" : "No loads yet"} description={counts.all || q ? "Try another filter or search, or All time." : "Create a load and give it to one of your drivers."} />}
          footer={data.truncated ? `Showing the latest ${data.inWindow.toLocaleString("en-US")} loads. Search to find older ones.` : "Driving now → ETA soonest first. Late and missing paperwork stand out in red."}
        />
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
      {sub && <span className="truncate text-2xs font-normal text-muted-foreground">{sub}</span>}
    </span>
  );
}

/** Phone layout: one card per load with the same facts as the table row. */
function LoadCard({ load: l, label, pill, eta }: { load: LoadSummaryDto; label: string; pill: string; eta: { text: string; tone: "success" | "danger" | "muted"; sub?: string } }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="flex min-w-0 items-center gap-2">
        <b className="min-w-0 flex-1 truncate text-sm text-primary">{l.reference}</b>
        <span className={cn("inline-flex h-5 shrink-0 items-center rounded-full px-2 text-2xs font-semibold", pill)}>{label}</span>
      </span>
      <span className="truncate text-xs text-muted-foreground">{l.driverName ?? l.vehicle?.name ?? l.driverPhone ?? "No driver yet"}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-ui">
        <i className="size-2 shrink-0 rounded-full bg-stop-pickup" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{shortPlace(l.pickup.name, l.pickup.address)}</span>
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-ui">
        <i className="size-2 shrink-0 rounded-full bg-stop-delivery" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{shortPlace(l.delivery.name, l.delivery.address)}</span>
        <span className={cn("shrink-0 text-xs font-bold", eta.tone === "success" && "text-success", eta.tone === "danger" && "text-danger", eta.tone === "muted" && "font-normal text-muted-foreground")}>{eta.text}</span>
      </span>
      <NowLine load={l} />
    </div>
  );
}
