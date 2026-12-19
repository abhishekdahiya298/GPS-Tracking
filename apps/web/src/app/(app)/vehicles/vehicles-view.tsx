"use client";
import { vehiclesCsv } from "@/lib/vehicle-csv";
import { VehicleDocumentsDialog } from "./[id]/vehicle-documents-panel";
import type { ColumnDef } from "@tanstack/react-table";
import { CircleStop, Gauge, Satellite, Download, FileText, MapPin, History, Layers, Navigation, Timer, Unplug, WifiOff, Link2, Link2Off, Map as MapIcon, MoreHorizontal, Pencil, Plus, RefreshCw, Share2, Smartphone, Trash2, Truck, UserPlus, ZapOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { DataTable, type ColumnMeta } from "@/components/app/data-table";
import { DensityToggle, IgnitionDot, PlateTag, useDensity, VinTag, yearMakeModel } from "@/components/app/vehicle-tags";
import { StatusChip } from "@/components/app/status-chip";
import { FilterTiles } from "@/components/app/list-kit";
import { placeText, useAddressState } from "@/lib/use-address";
import { DriverAvatar } from "../drivers/drivers-view";
import { PageHeader } from "@/components/app/page-header";
import { SearchInput } from "@/components/app/search-input";
import { EmptyState } from "@/components/app/states";
import { useListParams } from "@/components/app/use-list-params";
import { useUnits } from "@/components/app/units-context";
import { Button, IconButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import type { GroupDto } from "@/lib/vehicle-groups";
import { api, errorMessage } from "@/lib/client/api";
import type { Page, VehicleListQuery, VehicleRow, VehicleState } from "@/lib/fleet-list";
import { relativeTime } from "@/lib/format";
import { RelativeTime } from "@/components/app/local-time";
import { useTime } from "@/components/app/time-context";
import dynamic from "next/dynamic";
import { pictureState, VehiclePicture } from "@/components/app/vehicle-picture";
import { asVehicleType, VEHICLE_TYPE_LABEL } from "@/lib/schemas/vehicle";
import type { EditableVehicle } from "../_fleet/vehicle-form-dialog";

// Drawer and dialogs (with their form/validation code) load on first use, not with the page.
const AssignDialog = dynamic(() => import("../_fleet/assign-dialog").then((m) => m.AssignDialog));
const ShareDialog = dynamic(() => import("./share-dialog").then((m) => m.ShareDialog));
const GroupsDialog = dynamic(() => import("./groups-dialog").then((m) => m.GroupsDialog));
const AssignDriverDialog = dynamic(() => import("./assign-driver-dialog").then((m) => m.AssignDriverDialog));
const VehicleFormDialog = dynamic(() => import("../_fleet/vehicle-form-dialog").then((m) => m.VehicleFormDialog));
import { phoneLabel, VehicleStateBadge } from "../_fleet/vehicle-state";
import { deviceDisplayName } from "@/lib/device-name";

/** Full street address (or coordinates while it loads) with a pin; wraps to a second line when long. */
function LocationCell({ lat, lon, moving }: { lat: number; lon: number; moving: boolean }) {
  const a = useAddressState(lat, lon, moving);
  const text = placeText(a, lat, lon);
  return (
    <span className="flex min-w-0 items-start gap-1 text-xs leading-4 text-foreground/80" title={a.address?.label ?? text}>
      <MapPin className="mt-px size-3.5 shrink-0 text-[#2563eb]" aria-hidden="true" />
      <span className="[overflow-wrap:anywhere]">{text}</span>
    </span>
  );
}

/** Freshness of a last report: green under 15 min, amber under 2 h, grey older (or never). */
function freshness(iso: string | null): { color: string; word: string } {
  const age = iso ? Date.now() - new Date(iso).getTime() : Infinity;
  if (age <= 15 * 60_000) return { color: "#15803d", word: "Reporting now" };
  if (age <= 2 * 3_600_000) return { color: "#c2410c", word: "Reported in the last 2 hours" };
  return { color: "#94a3b8", word: iso ? "Not reported for over 2 hours" : "Never reported" };
}

function LastSeenCell({ v }: { v: VehicleRow }) {
  const t = useTime();
  if (!v.device && v.state !== "phone") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Unplug className="size-3.5 shrink-0" aria-hidden="true" /> No device
      </span>
    );
  }
  const f = freshness(v.lastSeenAt);
  const Source = v.device ? Satellite : Smartphone;
  const source = v.device
    ? [deviceDisplayName(v.device.name, v.device.model), v.device.imei ? `IMEI ${v.device.imei}` : null].filter(Boolean).join(" · ")
    : "Driver's phone";
  return (
    <div className="grid min-w-0 gap-0.5">
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-foreground" title={f.word} suppressHydrationWarning>
        <span className="relative grid size-2.5 shrink-0 place-items-center" aria-hidden="true">
          {f.color === "#15803d" && <span className="absolute inset-0 rounded-full opacity-40 motion-safe:animate-ping" style={{ background: f.color }} />}
          <span className="size-2 rounded-full" style={{ background: f.color, boxShadow: `0 0 0 2px color-mix(in srgb, ${f.color} 22%, transparent)` }} suppressHydrationWarning />
        </span>
        <RelativeTime iso={v.lastSeenAt} />
      </span>
      <span className="inline-flex min-w-0 items-center gap-1 pl-4 text-2xs tabular-nums text-muted-foreground" title={source}>
        <Source className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{v.lastSeenAt ? t.dateTime(v.lastSeenAt) : "No report yet"}</span>
      </span>
    </div>
  );
}

