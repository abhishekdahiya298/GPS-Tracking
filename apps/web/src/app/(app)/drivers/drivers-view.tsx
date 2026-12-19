"use client";
import { cityOf } from "@rio-gps/core/driver-miles";
import { csvFile, DRIVER_APP_WORD, DRIVER_RECORD_WORD, statusWord } from "@rio-gps/core/csv";
import { ink } from "@/lib/ink";
import { DRIVER_STATUS_COLOR, DRIVER_STATUS_LABEL, driverLastSeen, driverStatus, noSignalReason, sinceText, type DriverStatusKey } from "@rio-gps/core/driver-status";
import type { ColumnDef } from "@tanstack/react-table";
import { Archive, CircleHelp, ArchiveRestore, ArrowRight, Car, ChevronDown, Hourglass, Layers, MapPinOff, PackageOpen, SmartphoneNfc, Unplug, MessageSquare, MoreHorizontal, PackagePlus, Download, History, IdCard, LocateFixed, Map as MapIcon, MapPin, Satellite, Navigation, Package, Pencil, Phone, Plus, RefreshCw, Send, Trash2, UserMinus, UserPlus, Users } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AssignLoadDialog } from "./assign-load-dialog";
import { LoadStatusPill } from "@/components/app/load-status-pill";
import { NewLoadDialog } from "../loads/new-load-dialog";
import { Battery } from "./driver-app-bits";
import { InviteDriversDialog } from "./invite-drivers-dialog";
import { LicenceDialog, licenseDays } from "./licence-dialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { FilterTiles } from "@/components/app/list-kit";
import { DataTable, type ColumnMeta } from "@/components/app/data-table";
import { RelativeTime } from "@/components/app/local-time";
import { PageHeader } from "@/components/app/page-header";
import { SearchInput } from "@/components/app/search-input";
import { EmptyState } from "@/components/app/states";
import { useListParams } from "@/components/app/use-list-params";
import { useUnits } from "@/components/app/units-context";
import { VehiclePicture } from "@/components/app/vehicle-picture";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { DriverListQuery, DriverRow } from "@/lib/drivers";
import { asVehicleType, VEHICLE_TYPE_LABEL } from "@/lib/schemas/vehicle";
import { DriverFormDialog, type VehicleOption } from "./driver-form-dialog";
import { DensityToggle, useDensity } from "@/components/app/vehicle-tags";
import { useNow, useTime } from "@/components/app/time-context";
import { cn } from "@/lib/cn";
import { shortPlace } from "@/lib/load-meta";
import { Select } from "@/components/ui/input";
import { placeText, useAddressState } from "@/lib/use-address";

/** Where the driver is: full address, and whether it comes from the truck's tracker or the phone. */
/** "Driving · 46 mph", "Stopped · 2 h", "No signal · last seen 3 h ago", "Location off · last seen 47 min ago", "Waiting for app". */
function DriverStatusPill({ k, tail }: { k: DriverStatusKey; tail: string | null }) {
  const color = DRIVER_STATUS_COLOR[k];
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-bold" style={{ color: ink(color), background: `color-mix(in srgb, ${color} 12%, var(--color-background))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 32%, transparent)` }}>
      <span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: color }} />
      {DRIVER_STATUS_LABEL[k]}
      {tail ? ` · ${tail}` : ""}
    </span>
  );
}

/**
 * Instead of a bare "No signal": the likely reason from what the phone last reported, with what
 * to ask the driver (hover, or read aloud by screen readers).
 */
function NoSignalWhy({ d }: { d: DriverRow }) {
  const why = noSignalReason({ permission: d.app.permission, batteryPct: d.app.batteryPct, charging: d.app.charging, platform: d.app.platform, lastSpeedKph: d.app.speedKph });
  return (
    <span className="flex min-w-0 items-start gap-1 text-xs leading-4 text-warning" title={why.action}>
      <CircleHelp className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {why.reason}
        <span className="sr-only">. {why.action}</span>
      </span>
    </span>
  );
}

/** One status per driver: the truck's tracker while it reports, otherwise the phone. */
function driverNow(d: DriverRow, now: number) {
  return driverStatus({
    appState: d.app.state,
    lastReportAt: d.app.lastReportAt,
    position: d.where?.source === "phone" ? { at: d.where.at, speedKph: d.app.speedKph } : null,
    truck: d.vehicle?.live ?? null
  }, now);
}