/** States whose last reading is old: no live speed is shown for them. */
// States without a live tracker speed or ignition ("phone": no tracker, the driver's phone follows the vehicle).
const SILENT = new Set<string>(["offline", "never_seen", "inactive", "parked", "power_cut", "phone"]);

type Can = { create: boolean; update: boolean; remove: boolean; assign: boolean; unassign: boolean; map: boolean };

export function VehiclesView({ data, query, can, groups, vehiclePaperwork = false, openNew = false }: { data: Page<VehicleRow, VehicleState>; query: VehicleListQuery; can: Can; groups: GroupDto[]; vehiclePaperwork?: boolean; openNew?: boolean }) {
  const u = useUnits();
  const t = useTime();
  const router = useRouter();
  const { set, refresh, pending } = useListParams();
  const [formOpen, setFormOpen] = useState(openNew);
  const [editing, setEditing] = useState<EditableVehicle | null>(null);
  const [assignFor, setAssignFor] = useState<VehicleRow | null>(null);
  const [deleting, setDeleting] = useState<VehicleRow | null>(null);
  const [unassigning, setUnassigning] = useState<VehicleRow | null>(null);
  const [driverFor, setDriverFor] = useState<VehicleRow | null>(null);
  const c = data.counts;
  function exportCsv(list: VehicleRow[]) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([vehiclesCsv(list, t.timeZone)], { type: "text/csv;charset=utf-8" }));
    a.download = `vehicles-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  const [paperworkVehicle, setPaperworkVehicle] = useState<{ id: string; name: string } | null>(null);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [sharing, setSharing] = useState<VehicleRow | null>(null);
  const filtered = query.search !== "" || query.state !== "all" || !!query.group;

  const [density, setDensity] = useDensity("vehicles");
  const openEdit = (v: Pick<VehicleRow, "id" | "name" | "licensePlate" | "type" | "vehicleStatus">) => {
    setEditing({ id: v.id, name: v.name, licensePlate: v.licensePlate, type: v.type, vehicleStatus: v.vehicleStatus });
    setFormOpen(true);
  };

  // One Manage button per row (same as Drivers): quick tiles on top, then the full list.
  const RowMenu = ({ v }: { v: VehicleRow }) => {
    const quick: { label: string; icon: typeof MapIcon; href?: string; onSelect?: () => void }[] = [
      ...(can.map && v.device && v.location ? [{ label: "Map", icon: MapIcon, href: `/map?focus=${v.device.id}` }] : []),
      ...(can.map && v.device ? [{ label: "Trips", icon: History, href: `/trips?device=${v.device.id}` }] : []),
      ...(can.update ? [{ label: "Edit", icon: Pencil, onSelect: () => openEdit(v) }] : []),
      ...(can.assign && !v.device ? [{ label: "Device", icon: Link2, onSelect: () => setAssignFor(v) }] : [])
    ];
    return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="secondary" aria-label={`Manage ${v.name}`} title="Manage">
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
                    <Link href={q.href}>
                      <q.icon className="size-4" aria-hidden="true" />
                      {q.label}
                    </Link>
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
        <DropdownMenuItem asChild>
          <Link href={`/vehicles/${v.id}`}>
            <Truck aria-hidden="true" /> Vehicle details
          </Link>
        </DropdownMenuItem>
        {can.update && can.map && (
          <DropdownMenuItem onSelect={() => setSharing(v)}>
            <Share2 aria-hidden="true" /> Share live location
          </DropdownMenuItem>
        )}
        {can.assign && v.device && (
          <DropdownMenuItem onSelect={() => setAssignFor(v)}>
            <Link2 aria-hidden="true" /> Change device
          </DropdownMenuItem>
        )}
        {can.unassign && v.device && (
          <DropdownMenuItem onSelect={() => setUnassigning(v)}>
            <Link2Off aria-hidden="true" /> Unassign device
          </DropdownMenuItem>
        )}
        {can.remove && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => setDeleting(v)}>
              <Trash2 aria-hidden="true" /> Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
    );
  };

  const columns = useMemo<ColumnDef<VehicleRow, unknown>[]>(
    () => [
      {
        id: "vehicle",
        header: "Vehicle",
        meta: { sortKey: "name", width: "30%" } satisfies ColumnMeta,
        cell: ({ row: { original: v } }) => {
          const ymm = yearMakeModel(v);
          return (
            <div className="flex min-w-0 items-center gap-2.5">
              <VehiclePicture type={v.type} state={pictureState(v.device ? v.state : null)} className={density === "compact" ? "h-8 w-12" : "h-10 w-14"} />
              <div className="grid min-w-0 gap-0.5">
                <p className="m-0 flex min-w-0 items-baseline gap-1.5 whitespace-nowrap" title={[v.name, ymm, v.vin ? `VIN ${v.vin}` : null, ...v.groups].filter(Boolean).join(" · ")}>
                  <span className="font-semibold text-foreground">{v.name}</span>
                  {ymm && <span className="truncate text-xs text-muted-foreground">{ymm}</span>}
                </p>
                <p className="m-0 flex flex-wrap items-center gap-1">
                  <PlateTag plate={v.licensePlate} />
                  <span className="hidden min-w-0 2xl:contents">
                    <VinTag vin={v.vin} />
                  </span>
                  {!v.licensePlate && !v.vin && <span className="text-xs text-muted-foreground">{VEHICLE_TYPE_LABEL[asVehicleType(v.type)]}</span>}
                </p>
              </div>
            </div>
          );
        }
      },
      {
        id: "status",
        header: "Status · speed",
        meta: { sortKey: "state", width: "132px" } satisfies ColumnMeta,
        // Status on top, speed under it. A silent tracker's last speed is history, not now: speed
        // only shows while it's reporting; otherwise a dash.
        cell: ({ row: { original: v } }) => {
          const live = v.location && !SILENT.has(v.state);
          return (
            <div className="grid justify-items-start gap-1">
              <StatusChip status={v.state} label={v.state === "parked" ? "Parked" : phoneLabel(v.state, v.phoneState)?.replace("Driver's phone", "Phone")} className="h-[22px] px-2" />
              <span className="inline-flex items-center gap-1 pl-0.5 text-xs tabular-nums" title={live ? "Speed now" : "No live speed"}>
                <Gauge className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                {live ? <b className="font-semibold text-foreground">{u.fmtSpeed(v.location!.speedKph)}</b> : <span className="text-muted-foreground">—</span>}
                {live && <IgnitionDot ignition={v.location!.ignition} />}
              </span>
            </div>
          );
        }
      },
      {
        id: "driver",
        header: "Driver · location",
        meta: { hideable: true, label: "Driver and location" } satisfies ColumnMeta,
        cell: ({ row: { original: v } }) => (
          <div className="grid min-w-0 gap-0.5">
            {v.driver ? (
              <Link href={`/drivers?search=${encodeURIComponent(v.driver.name)}`} onClick={(e) => e.stopPropagation()} className="flex min-w-0 items-center gap-1.5 text-ui font-semibold text-foreground no-underline hover:underline">
                <DriverAvatar name={v.driver.name} className="size-5 text-[9px]" />
                <span className="truncate">{v.driver.name}</span>
              </Link>
            ) : v.type === "trailer" ? (
              <span className="text-xs text-muted-foreground">Trailer · no driver needed</span>
            ) : can.update ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDriverFor(v);
                }}
                className="inline-flex h-6 w-fit cursor-pointer items-center gap-1 rounded-full border border-dashed border-primary/40 bg-primary-soft/60 px-2.5 text-xs font-semibold text-primary transition-colors hover:border-primary hover:bg-primary-soft"
              >
                <UserPlus className="size-3.5" aria-hidden="true" /> Assign driver
              </button>
            ) : (
              <span className="text-xs text-muted-foreground">No driver</span>
            )}
            {v.location ? <LocationCell lat={v.location.latitude} lon={v.location.longitude} moving={v.state === "moving"} /> : <span className="text-xs text-muted-foreground">{v.device ? "No position yet" : "No GPS device"}</span>}
          </div>
        )
      },
      {
        id: "lastSeen",
        header: "Last seen",
        meta: { sortKey: "lastSeen", hideable: true, label: "Last seen", width: "150px", hideBelow: 760 } satisfies ColumnMeta,
        // When it last reported: a freshness dot (green under 15 min, amber under 2 h, grey older),
        // "8 d ago", and the exact local time under it. What reports it (tracker / phone) is the
        // small icon; the tracker's name and IMEI are in the hover text.
        cell: ({ row: { original: v } }) => <LastSeenCell v={v} />
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Manage</span>,
        meta: { className: "whitespace-nowrap text-right", width: vehiclePaperwork ? "88px" : "52px" } satisfies ColumnMeta,
        cell: ({ row: { original: v } }) => (
          <span className="inline-flex items-center gap-1" onClick={e => e.stopPropagation()}>
            {vehiclePaperwork && (
              <Button type="button" size="icon-sm" variant="secondary" onClick={() => setPaperworkVehicle(v)}
                aria-label={`Vehicle paperwork for ${v.name}`} title="Vehicle paperwork">
                <FileText aria-hidden="true" />
              </Button>
            )}
            <RowMenu v={v} />
          </span>
        )
      }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [u, can, density, router, vehiclePaperwork]
  );

  return (
    <>
      <PageHeader
        icon={Truck}
        title="Vehicles"
        description={`${c.all ?? 0} vehicle${c.all === 1 ? "" : "s"} · ${c.moving ?? 0} moving now`}
        actions={
          <>
            <Button variant="secondary" onClick={() => exportCsv(data.items)}>
              <Download aria-hidden="true" /> Export
            </Button>
            <IconButton label="Refresh" variant="secondary" onClick={refresh} disabled={pending}>
              <RefreshCw className={pending ? "animate-spin" : undefined} aria-hidden="true" />
            </IconButton>
            {can.update && (
              <Button variant="secondary" onClick={() => setGroupsOpen(true)}>
                <Layers aria-hidden="true" /> Groups
              </Button>
            )}
            {can.create && (
              <Button
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus aria-hidden="true" /> Add vehicle
              </Button>
            )}
          </>
        }
      />
      <FilterTiles
        label="Filter by status"
        value={query.state}
        onChange={(state) => set({ state: state === "all" ? null : state })}
        options={[
          { value: "all", label: "All vehicles", count: c.all ?? 0, icon: Layers, color: "#133a8f" },
          { value: "moving", label: "Moving", count: c.moving ?? 0, icon: Navigation, color: "#15803d" },
          { value: "idle", label: "Idling", count: c.idle ?? 0, icon: Timer, color: "#c2410c" },
          { value: "stopped", label: "Stopped", count: (c.stopped ?? 0) + (c.parked ?? 0), icon: CircleStop, color: "#b91c1c" },
          // Shown only when there is something in it (or it is the chosen filter), to keep the row short.
          ...((c.power_cut ?? 0) > 0 || query.state === "power_cut" ? [{ value: "power_cut" as const, label: "Power cut", count: c.power_cut ?? 0, icon: ZapOff, color: "#a16207" }] : []),
          { value: "offline", label: "No signal", count: (c.offline ?? 0) + (c.never_seen ?? 0) + (c.inactive ?? 0), icon: WifiOff, color: "#64748b" },
          // Vehicles without a tracker: followed by the driver's phone, or not followed at all.
          ...((c.phone ?? 0) > 0 || query.state === "phone" ? [{ value: "phone" as const, label: "Driver's phone", count: c.phone ?? 0, icon: Smartphone, color: "#0e7490" }] : []),
          { value: "no_device", label: "No device", count: c.no_device ?? 0, icon: Unplug, color: "#0369a1" }
        ]}
      />
      <Card>
        <DataTable
          columns={columns}
          data={data.items}
          getRowId={(v) => v.id}
          total={data.total}
          page={data.page}
          pageSize={data.pageSize}
          sort={query.sort}
          direction={query.direction}
          onSort={(sort, direction) => set({ sort, direction })}
          onPage={(page) => set({ page })}
          onPageSize={(pageSize) => set({ pageSize })}
          onRowClick={(v) => router.push(`/vehicles/${v.id}`)}
          rowLabel={(v) => `Open ${v.name}`}
          loading={pending}
          fit
          density={density}
          toolbar={
            <>
              <SearchInput value={query.search} onChange={(search) => set({ search })} placeholder="Search name, plate, driver…" label="Search vehicles" className="sm:max-w-[13rem] 2xl:max-w-none" />
              <Select
                aria-label="Sort vehicles"
                className="w-auto min-w-[10rem] xl:min-w-[12rem]"
                value={`${query.sort}:${query.direction}`}
                onChange={(e) => {
                  const [sort, direction] = e.target.value.split(":");
                  set({ sort: sort!, direction: direction! });
                }}
              >
                <option value="order:asc">Sort: Your order, then moving</option>
                <option value="state:asc">Sort: Moving first</option>
                <option value="lastSeen:desc">Sort: Recently active</option>
                <option value="speed:desc">Sort: Fastest first</option>
                <option value="name:asc">Sort: Name A–Z</option>
                <option value="name:desc">Sort: Name Z–A</option>
                <option value="plate:asc">Sort: Plate</option>
                <option value="lastSeen:asc">Sort: Longest silent</option>
              </Select>
              {groups.length > 0 && (
                <Select aria-label="Filter by group" className="w-auto min-w-[8rem] max-w-[14rem] xl:min-w-[10rem]" value={query.group ?? ""} onChange={(e) => set({ group: e.target.value || null })}>
                  <option value="">All groups</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.vehicleIds.length})
                    </option>
                  ))}
                </Select>
              )}
              <span className="hidden flex-1 md:block" />
              <DensityToggle value={density} onChange={setDensity} />
            </>
          }
          mobileRow={(v) => (
            <div className="flex items-start gap-3">
              <VehiclePicture type={v.type} state={pictureState(v.device ? v.state : null)} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate font-medium text-foreground">{v.name}</p>
                {/* "x min ago" is computed from the clock, so server and browser can differ by a minute. */}
                <p className="m-0 mt-0.5 truncate text-xs text-muted-foreground" suppressHydrationWarning>
                  {[v.licensePlate, v.device ? deviceDisplayName(v.device.name, v.device.model) : "No device", v.location && !SILENT.has(v.state) ? u.fmtSpeed(v.location.speedKph) : null, v.device ? relativeTime(v.lastSeenAt, Date.now(), t.timeZone) : null].filter(Boolean).join(" · ")}
                </p>
                <div className="mt-1.5">
                  <VehicleStateBadge state={v.state} phoneState={v.phoneState} />
                </div>
              </div>
              <RowMenu v={v} />
            </div>
          )}
          empty={
            filtered ? (
              <EmptyState title="No vehicles match" description="Try a different search or filter." action={<Button variant="secondary" onClick={() => set({ search: null, state: null, group: null })}>Clear filters</Button>} />
            ) : (
              <EmptyState
                icon={Truck}
                title="No vehicles yet"
                description="Add a vehicle and assign a GPS device to start tracking it."
                action={can.create ? <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus aria-hidden="true" /> Add vehicle</Button> : undefined}
              />
            )
          }
        />
      </Card>

      {formOpen && <VehicleFormDialog open={formOpen} onOpenChange={setFormOpen} vehicle={editing} onSaved={refresh}
        onPaperwork={vehiclePaperwork && editing ? () => setPaperworkVehicle(editing) : undefined} />}
      {paperworkVehicle && <VehicleDocumentsDialog vehicle={paperworkVehicle} canWrite={can.update} onClose={() => setPaperworkVehicle(null)} />}
      {driverFor && <AssignDriverDialog vehicle={{ id: driverFor.id, name: driverFor.name }} onClose={() => setDriverFor(null)} onDone={refresh} />}
      {assignFor && (
        <AssignDialog open onOpenChange={(o) => !o && setAssignFor(null)} mode="device" fixedId={assignFor.id} title={`Assign a device to ${assignFor.name}`} onDone={refresh} />
      )}
      {sharing && <ShareDialog vehicle={{ id: sharing.id, name: sharing.name, hasDevice: sharing.device !== null }} onClose={() => setSharing(null)} />}
      {groupsOpen && (
        <GroupsDialog
          open
          onOpenChange={setGroupsOpen}
          groups={groups}
          onChanged={refresh}
        />
      )}
      <ConfirmDialog
        open={unassigning !== null}
        onOpenChange={(o) => !o && setUnassigning(null)}
        title={`Unassign the device from ${unassigning?.name ?? ""}?`}
        description="New positions from this device will no longer be linked to the vehicle. Recorded history stays."
        confirmLabel="Unassign"
        onConfirm={async () => {
          try {
            await api(`/api/devices/${unassigning!.device!.id}/assignment`, { method: "DELETE" });
            toast.success("Device unassigned.");
            refresh();
          } catch (err) {
            toast.error(errorMessage(err));
            throw err;
          }
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "vehicle"}?`}
        description="This can't be undone. Vehicles with recorded history can't be deleted; set them to Inactive instead."
        confirmLabel="Delete vehicle"
        destructive
        onConfirm={async () => {
          try {
            await api(`/api/vehicles/${deleting!.id}`, { method: "DELETE" });
            toast.success("Vehicle deleted.");
            refresh();
          } catch (err) {
            toast.error(errorMessage(err));
            throw err;
          }
        }}
      />
    </>
  );
}