function DriverWhere({ d }: { d: DriverRow }) {
  const w = d.where;
  const a = useAddressState(w ? w.latitude : null, w ? w.longitude : null, false);
  if (!w) return null;
  const text = placeText(a, w.latitude, w.longitude);
  const truck = d.vehicle?.name ?? "Truck";
  // One line (rows stay the same height): where, then how and when as a tooltip and short tail.
  const how = w.source === "tracker" ? (w.phoneOff ? `From ${truck} · phone off` : truck) : "Phone";
  return (
    <span className={cn("flex min-w-0 items-start gap-1 text-xs leading-4", w.source === "tracker" && w.phoneOff ? "text-danger" : "text-foreground")} title={`${a.address?.label ?? text} · ${how}`}>
      {w.source === "tracker" ? <Satellite className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden="true" /> : <MapPin className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden="true" />}
      {/* The whole address, wrapped: nothing is cut off. */}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {text}
        <span className="whitespace-nowrap text-2xs text-muted-foreground">
          {" "}· <RelativeTime iso={w.at} />
        </span>
      </span>
    </span>
  );
}

type Data = { items: DriverRow[]; total: number; page: number; pageSize: number; counts: Record<DriverListQuery["state"], number> };
type Can = { create: boolean; update: boolean; remove: boolean; map: boolean; loads: boolean; /** Driver documents (carriers only). */ docs?: boolean };

const LINK_CHIP: Record<string, { label: string; cls: string; title: string }> = {
  pending: { label: "Request pending", cls: "bg-warning-soft text-warning", title: "Waiting for the driver to accept in the RIO GPS app" },
  declined: { label: "Declined", cls: "bg-danger-soft text-danger", title: "The driver declined. You can ask again." },
  left: { label: "Left", cls: "bg-muted text-muted-foreground", title: "The driver stopped working with you in the app. You can ask again." }
};

/** The Drivers list as CSV, with the words the list shows ("Active", "No app yet"), never internal codes. */
function toCsv(rows: DriverRow[]): string {
  const head = ["Name", "Phone", "Email", "Status", "In app", "Vehicle", "Load", "Licence", "Licence expires"];
  return csvFile(head, rows.map((d) => [d.name, d.phone, d.email, statusWord(DRIVER_RECORD_WORD, d.status), statusWord(DRIVER_APP_WORD, d.link.state === "active" ? d.app.state : d.link.state), d.vehicle?.name, d.load?.reference, d.licenseNumber, d.licenseExpiresOn]));
}

const AVATAR = ["#1d4ed8", "#0f766e", "#6d28d9", "#b45309", "#be185d", "#0369a1", "#15803d", "#c2410c"];
const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
const hue = (n: string) => AVATAR[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR.length]!;


/** "Nov 24" this year, "Nov 24, 2025" for another year: short enough for one line. */
function sinceDay(day: string): string {
  const year = String(new Date().getFullYear());
  return day.endsWith(`, ${year}`) ? day.slice(0, -(year.length + 2)) : day;
}

/**
 * The driver's picture (set by the driver in the app; GET /api/drivers/{id}/photo with the
 * signed-in cookie, versioned so the browser keeps it until it changes), else their initials.
 */
export function DriverAvatar({ name, className = "size-9 text-sm", photo }: { name: string; className?: string; /** The driver's id and photo version, when they set a picture. */ photo?: { id: string; version: number | null | undefined } | null }) {
  const c = hue(name);
  if (photo?.version)
    // eslint-disable-next-line @next/next/no-img-element -- a private, cookie-authorized file; next/image can't fetch it.
    return <img src={`/api/drivers/${photo.id}/photo?v=${photo.version}`} alt="" aria-hidden="true" loading="lazy" className={`shrink-0 rounded-full object-cover ${className}`} />;
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full font-semibold text-white ${className}`} style={{ background: `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 65%, #000))` }}>
      {initials(name)}
    </span>
  );
}

/** Drivers and the vehicle each one drives now, with quick assign / reassign. */
export function DriversView({ data, query, can, vehicles, joinCode = null, openInvite = false, companyName, smsReady }: { data: Data; query: DriverListQuery; can: Can; vehicles: VehicleOption[]; joinCode?: string | null; openInvite?: boolean; companyName: string; smsReady: boolean }) {
  const [invite, setInvite] = useState<null | { prefill?: { id: string; name: string; phone: string | null }[] }>(openInvite ? {} : null);
  const u = useUnits();
  const router = useRouter();
  const { set, refresh, pending } = useListParams();
  const [form, setForm] = useState<{ driver: DriverRow | null } | null>(null);
  const [archiving, setArchiving] = useState<DriverRow | null>(null);
  const [deleting, setDeleting] = useState<DriverRow | null>(null);
  const [freeing, setFreeing] = useState<DriverRow | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [assigning, setAssigning] = useState<DriverRow | null>(null);
  const [assignQueue, setAssignQueue] = useState<DriverRow[]>([]);
  const [newLoad, setNewLoad] = useState<DriverRow | null>(null);
  const [licence, setLicence] = useState<DriverRow | null>(null);
  const [bulkRemove, setBulkRemove] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const picked = data.items.filter((d) => checked.has(d.id));

  async function askAgain(d: DriverRow) {
    try {
      await api(`/api/drivers/${d.id}/request`, { method: "POST" });
      toast.success(`Asked ${d.name} again. They'll see it in the RIO GPS app.`);
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
  async function askLocation(d: DriverRow) {
    try {
      await api(`/api/drivers/${d.id}/ask-location`, { method: "POST", json: {} });
      toast.success(`Asked ${d.name} to turn on location`);
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
  async function runBulk(label: string, list: DriverRow[], fn: (d: DriverRow) => Promise<unknown>) {
    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    for (const d of list) {
      try {
        await fn(d);
        ok++;
      } catch {
        failed.push(d.name);
      }
    }
    setBulkBusy(false);
    if (ok) toast.success(`${label}: ${ok} driver${ok === 1 ? "" : "s"}`);
    if (failed.length) toast.error(`Couldn't do it for ${failed.slice(0, 3).join(", ")}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""}`);
    setChecked(new Set());
    refresh();
  }
  function exportCsv(list: DriverRow[]) {
    const blob = new Blob([toCsv(list)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `drivers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  const [density, setDensity] = useDensity("drivers");
  const time = useTime();
  // One clock for every row: the server's render time while hydrating, then the browser's
  // (otherwise "12 min" on the server vs "13 min" in the browser is React error #418).
  const now = useNow();
  const c = data.counts;
  const filtered = query.search !== "" || query.state !== "active";

  const columns = useMemo<ColumnDef<DriverRow, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Driver",
        meta: { sortKey: "name", width: "18%" } satisfies ColumnMeta,
        cell: ({ row: { original: d } }) => (
          <div className={cn("flex min-w-0 items-center gap-3", d.status === "inactive" && "opacity-60")}>
            <span className="relative shrink-0">
              <DriverAvatar name={d.name} photo={{ id: d.id, version: d.photoVersion }} className="size-8 text-xs" />
              <span title={d.status === "active" ? "Active" : "Archived"} className={cn("absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-background", d.status === "active" ? "bg-success" : "bg-muted-foreground/60")} />
            </span>
            <div className="min-w-0">
              {/* Long names wrap to two lines instead of "Abhishek Dahiya…" (same rule as the app). */}
              <p className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold leading-snug text-foreground">
                <span className="line-clamp-2 min-w-0 break-words" title={d.name}>
                  {d.name}
                </span>
                {d.status === "inactive" && <span className="inline-flex h-[18px] items-center rounded-full bg-muted px-1.5 text-2xs font-bold text-muted-foreground">Archived</span>}
                {d.status === "active" && LINK_CHIP[d.link.state] && (
                  <span title={LINK_CHIP[d.link.state]!.title} className={cn("inline-flex h-[18px] shrink-0 items-center rounded-full px-1.5 text-2xs font-bold", LINK_CHIP[d.link.state]!.cls)}>
                    {LINK_CHIP[d.link.state]!.label}
                  </span>
                )}
              </p>
              <p className="m-0 flex items-center gap-1 truncate text-xs text-muted-foreground">
                {d.phone ? (
                  <a href={`tel:${d.phone}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-muted-foreground no-underline hover:text-primary">
                    <Phone className="size-3" aria-hidden="true" />
                    {d.phone}
                  </a>
                ) : (
                  (d.email ?? "No phone")
                )}
              </p>
            </div>
          </div>
        )
      },
      {
        id: "vehicle",
        header: "Vehicle now",
        meta: { sortKey: "vehicle", width: "15%", hideBelow: 520 } satisfies ColumnMeta,
        cell: ({ row: { original: d } }) =>
          d.vehicle ? (
            <Link href={`/vehicles/${d.vehicle.id}`} onClick={(e) => e.stopPropagation()} className="flex min-w-0 items-center gap-2.5 text-foreground no-underline hover:underline" title={VEHICLE_TYPE_LABEL[asVehicleType(d.vehicle.type)]}>
              {/* On small laptops the picture gives its room to the name (owner, 2026-12-17: names were cut). */}
              <VehiclePicture type={d.vehicle.type} state={d.vehicle.moving ? "moving" : d.vehicle.deviceId ? "stopped" : undefined} className="h-8 w-11 shrink-0 max-xl:hidden" />
              <span className="grid min-w-0">
                {/* Long names wrap to two lines instead of "TRUCK-2…" (same rule as driver names). */}
                <span className="line-clamp-2 break-words font-semibold leading-snug" title={d.vehicle.name}>
                  {d.vehicle.name}
                </span>
                <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                  <span className="leading-4">{d.assignedAt ? `since ${sinceDay(time.date(d.assignedAt))}` : "Assigned"}</span>
                </span>
              </span>
            </Link>
          ) : d.status === "active" && can.update ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={(e) => {
                e.stopPropagation();
                setForm({ driver: d });
              }}
            >
              <Car /> Assign vehicle
            </Button>
          ) : (
            <span className="text-muted-foreground">—</span>
          )
      },
      {
        id: "now",
        header: "Now · where",
        // Takes the room left over, so the full location fits on small laptops.
        meta: {} satisfies ColumnMeta,
        cell: ({ row: { original: d } }) => {
          if (d.status === "inactive") return <span className="text-xs text-muted-foreground">Off</span>;
          if (d.link.state !== "active") return <span className="text-xs text-muted-foreground">{d.link.state === "pending" ? "Not sharing until they accept" : "Not sharing with you"}</span>;
          const where = <DriverWhere d={d} />;
          // The truck's tracker first while it reports, otherwise the driver's phone (core driver-status).
          const st = driverNow(d, now);
          const tail = st.key === "driving" ? u.fmtSpeed((st.source === "tracker" ? d.vehicle?.speedKph : d.app.speedKph) ?? 0) : st.key === "stopped" ? sinceText(st.since, now) : driverLastSeen(st, d.where?.at ?? null, now);
          return (
            <span className="grid min-w-0 gap-1">
              <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                <DriverStatusPill k={st.key} tail={tail && tail !== "just now" ? tail : null} />
                {(d.app.state === "sharing" || d.app.state === "stale") && <Battery pct={d.app.batteryPct} charging={d.app.charging} />}
              </span>
              {st.key === "no_signal" && <NoSignalWhy d={d} />}
              {where}
            </span>
          );
        }
      },
      {
        id: "load",
        header: "Load",
        meta: { width: "20%", hideBelow: 700 } satisfies ColumnMeta,
        cell: ({ row: { original: d } }) =>
          d.load ? (
            <div className="grid min-w-0 gap-1">
              <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1" onClick={(e) => e.stopPropagation()}>
                <Link href={`/loads/${d.load.id}`} className="flex min-w-0 items-center gap-1.5 text-foreground no-underline hover:underline">
                  <Package className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <b className="truncate text-primary">{d.load.reference}</b>
                </Link>
                {/* The status is the control: people who can change loads set the stage right here. */}
                <LoadStatusPill load={d.load} canWrite={can.loads} />
              </span>
              {/* Town to town on one line; the full names and addresses are in the hover text. */}
              <span className="flex min-w-0 items-center gap-x-1 text-xs text-muted-foreground" title={`${[d.load.pickup.name, d.load.pickup.address].filter(Boolean).join(", ")}  →  ${[d.load.delivery.name, d.load.delivery.address].filter(Boolean).join(", ")}`}>
                <i className="size-2 shrink-0 rounded-full bg-stop-pickup" aria-hidden="true" />
                <span className="min-w-0 truncate">{cityOf(d.load.pickup.address) ?? shortPlace(d.load.pickup.name, d.load.pickup.address)}</span>
                <ArrowRight className="size-3 shrink-0" aria-label="to" />
                <i className="size-2 shrink-0 rounded-full bg-stop-delivery" aria-hidden="true" />
                <span className="min-w-0 truncate">{cityOf(d.load.delivery.address) ?? shortPlace(d.load.delivery.name, d.load.delivery.address)}</span>
              </span>
            </div>
          ) : d.request ? (
            // Sent but not accepted yet: not the driver's load until they say yes in the app.
            <Link href={`/loads/${d.request.id}`} onClick={(e) => e.stopPropagation()} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground no-underline hover:underline">
              <Package className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Request sent · <b className="text-primary">{d.request.reference}</b>
              </span>
            </Link>
          ) : d.status === "active" && can.loads ? (
            <span onClick={(e) => e.stopPropagation()}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={`Add a load for ${d.name}`} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-primary/40 bg-primary-soft/60 pl-2.5 pr-2 text-ui font-semibold text-primary transition-colors hover:border-primary hover:bg-primary-soft">
                    <Plus className="size-3.5" aria-hidden="true" /> Add load
                    <span className="h-4 w-px bg-primary/25" aria-hidden="true" />
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuItem onSelect={() => setNewLoad(d)}>
                    <PackagePlus aria-hidden="true" /> New load for {d.name.split(" ")[0]}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setAssigning(d)}>
                    <Package aria-hidden="true" /> Pick an open load
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">No load</span>
          )
      },
      {
        id: "license",
        header: "Licence",
        meta: { sortKey: "license", hideable: true, label: "Licence", width: "128px", hideBelow: 940 } satisfies ColumnMeta,
        cell: ({ row: { original: d } }) => {
          const days = licenseDays(d.licenseExpiresOn, time.dayKey(now));
          const label = days == null ? (d.licenseNumber ? "On file" : "Add") : days < 0 ? "Expired" : days <= 30 ? `${days} day${days === 1 ? "" : "s"} left` : "Valid";
          const tone = days == null ? "border border-dashed border-border bg-background text-muted-foreground" : days < 0 ? "bg-danger-soft text-danger" : days <= 30 ? "bg-warning-soft text-warning" : "border border-border bg-background text-foreground/80";
          if (days == null && !d.licenseNumber && !can.update && !can.docs) return <span className="text-xs text-muted-foreground">—</span>;
          const chip = (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLicence(d);
              }}
              title={[d.licenseNumber ? `Licence ${d.licenseNumber}` : null, d.licenseExpiresOn ? `expires ${time.date(`${d.licenseExpiresOn}T12:00:00Z`)}` : null, can.docs ? "Open licence and documents" : "Open licence"].filter(Boolean).join(" · ")}
              className={cn("inline-flex h-6 max-w-full cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-2 text-2xs font-bold transition-[filter] hover:brightness-95", tone)}
            >
              <IdCard className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          );
          return d.licenseExpiresOn ? (
            <span className="grid justify-items-start gap-0.5">
              {chip}
              <span className="pl-1 text-2xs text-muted-foreground">{time.date(`${d.licenseExpiresOn}T12:00:00Z`)}</span>
            </span>
          ) : (
            chip
          );
        }
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Manage</span>,
        meta: { className: "whitespace-nowrap text-right", width: "52px" } satisfies ColumnMeta,
        cell: ({ row: { original: d } }) => {
          const mapId = d.status === "active" && d.app.state !== "no_app" && d.app.state !== "signed_out" ? d.app.phoneDeviceId : null;
          const linkOpen = d.link.state === "active";
          const first = d.name.split(" ")[0];
          const quick: { label: string; icon: typeof Phone; href?: string; onSelect?: () => void }[] = [
            ...(d.phone ? [{ label: "Call", icon: Phone, href: `tel:${d.phone}` }] : []),
            ...(can.map && mapId && linkOpen ? [{ label: "Map", icon: MapIcon, href: `/map?view=drivers&focus=${mapId}` }] : []),
            ...(can.map && (d.vehicle?.deviceId ?? mapId) ? [{ label: "Trips", icon: History, href: `/trips?driver=${d.id}` }] : []),
            ...(can.update ? [{ label: "Edit", icon: Pencil, onSelect: () => setForm({ driver: d }) }] : [])
          ];
          return (
            <span onClick={(e) => e.stopPropagation()}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="secondary" aria-label={`Manage ${d.name}`} title="Manage">
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-[228px] p-1.5">
                  {quick.length > 0 && (
                    <>
                      <div className="grid gap-1 pb-1.5" style={{ gridTemplateColumns: `repeat(${quick.length}, minmax(0, 1fr))` }}>
                        {quick.map((q) => (
                          <DropdownMenuItem key={q.label} asChild={Boolean(q.href)} onSelect={q.onSelect} className="flex-col justify-center gap-0.5 rounded-lg bg-muted/60 px-0 py-1.5 text-2xs font-semibold text-primary">
                            {q.href ? (
                              <a href={q.href}>
                                <q.icon className="size-4" aria-hidden="true" />
                                {q.label}
                              </a>
                            ) : (
                              <>
                                <q.icon className="size-4" aria-hidden="true" />
                                {q.label}
                              </>
                            )}
                          </DropdownMenuItem>
                        ))}
                      </div>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  {can.loads && d.status === "active" && (
                    <>
                      <DropdownMenuItem onSelect={() => setNewLoad(d)}>
                        <PackagePlus aria-hidden="true" /> New load for {first}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setAssigning(d)}>
                        <Package aria-hidden="true" /> {d.load ? "Assign another load" : "Pick an open load"}
                      </DropdownMenuItem>
                    </>
                  )}
                  {can.update && d.status === "active" && (
                    <DropdownMenuItem onSelect={() => setForm({ driver: d })}>
                      <Car aria-hidden="true" /> <span className="truncate">{d.vehicle ? `Change vehicle · ${d.vehicle.name}` : "Assign vehicle"}</span>
                    </DropdownMenuItem>
                  )}
                  {can.update && d.vehicle && (
                    <DropdownMenuItem onSelect={() => setFreeing(d)}>
                      <UserMinus aria-hidden="true" /> Take off vehicle
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => setLicence(d)}>
                    <IdCard aria-hidden="true" /> {can.docs ? "Licence & documents" : "Licence"}
                  </DropdownMenuItem>
                  {can.update && d.status === "active" && linkOpen && can.map && d.app.state !== "no_app" && d.app.state !== "signed_out" && d.app.canNotify && (
                    <DropdownMenuItem onSelect={() => askLocation(d)}>
                      <LocateFixed aria-hidden="true" /> Ask to turn on location
                    </DropdownMenuItem>
                  )}
                  {can.update && d.status === "active" && d.phone && (d.link.state === "declined" || d.link.state === "left" || d.link.state === "pending") && (
                    <DropdownMenuItem onSelect={() => askAgain(d)}>
                      <RefreshCw aria-hidden="true" /> {d.link.state === "pending" ? "Remind to accept" : "Ask again"}
                    </DropdownMenuItem>
                  )}
                  {can.create && d.status === "active" && (d.app.state === "no_app" || d.app.state === "signed_out") && (
                    <DropdownMenuItem onSelect={() => setInvite({ prefill: [{ id: d.id, name: d.name, phone: d.phone }] })}>
                      <Send aria-hidden="true" /> Send app link
                    </DropdownMenuItem>
                  )}
                  {can.update && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => setArchiving(d)}>
                        {d.status === "active" ? <><Archive aria-hidden="true" /> Archive driver</> : <><ArchiveRestore aria-hidden="true" /> Restore driver</>}
                      </DropdownMenuItem>
                    </>
                  )}
                  {can.remove && d.status === "inactive" && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => setDeleting(d)}>
                        <Trash2 aria-hidden="true" /> Delete permanently
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          );
        }
      }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [can, u, time, now]
  );

  return (
    <>
      <PageHeader
        icon={Users}
        title="Drivers & loads"
        description={`${c.active ?? 0} driver${c.active === 1 ? "" : "s"} · ${c.sharing ?? 0} sharing now${can.loads ? ` · ${c.no_load ?? 0} without a load` : ""}${c.location_off ? ` · ${c.location_off} location off` : ""}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => exportCsv(data.items)}>
              <Download /> Export
            </Button>
            {can.create && (
              <>
                <Button variant="secondary" onClick={() => setInvite({})}>
                  <UserPlus /> Add by phone
                </Button>
                <Button onClick={() => setForm({ driver: null })}>
                  <Plus /> Add driver
                </Button>
              </>
            )}
          </>
        }
      />
      {invite && <InviteDriversDialog companyName={companyName} code={joinCode} vehicles={vehicles} smsReady={smsReady} prefill={invite.prefill} onClose={() => setInvite(null)} onDone={refresh} />}
      <FilterTiles
        keep={3}
        label="Filter drivers"
        value={query.state}
        onChange={(state) => set({ state: state === "active" ? null : state })}
        options={[
          { value: "active", label: "Active", count: c.active ?? 0, icon: Users, color: "#133a8f" },
          { value: "all", label: "All records", count: c.all ?? 0, icon: Layers, color: "#133a8f" },
          { value: "inactive", label: "Archived", count: c.inactive ?? 0, icon: Archive, color: "#64748b" },
          { value: "driving", label: "Driving", count: c.driving ?? 0, icon: Navigation, color: "#15803d" },
          ...(can.loads ? [{ value: "no_load" as const, label: "No load", count: c.no_load ?? 0, icon: PackageOpen, color: "#c2410c" }] : []),
          { value: "location_off", label: "Location off", count: c.location_off ?? 0, icon: MapPinOff, color: "#b91c1c" },
          { value: "license", label: "Licence due", count: c.license ?? 0, icon: IdCard, color: "#b91c1c" },
          { value: "unassigned", label: "No vehicle", count: c.unassigned ?? 0, icon: Unplug, color: "#c2410c" },
          { value: "pending", label: "Pending", count: c.pending ?? 0, icon: Hourglass, color: "#64748b" },
          { value: "no_app", label: "No app yet", count: c.no_app ?? 0, icon: SmartphoneNfc, color: "#64748b" }
        ]}
      />
      {picked.length > 0 && (
        <div role="toolbar" aria-label="Selected drivers" className="sticky top-16 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-[linear-gradient(120deg,#0a2463,#12357f)] px-4 py-2.5 text-white shadow-pop animate-in fade-in-0 slide-in-from-top-1">
          <span className="flex items-center gap-2 text-sm font-semibold">
            <span className="grid size-5 place-items-center rounded bg-white text-2xs font-bold text-navy">✓</span>
            {picked.length} driver{picked.length === 1 ? "" : "s"} selected
          </span>
          <span className="flex-1" />
          {can.loads && picked.some((d) => d.status === "active" && !d.load) && (
            <BulkButton
              primary
              onClick={() => {
                const q = picked.filter((d) => d.status === "active" && !d.load);
                setAssignQueue(q.slice(1));
                setAssigning(q[0]!);
              }}
            >
              <Package className="size-4" aria-hidden="true" /> Assign loads
            </BulkButton>
          )}
          {can.update && (
            <BulkButton disabled={bulkBusy} onClick={() => runBulk("Asked to turn on location", picked.filter((d) => d.status === "active" && d.link.state === "active" && d.app.canNotify), (d) => api(`/api/drivers/${d.id}/ask-location`, { method: "POST", json: {} }))}>
              <Navigation className="size-4" aria-hidden="true" /> Ask to turn on location
            </BulkButton>
          )}
          {can.update && picked.some((d) => d.link.state !== "active" && d.phone) && (
            <BulkButton disabled={bulkBusy} onClick={() => runBulk("Asked again", picked.filter((d) => d.link.state !== "active" && d.phone), (d) => api(`/api/drivers/${d.id}/request`, { method: "POST" }))}>
              <RefreshCw className="size-4" aria-hidden="true" /> Ask again
            </BulkButton>
          )}
          {picked.some((d) => d.phone) && (
            <a href={`sms:${picked.map((d) => d.phone).filter(Boolean).join(",")}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/12 px-3 text-sm font-semibold text-white no-underline ring-1 ring-white/25 hover:bg-white/20">
              <MessageSquare className="size-4" aria-hidden="true" /> Message
            </a>
          )}
          <BulkButton onClick={() => exportCsv(picked)}>
            <Download className="size-4" aria-hidden="true" /> Export
          </BulkButton>
          {can.update && picked.every(d => d.status === "active") && (
            <BulkButton onClick={() => setBulkRemove(true)} danger>
              <Archive className="size-4" aria-hidden="true" /> Archive
            </BulkButton>
          )}
          <button type="button" onClick={() => setChecked(new Set())} className="h-8 cursor-pointer rounded-lg border-0 bg-transparent px-2 text-sm font-semibold text-white/80 hover:text-white">
            Clear
          </button>
        </div>
      )}
      <Card className="min-w-0">
        <DataTable
          columns={columns}
          data={data.items}
          getRowId={(d) => d.id}
          total={data.total}
          page={data.page}
          pageSize={data.pageSize}
          sort={query.sort}
          direction={query.direction}
          onSort={(sort, direction) => set({ sort, direction })}
          onPage={(page) => set({ page })}
          onPageSize={(pageSize) => set({ pageSize })}
          onRowClick={(d) => router.push(`/drivers/${d.id}`)}
          rowLabel={(d) => `Open ${d.name}'s record`}
          mobileRow={(d) => {
            const st = driverNow(d, now);
            const live = d.status === "active" && d.link.state === "active";
            return (
              <div className={cn("flex min-w-0 items-start gap-3", d.status === "inactive" && "opacity-60")}>
                <DriverAvatar name={d.name} photo={{ id: d.id, version: d.photoVersion }} className="size-9 shrink-0 text-xs" />
                <div className="grid min-w-0 flex-1 gap-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <b className="line-clamp-2 min-w-0 flex-1 break-words text-sm leading-snug">{d.name}</b>
                    {live ? <DriverStatusPill k={st.key} tail={null} /> : <span className="text-2xs font-semibold text-muted-foreground">{d.status === "inactive" ? "Archived" : "Not sharing"}</span>}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{[d.phone, d.vehicle?.name].filter(Boolean).join(" · ") || "No vehicle"}</span>
                  {live && st.key === "no_signal" && <NoSignalWhy d={d} />}
                  {live && <DriverWhere d={d} />}
                </div>
              </div>
            );
          }}
          loading={pending}
          fit
          selection={{ selected: checked, onChange: setChecked, label: (d) => d.name }}
          density={density}
          toolbar={
            <>
              <SearchInput value={query.search} onChange={(search) => set({ search })} placeholder="Search name, phone, licence or vehicle…" label="Search drivers" />
              <Select
                aria-label="Sort drivers"
                className="w-auto min-w-[11rem]"
                value={`${query.sort}:${query.direction}`}
                onChange={(e) => {
                  const [sort, direction] = e.target.value.split(":");
                  set({ sort: sort!, direction: direction! });
                }}
              >
                <option value="driving:asc">Sort: Driving first</option>
                <option value="name:asc">Sort: Name A–Z</option>
                <option value="vehicle:asc">Sort: Vehicle</option>
                <option value="license:asc">Sort: Licence expiry</option>
              </Select>
              <span className="hidden flex-1 md:block" />
              <DensityToggle value={density} onChange={setDensity} />
            </>
          }
          empty={
            <EmptyState
              icon={IdCard}
              title={filtered ? "No drivers match" : "No drivers yet"}
              description={filtered ? "Try another search or filter." : "Add your drivers and the vehicle each one drives. Their name then shows on the live map, vehicles and trips."}
              action={
                !filtered && can.create ? (
                  <Button onClick={() => setForm({ driver: null })}>
                    <Plus /> Add driver
                  </Button>
                ) : undefined
              }
            />
          }
        />
      </Card>
      <p className="m-0 mt-2 text-right text-xs text-muted-foreground">
        One <b>Manage</b> button per row; everything else is in its menu, or in the bar above when you select drivers. Click a row for the driver&apos;s profile.
      </p>
      {assigning && (
        <AssignLoadDialog
          key={assigning.id}
          driver={{ id: assigning.id, name: assigning.name, phone: assigning.phone, vehicle: assigning.vehicle, hasTracker: Boolean(assigning.vehicle?.deviceId), position: assigning.where ? { latitude: assigning.where.latitude, longitude: assigning.where.longitude } : null }}
          onClose={() => {
            // Bulk "Assign loads": one driver after another.
            const [next, ...rest] = assignQueue;
            setAssignQueue(rest);
            setAssigning(next ?? null);
            if (!next) setChecked(new Set());
          }}
          onDone={refresh}
        />
      )}
      {newLoad && (
        <NewLoadDialog
          driver={{
            id: newLoad.id,
            name: newLoad.name,
            phone: newLoad.phone,
            vehicle: newLoad.vehicle ? { id: newLoad.vehicle.id, name: newLoad.vehicle.name } : null,
            hasTracker: Boolean(newLoad.vehicle?.deviceId),
            hasApp: newLoad.app.state !== "no_app" && newLoad.app.state !== "signed_out",
            position: newLoad.where ? { latitude: newLoad.where.latitude, longitude: newLoad.where.longitude } : null,
            status: newLoad.vehicle?.moving ? "driving" : newLoad.load ? undefined : "free now"
          }}
          onClose={() => setNewLoad(null)}
          onCreated={refresh}
        />
      )}
      <ConfirmDialog
        open={bulkRemove}
        onOpenChange={setBulkRemove}
        title={`Archive ${picked.length} driver${picked.length === 1 ? "" : "s"}?`}
        description="Location sharing stops and vehicle assignments end. Records and documents stay available under Archived. Reassign any open loads separately."
        confirmLabel="Archive"
        destructive
        onConfirm={async () => {
          setBulkRemove(false);
          await runBulk("Archived", picked, (d) => api(`/api/drivers/${d.id}`, { method: "PATCH", json: { status: "inactive" } }));
        }}
      />
      {licence && (
        <LicenceDialog
          driver={licence}
          docs={Boolean(can.docs)}
          canEdit={can.update}
          onClose={() => setLicence(null)}
          onEdit={() => {
            setForm({ driver: licence });
            setLicence(null);
          }}
        />
      )}
      {form && <DriverFormDialog open onOpenChange={(o) => !o && setForm(null)} driver={form.driver} vehicles={vehicles} onSaved={refresh} />}
      <ConfirmDialog
        open={!!freeing}
        onOpenChange={(o) => !o && setFreeing(null)}
        title={`Take ${freeing?.name ?? ""} off ${freeing?.vehicle?.name ?? "the vehicle"}?`}
        description="The vehicle stays tracked; it just has no driver until you assign one."
        confirmLabel="Take off vehicle"
        onConfirm={async () => {
          try {
            await api(`/api/drivers/${freeing!.id}`, { method: "PATCH", json: { vehicleId: null } });
            toast.success("Driver taken off the vehicle");
            setFreeing(null);
            refresh();
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
      <ConfirmDialog
        open={!!archiving}
        onOpenChange={open => !open && setArchiving(null)}
        title={`${archiving?.status === "active" ? "Archive" : "Restore"} ${archiving?.name ?? "driver"}?`}
        description={archiving?.status === "active"
          ? "Location sharing stops and the vehicle assignment ends. The record and documents stay in Archived. Reassign any open loads separately."
          : "The driver will return to Active. Assign a vehicle again if needed. Location sharing depends on the driver’s app and permissions."}
        confirmLabel={archiving?.status === "active" ? "Archive driver" : "Restore driver"}
        onConfirm={async () => {
          if (!archiving) return;
          const archive = archiving.status === "active";
          try {
            await api(`/api/drivers/${archiving.id}`, { method: "PATCH", json: { status: archive ? "inactive" : "active" } });
            setArchiving(null);
            toast.success(archive ? "Driver archived" : "Driver restored");
            refresh();
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Permanently delete ${deleting?.name ?? "driver"}?`}
        description="This removes the archived driver record from your company and cannot be undone. Cancel to keep the record."
        confirmLabel="Delete permanently"
        destructive
        onConfirm={async () => {
          try {
            await api(`/api/drivers/${deleting!.id}`, { method: "DELETE" });
            toast.success("Driver removed");
            setDeleting(null);
            refresh();
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
    </>
  );
}

function BulkButton({ children, onClick, primary, danger, disabled }: { children: ReactNode; onClick: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border-0 px-3 text-sm font-semibold transition-colors disabled:cursor-wait disabled:opacity-60",
        primary ? "bg-white text-navy hover:bg-white/90" : danger ? "bg-white/12 text-[#fecaca] ring-1 ring-white/25 hover:bg-white/20" : "bg-white/12 text-white ring-1 ring-white/25 hover:bg-white/20"
      )}
    >
      {children}
    </button>
  );
}

