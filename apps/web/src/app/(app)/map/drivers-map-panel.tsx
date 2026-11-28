"use client";
import { haversineMeters } from "@rio-gps/core/geo";
import { ChevronLeft, ChevronRight, Clock, Cpu, FileText, Gauge, History, Link2, MapPin, MapPinOff, Package, Phone, Plus, Route, Send, Share2, ShieldCheck, Smartphone, Truck, UserPlus, Users, X } from "lucide-react";
import Link from "next/link";
import type { Map as MlMap, Marker } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useTime } from "@/components/app/time-context";
import { api } from "@/lib/client/api";
import { useAddress } from "@/lib/use-address";
import type { LoadSummaryDto } from "@/lib/loads";
import type { VehicleInfo } from "./live-map";
import { SearchInput } from "@/components/app/search-input";
import { RelativeTime } from "@/components/app/local-time";
import { useUnits } from "@/components/app/units-context";
import { Skeleton } from "@/components/ui/skeleton";
import type { MapDriverDto } from "@/lib/driver-app";
import type { CurrentDeviceLocation } from "@/lib/locations";
import { cn } from "@/lib/cn";
import { APP_STATE, AppStateChip, Battery } from "../drivers/driver-app-bits";
import { AskLocationDialog, canAskAgainAt } from "../drivers/ask-location-dialog";
import { DriverAvatar } from "../drivers/drivers-view";
import { AssignLoadDialog } from "../drivers/assign-load-dialog";
import { LOAD_STATUS_META, shortPlace } from "@/lib/load-meta";

type DFilter = "all" | "driving" | "stopped" | "location_off" | "no_app";
interface Row {
  d: MapDriverDto;
  loc: CurrentDeviceLocation["location"];
  driving: boolean;
  speed: number;
}
const MOVING_KPH = 5;

/**
 * Live map → Drivers (A03): every active driver, always on (no duty switch), with or without a
 * load. Location comes from the truck's tracker when it has one, otherwise from the phone.
 */
export function DriversMapPanel({
  map,
  devices,
  version,
  onFocus,
  vehicleInfo = {},
  canAddDriver = false,
  canLoads = false
}: {
  map: MlMap | null;
  devices: MutableRefObject<Map<string, CurrentDeviceLocation>>;
  version: number;
  onFocus: (deviceId: string) => void;
  vehicleInfo?: Record<string, VehicleInfo>;
  canAddDriver?: boolean;
  canLoads?: boolean;
}) {
  const u = useUnits();
  const [drivers, setDrivers] = useState<MapDriverDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<DFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [ask, setAsk] = useState<MapDriverDto | null>(null);
  const [assign, setAssign] = useState<MapDriverDto | null>(null);
  const [quick, setQuick] = useState<{ load: LoadSummaryDto; driver: MapDriverDto } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/drivers/map", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Couldn't load drivers"))))
        .then((j: { drivers: MapDriverDto[] }) => live && (setDrivers(j.drivers), setError(null)))
        .catch((e: Error) => live && setError(e.message));
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [reload]);

  const rows = useMemo(() => {
    void version;
    return (drivers ?? []).map((d) => {
      const dev = d.deviceId ? devices.current.get(d.deviceId) : undefined;
      const loc = dev?.location ?? null;
      const speed = loc?.speedKph ?? 0;
      const fresh = loc ? Date.now() - Date.parse(loc.recordedAt) < 10 * 60_000 : false;
      const driving = fresh && speed >= MOVING_KPH;
      return { d, loc, driving, speed } as Row;
    });
  }, [drivers, devices, version]);

  const counts = {
    all: rows.length,
    driving: rows.filter((r) => r.driving).length,
    stopped: rows.filter((r) => !r.driving && r.loc).length,
    location_off: rows.filter((r) => r.d.app.state === "location_off").length,
    no_app: rows.filter((r) => r.d.app.state === "no_app" || r.d.app.state === "signed_out").length
  };
  const sharing = rows.filter((r) => r.d.app.state === "sharing").length;
  const q = search.trim().toLowerCase();
  const shown = rows
    .filter((r) => (filter === "all" ? true : filter === "driving" ? r.driving : filter === "stopped" ? !r.driving && !!r.loc : filter === "location_off" ? r.d.app.state === "location_off" : r.d.app.state === "no_app" || r.d.app.state === "signed_out"))
    .filter((r) => !q || r.d.name.toLowerCase().includes(q) || (r.d.phone ?? "").includes(q) || (r.d.vehicle?.name ?? "").toLowerCase().includes(q))
    .sort((a, b) => Number(b.driving) - Number(a.driving) || Number(!!b.loc) - Number(!!a.loc) || a.d.name.localeCompare(b.d.name));

  // Driver avatars on the map, over the vehicle icons.
  const markers = useRef(new Map<string, Marker>());
  useEffect(() => {
    if (!map) return;
    let cancelled = false;
    void import("maplibre-gl").then(({ default: ml }) => {
      if (cancelled) return;
      const keep = new Set<string>();
      for (const r of rows) {
        if (!r.loc) continue;
        keep.add(r.d.id);
        const color = r.driving ? "#15803d" : APP_STATE[r.d.app.state].color;
        let m = markers.current.get(r.d.id);
        if (!m) {
          const el = document.createElement("button");
          el.type = "button";
          el.className = "driver-pin";
          el.setAttribute("aria-label", `${r.d.name} on the map`);
          el.addEventListener("click", () => {
            setSelected(r.d.id);
            if (r.d.deviceId) onFocus(r.d.deviceId);
          });
          m = new ml.Marker({ element: el, anchor: "bottom" }).setLngLat([r.loc.longitude, r.loc.latitude]).addTo(map);
          markers.current.set(r.d.id, m);
        }
        const el = m.getElement();
        el.innerHTML = "";
        const ring = document.createElement("span");
        ring.className = "driver-pin-ring";
        ring.style.borderColor = color;
        ring.textContent = r.d.name
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]!.toUpperCase())
          .join("");
        const tag = document.createElement("span");
        tag.className = "driver-pin-tag";
        tag.style.borderTopColor = color;
        tag.textContent = `${r.d.name.split(" ")[0]}${r.d.vehicle ? ` · ${r.d.vehicle.name}` : ""}`;
        const sub = document.createElement("small");
        sub.textContent = r.driving ? u.fmtSpeed(r.speed) : r.d.source === "phone" ? "Phone" : "Stopped";
        tag.appendChild(sub);
        el.append(ring, tag);
        el.dataset.selected = String(selected === r.d.id);
        m.setLngLat([r.loc.longitude, r.loc.latitude]);
      }
      for (const [id, m] of markers.current) {
        if (keep.has(id)) continue;
        m.remove();
        markers.current.delete(id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [map, rows, selected, onFocus, u]);
  useEffect(
    () => () => {
      for (const m of markers.current.values()) m.remove();
      markers.current.clear();
    },
    []
  );


  const TABS: { k: DFilter; label: string; color: string }[] = [
    { k: "all", label: "All", color: "#0a2463" },
    { k: "driving", label: "Driving", color: "#15803d" },
    { k: "stopped", label: "Stopped", color: "#6d28d9" },
    { k: "location_off", label: "Location off", color: "#b91c1c" },
    { k: "no_app", label: "Pending", color: "#c2410c" }
  ];

  const pick = useCallback(
    (r: Row) => {
      setSelected(r.d.id);
      if (r.d.deviceId && r.loc) onFocus(r.d.deviceId);
    },
    [onFocus]
  );
  const selIndex = shown.findIndex((r) => r.d.id === selected);
  const sel = selIndex >= 0 ? shown[selIndex]! : rows.find((r) => r.d.id === selected) ?? null;
  const step = (dir: 1 | -1) => {
    if (!shown.length) return;
    const next = shown[(Math.max(0, selIndex) + dir + shown.length) % shown.length]!;
    pick(next);
  };

  // Esc closes the docked panel (dialogs handle their own Esc).
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !quick && !assign && !ask && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, quick, assign, ask]);

  const dockHost = map?.getContainer().parentElement ?? null;

  return (
    <>
      <div className="grid gap-2 border-b border-border bg-gradient-to-b from-background to-canvas px-3 pb-2.5">
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <SearchInput value={search} onChange={setSearch} placeholder="Driver, phone, truck or load" label="Search drivers" debounceMs={150} className="sm:w-full" />
          </div>
          {canAddDriver && (
            <Link href="/drivers?invite=1" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-primary no-underline shadow-sm hover:border-primary/50">
              <UserPlus className="size-4" aria-hidden="true" /> Add driver
            </Link>
          )}
        </div>
        <div role="radiogroup" aria-label="Filter drivers" className="grid grid-cols-5 gap-1">
          {TABS.map((t) => {
            const on = filter === t.k;
            return (
              <button
                key={t.k}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setFilter(t.k)}
                className={cn("grid cursor-pointer justify-items-center gap-px rounded-lg border-0 px-0.5 py-1 transition-[filter]", on ? "text-white shadow-sm" : "text-foreground hover:brightness-95")}
                style={on ? { background: `linear-gradient(135deg, ${t.color}, color-mix(in srgb, ${t.color} 70%, #000))` } : { background: `color-mix(in srgb, ${t.color} 10%, var(--color-background))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${t.color} 30%, transparent)` }}
              >
                <span className="text-[15px] font-extrabold leading-[18px] tabular-nums" style={on ? undefined : { color: t.color }}>
                  {counts[t.k]}
                </span>
                <span className="w-full truncate text-center text-[10.5px] font-semibold">{t.label}</span>
              </button>
            );
          })}
        </div>
        <p className="m-0 text-[11.5px] text-muted-foreground">
          {sharing} of {rows.length} sharing location · always on while signed in
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-canvas px-2 py-2">
        {!drivers ? (
          error ? (
            <p className="m-2 text-sm text-danger">{error}</p>
          ) : (
            <div className="grid gap-2 p-1" aria-busy="true">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-36" />
              ))}
            </div>
          )
        ) : shown.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="m-0 text-sm font-semibold">{rows.length === 0 ? "No active drivers yet" : "No drivers in this view"}</p>
            <p className="m-0 mt-1 text-xs text-muted-foreground">{rows.length === 0 ? "Add drivers and invite them to the RIO GPS app." : "Try another filter or search."}</p>
          </div>
        ) : (
          <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2 p-0" aria-label="Drivers">
            {shown.map((r) => (
              <li key={r.d.id}>
                <DriverCard
                  r={r}
                  info={r.d.vehicle ? vehicleInfo[r.d.vehicle.id] : undefined}
                  selected={selected === r.d.id}
                  canLoads={canLoads}
                  onPick={() => pick(r)}
                  onLoad={(load) => setQuick({ load, driver: r.d })}
                  onAssign={() => setAssign(r.d)}
                  onAsk={() => setAsk(r.d)}
                />
              </li>
            ))}
          </ul>
        )}
        <p className="m-2 mt-3 flex items-start gap-1.5 text-[11.5px] text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          Drivers share location all the time while signed in to the driver app. When the truck has a tracker, we use it; the phone fills in otherwise.
        </p>
      </div>
      {sel &&
        dockHost &&
        createPortal(
          <DriverDock
            r={sel}
            info={sel.d.vehicle ? vehicleInfo[sel.d.vehicle.id] : undefined}
            position={selIndex >= 0 ? `${selIndex + 1} of ${shown.length} drivers` : null}
            canLoads={canLoads}
            onPrev={() => step(-1)}
            onNext={() => step(1)}
            onClose={() => setSelected(null)}
            onLoad={(load) => setQuick({ load, driver: sel.d })}
            onAssign={() => setAssign(sel.d)}
            onAsk={() => setAsk(sel.d)}
          />,
          dockHost
        )}
      {quick && (
        <LoadQuickView
          load={quick.load}
          driver={quick.driver}
          canChange={canLoads}
          onClose={() => setQuick(null)}
          onChangeDriver={() => {
            setQuick(null);
            window.location.assign(`/loads/${quick.load.id}/edit`);
          }}
        />
      )}
      {assign && (
        <AssignLoadDialog
          driver={{ id: assign.id, name: assign.name, phone: assign.phone, vehicle: assign.vehicle, hasTracker: assign.source === "tracker", position: rows.find((r) => r.d.id === assign.id)?.loc ?? null }}
          onClose={() => setAssign(null)}
          onDone={() => setReload((n) => n + 1)}
        />
      )}
      {ask && <AskLocationDialog driverId={ask.id} driverName={ask.name} since={ask.app.lastReportAt} onClose={() => setAsk(null)} onSent={() => setReload((n) => n + 1)} />}
    </>
  );
}

// ---------- shared bits ----------

type StateKey = "driving" | "stop" | "location_off" | "pending" | "quiet";
function driverState(r: Row): StateKey {
  if (r.d.app.state === "no_app" || r.d.app.state === "signed_out") return r.loc && r.d.source === "tracker" ? (r.driving ? "driving" : "stop") : "pending";
  if (r.d.app.state === "location_off" && r.d.source !== "tracker") return "location_off";
  if (r.driving) return "driving";
  if (r.loc) return "stop";
  return "quiet";
}
const STATE_LOOK: Record<StateKey, { label: string; color: string }> = {
  driving: { label: "Driving", color: "#15803d" },
  stop: { label: "At a stop", color: "#6d28d9" },
  location_off: { label: "Location off", color: "#b91c1c" },
  pending: { label: "Pending", color: "#c2410c" },
  quiet: { label: "No position", color: "#64748b" }
};

function SourceChip({ source }: { source: MapDriverDto["source"] }) {
  if (!source) return null;
  const tracker = source === "tracker";
  return (
    <span
      title={tracker ? "Location from the truck's tracker" : "Location from the driver's phone"}
      className={cn("inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[10.5px] font-semibold", tracker ? "bg-success-soft text-success" : "bg-primary-soft text-primary")}
    >
      {tracker ? <Cpu className="size-3" aria-hidden="true" /> : <Smartphone className="size-3" aria-hidden="true" />}
      {tracker ? "Tracker" : "Phone"}
    </span>
  );
}

function StatePill({ k }: { k: StateKey }) {
  const s = STATE_LOOK[k];
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded-full px-1.5 text-[11px] font-semibold" style={{ color: s.color, background: `color-mix(in srgb, ${s.color} 12%, transparent)` }}>
      {s.label}
    </span>
  );
}

/** Pickup → delivery progress: straight-line total, what's left from the ETA. */
function progress(load: LoadSummaryDto) {
  const total = haversineMeters([load.pickup.longitude, load.pickup.latitude], [load.delivery.longitude, load.delivery.latitude]);
  const toDelivery = load.eta?.target === "delivery";
  const left = load.status === "delivered" ? 0 : toDelivery ? Math.min(total, load.eta!.distanceM) : total;
  const done = Math.max(0, total - left);
  const pct = total > 0 ? Math.min(100, Math.max(toDelivery ? 3 : 0, (done / total) * 100)) : 0;
  return { total, left, done, pct };
}

function fmtLate(m: number) {
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

function LoadMini({ load, onOpen }: { load: LoadSummaryDto; onOpen: () => void }) {
  const u = useUnits();
  const t = useTime();
  const p = progress(load);
  const late = load.eta?.late;
  const pw = load.paperwork;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className="grid w-full cursor-pointer gap-1.5 rounded-lg border-0 bg-background px-2.5 py-2 text-left text-foreground shadow-[inset_0_0_0_1px_var(--color-border)] transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--color-primary)]"
      aria-label={`Load ${load.reference}: quick view`}
    >
      <span className="flex min-w-0 items-center gap-1.5 text-xs">
        <Package className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <b className="truncate">{load.reference}</b>
        <span className="shrink-0 rounded-full bg-primary-soft px-1.5 text-[10.5px] font-bold text-primary">{LOAD_STATUS_META[load.status]?.label ?? load.status}</span>
        <span className={cn("ml-auto shrink-0 text-[11.5px] font-bold", late ? "text-danger" : "text-success")}>
          {load.eta ? (late && load.eta.lateByMinutes ? `${fmtLate(load.eta.lateByMinutes)} late` : `ETA ${t.time(load.eta.at)}`) : ""}
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-1 text-xs">
        <i className="size-2 shrink-0 rounded-full bg-[#15803d]" aria-hidden="true" />
        <span className="truncate">{shortPlace(load.pickup.name, load.pickup.address)}</span>
        <span className="text-muted-foreground" aria-label="to">
          →
        </span>
        <i className="size-2 shrink-0 rounded-full bg-[#b91c1c]" aria-hidden="true" />
        <span className="truncate">{shortPlace(load.delivery.name, load.delivery.address)}</span>
      </span>
      <span className="flex items-center gap-2">
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${p.pct}%`, background: late ? "#b91c1c" : "#1d4ed8" }} />
        </span>
        <span className="shrink-0 text-[11px] font-semibold tabular-nums">
          {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")}/{u.fmtDist(p.total / 1000, 0)}
        </span>
        {pw && pw.requiredCount > 0 && (
          <span title="Required paperwork received" className={cn("inline-flex shrink-0 items-center gap-0.5 rounded-md px-1 text-[10.5px] font-semibold tabular-nums", pw.requiredDone >= pw.requiredCount ? "bg-success-soft text-success" : "bg-muted text-muted-foreground")}>
            <FileText className="size-3" aria-hidden="true" />
            {pw.requiredDone}/{pw.requiredCount}
          </span>
        )}
      </span>
    </button>
  );
}

function VehicleRow({ d, info, compact }: { d: MapDriverDto; info?: VehicleInfo; compact?: boolean }) {
  const model = info ? [info.modelYear, info.make, info.model].filter(Boolean).join(" ") : "";
  return (
    <div className={cn("flex items-center gap-2.5 rounded-lg bg-background/80 px-2.5 shadow-[inset_0_0_0_1px_var(--color-border)]", compact ? "py-1.5" : "py-2.5")}>
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
        <Truck className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
          <Link2 className="size-3" aria-hidden="true" /> {d.vehicle ? "Attached" : "No truck"}
        </span>
        <span className="block truncate text-[13px] font-semibold">{d.vehicle ? d.vehicle.name : "Phone only"}</span>
        <span className="block truncate text-[11.5px] text-muted-foreground">{d.vehicle ? model || (d.source === "tracker" ? "Location from its tracker" : "No tracker · location from phone") : "Not in your fleet · location from phone"}</span>
      </span>
      {!d.vehicle && (
        <Link href="/drivers" onClick={(e) => e.stopPropagation()} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-semibold text-primary no-underline hover:border-primary/60">
          <Plus className="size-3.5" aria-hidden="true" /> Attach
        </Link>
      )}
    </div>
  );
}

function DriverCard({ r, info, selected, canLoads, onPick, onLoad, onAssign, onAsk }: { r: Row; info?: VehicleInfo; selected: boolean; canLoads: boolean; onPick: () => void; onLoad: (l: LoadSummaryDto) => void; onAssign: () => void; onAsk: () => void }) {
  const u = useUnits();
  const { d, loc, driving, speed } = r;
  const k = driverState(r);
  const color = STATE_LOOK[k].color;
  const address = useAddress(loc?.latitude ?? null, loc?.longitude ?? null, driving);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onPick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick();
        }
      }}
      className={cn("relative grid cursor-pointer grid-cols-[minmax(0,1fr)] gap-2 overflow-hidden rounded-xl py-2.5 pl-3.5 pr-2.5 transition-shadow", k === "pending" && "border border-dashed")}
      style={{
        background: `linear-gradient(110deg, var(--color-background) 45%, color-mix(in srgb, ${color} 9%, var(--color-background)))`,
        boxShadow: selected ? `inset 0 0 0 2px #1d4ed8, 0 6px 16px -8px rgb(29 78 216 / .45)` : `inset 0 0 0 1px color-mix(in srgb, ${color} 28%, transparent)`,
        borderColor: k === "pending" ? color : undefined
      }}
    >
      <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r" style={{ background: color }} />
      <div className="grid grid-cols-[40px_minmax(0,1fr)] gap-2.5">
        <span className="relative">
          <DriverAvatar name={d.name} className="size-10 text-sm" />
          <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-background" style={{ background: color }} />
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <b className="truncate text-[13.5px]">{d.name}</b>
            <span className="ml-auto flex shrink-0 items-center gap-1">
              <SourceChip source={d.source} />
              <StatePill k={k} />
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{driving ? `${u.fmtSpeed(speed)} · driving` : k === "stop" && loc ? `Stopped · ${u.fmtSpeed(0)}` : k === "pending" ? "Invited, app not set up yet" : k === "location_off" ? "Location is off on the phone" : "No position yet"}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              <Battery pct={d.app.batteryPct} charging={d.app.charging} />
              {loc && <RelativeTime iso={loc.recordedAt} />}
            </span>
          </span>
          {loc && (
            <span className="flex min-w-0 items-center gap-1 text-xs">
              <MapPin className="size-3.5 shrink-0" style={{ color }} aria-hidden="true" />
              <span className="truncate">{address?.label ?? `${loc.latitude.toFixed(4)}, ${loc.longitude.toFixed(4)}`}</span>
            </span>
          )}
        </span>
      </div>
      {d.load ? (
        <LoadMini load={d.load} onOpen={() => onLoad(d.load!)} />
      ) : canLoads && k !== "pending" ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onAssign();
          }}
          className="ml-[50px] inline-flex h-8 w-fit cursor-pointer items-center gap-1.5 rounded-md border border-primary/30 bg-background px-2.5 text-xs font-semibold text-primary shadow-sm transition-colors hover:border-primary/60 hover:bg-primary-soft/50"
        >
          <Package className="size-3.5" aria-hidden="true" /> Assign load
        </button>
      ) : null}
      {k === "location_off" && (
        <span className="flex flex-wrap items-center gap-1.5">
          <MapPinOff className="size-3.5 text-danger" aria-hidden="true" />
          <span className="text-[11.5px] text-danger">Ask the driver to turn location on</span>
          {d.app.canNotify && !canAskAgainAt(d.app.locationAskedAt) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAsk();
              }}
              className="ml-auto inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border-0 bg-primary px-2 text-xs font-semibold text-primary-foreground"
            >
              <Send className="size-3.5" aria-hidden="true" /> Ask
            </button>
          )}
          {d.phone && (
            <a href={`tel:${d.phone}`} onClick={(e) => e.stopPropagation()} className={cn("inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-semibold text-foreground no-underline", !(d.app.canNotify && !canAskAgainAt(d.app.locationAskedAt)) && "ml-auto")}>
              <Phone className="size-3.5" aria-hidden="true" /> Call
            </a>
          )}
        </span>
      )}
      <VehicleRow d={d} info={info} compact />
    </div>
  );
}

// ---------- docked driver panel (A03) ----------

interface Today {
  distanceKm: number;
  drivingMin: number;
  trips: number;
}

function useToday(deviceId: string | null): Today | null | "off" {
  const [v, setV] = useState<Today | null | "off">(null);
  useEffect(() => {
    setV(null);
    if (!deviceId) return setV("off");
    let live = true;
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    api<{ totals: Today }>(`/api/reports/trips?deviceId=${deviceId}&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(new Date().toISOString())}`)
      .then((r) => live && setV(r.totals))
      .catch(() => live && setV("off"));
    return () => {
      live = false;
    };
  }, [deviceId]);
  return v;
}

function DriverDock({ r, info, position, canLoads, onPrev, onNext, onClose, onLoad, onAssign, onAsk }: { r: Row; info?: VehicleInfo; position: string | null; canLoads: boolean; onPrev: () => void; onNext: () => void; onClose: () => void; onLoad: (l: LoadSummaryDto) => void; onAssign: () => void; onAsk: () => void }) {
  const u = useUnits();
  const t = useTime();
  const { d, loc, driving, speed } = r;
  const k = driverState(r);
  const color = STATE_LOOK[k].color;
  const address = useAddress(loc?.latitude ?? null, loc?.longitude ?? null, driving);
  const today = useToday(d.deviceId);
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const load = d.load;
  return (
    <aside aria-label={`${d.name}: driver details`} className="absolute bottom-3 right-3 top-[68px] z-20 flex w-[380px] max-w-[calc(100%-24px)] animate-in flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-pop slide-in-from-right-4">
      <div className="border-b border-border bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-primary)_8%,var(--color-background)),var(--color-background))] px-4 pb-3 pt-3.5">
        <div className="flex items-start gap-3">
          <span className="relative">
            <DriverAvatar name={d.name} className="size-12 text-base" />
            <span className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-2 border-background" style={{ background: color }} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 truncate text-lg font-bold text-[#0a2463] dark:text-foreground">{d.name}</h2>
            <p className="m-0 text-xs text-muted-foreground">
              {d.phone ?? "No phone"} · {d.vehicle ? d.vehicle.name : "no truck, phone only"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={onPrev} aria-label="Previous driver" className="grid size-8 cursor-pointer place-items-center rounded-md border border-border bg-background hover:bg-muted">
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={onNext} aria-label="Next driver" className="grid size-8 cursor-pointer place-items-center rounded-md border border-border bg-background hover:bg-muted">
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={onClose} aria-label="Close driver panel" className="grid size-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent hover:bg-muted">
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <StatePill k={k} />
          <SourceChip source={d.source} />
          <AppStateChip state={d.app.state} className="h-5 px-1.5 text-[10.5px]" />
          {position && <span className="ml-auto text-[11px] font-medium text-muted-foreground">{position}</span>}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-3 p-4">
          <div className="grid grid-cols-3 gap-2">
            <Stat icon={Gauge} label="Speed" value={loc ? u.fmtSpeed(driving ? speed : 0) : "—"} />
            <Stat icon={Smartphone} label="Phone battery" value={d.app.batteryPct != null ? `${d.app.batteryPct}%` : "—"} />
            <Stat icon={Clock} label="Updated" value={loc ? <RelativeTime iso={loc.recordedAt} /> : "—"} />
          </div>
          {loc ? (
            <p className="m-0 flex items-start gap-1.5 text-[13px]">
              <MapPin className="mt-0.5 size-4 shrink-0" style={{ color }} aria-hidden="true" />
              {address?.label ?? `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`}
            </p>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">No position yet.</p>
          )}
          {k === "location_off" && d.app.canNotify && !canAskAgainAt(d.app.locationAskedAt) && (
            <button type="button" onClick={onAsk} className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 bg-primary text-sm font-semibold text-primary-foreground">
              <Send className="size-4" aria-hidden="true" /> Ask to turn location on
            </button>
          )}

          {load ? (
            <section className="grid gap-2.5 rounded-xl border border-primary/25 bg-primary-soft/30 p-3">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">Load</span>
                <button type="button" onClick={() => onLoad(load)} className="cursor-pointer border-0 bg-transparent p-0 text-base font-bold text-primary hover:underline">
                  {load.reference}
                </button>
                <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success">{LOAD_STATUS_META[load.status]?.label ?? load.status}</span>
                {load.eta && <span className={cn("ml-auto text-xs font-bold", load.eta.late ? "text-danger" : "text-success")}>ETA {t.time(load.eta.at)}</span>}
              </div>
              <StopsTimeline load={load} />
              <ProgressLine load={load} />
              <div className="grid grid-cols-2 gap-2">
                <Link href={`/loads/${load.id}`} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold text-[#0a2463] no-underline hover:bg-muted dark:text-foreground">
                  <Package className="size-4" aria-hidden="true" /> Open load
                </Link>
                {canLoads ? (
                  <Link href={`/loads/${load.id}/edit`} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold text-[#0a2463] no-underline hover:bg-muted dark:text-foreground">
                    <Users className="size-4" aria-hidden="true" /> Change driver
                  </Link>
                ) : (
                  <button type="button" onClick={() => onLoad(load)} className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold">
                    Quick view
                  </button>
                )}
              </div>
            </section>
          ) : canLoads && k !== "pending" ? (
            <section className="grid justify-items-start gap-2 rounded-xl border border-dashed border-primary/40 p-3">
              <p className="m-0 text-sm">
                <b>No load right now.</b> <span className="text-muted-foreground">Give {d.name.split(" ")[0]} the next one.</span>
              </p>
              <button type="button" onClick={onAssign} className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-[#0a2463] px-3 text-sm font-semibold text-white">
                <Package className="size-4" aria-hidden="true" /> Assign load
              </button>
            </section>
          ) : null}

          <section className="grid gap-1.5">
            <h3 className="m-0 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Vehicle</h3>
            <VehicleRow d={d} info={info} />
          </section>

          {today !== "off" && (
            <section className="grid gap-1.5">
              <h3 className="m-0 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Today</h3>
              <div className="grid grid-cols-3 gap-2">
                <Stat icon={Route} label="Driven" value={today ? u.fmtDist(today.distanceKm, 0) : "…"} />
                <Stat icon={Clock} label="Driving" value={today ? `${Math.floor(today.drivingMin / 60)} h ${today.drivingMin % 60} m` : "…"} />
                <Stat icon={MapPin} label="Trips" value={today ? String(today.trips) : "…"} />
              </div>
            </section>
          )}
        </div>
      </div>
      {d.deviceId && (
        <div className="grid grid-cols-2 gap-2 border-t border-border p-3">
          <a href={`/map?device=${d.deviceId}&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(new Date().toISOString())}`} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold text-[#0a2463] no-underline hover:bg-muted dark:text-foreground">
            <History className="size-4" aria-hidden="true" /> Trip history
          </a>
          {d.phone ? (
            <a href={`tel:${d.phone}`} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border-0 bg-[#0a2463] text-sm font-semibold text-white no-underline">
              <Phone className="size-4" aria-hidden="true" /> Call {d.name.split(" ")[0]}
            </a>
          ) : (
            <Link href="/drivers" className="inline-flex h-9 items-center justify-center rounded-lg border border-border text-sm font-semibold no-underline">
              Driver record
            </Link>
          )}
        </div>
      )}
    </aside>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Gauge; label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-background px-2.5 py-2">
      <p className="m-0 flex items-center gap-1 text-[11px] text-muted-foreground">
        <Icon className="size-3" aria-hidden="true" />
        {label}
      </p>
      <p className="m-0 mt-0.5 truncate text-[15px] font-bold tabular-nums">{value}</p>
    </div>
  );
}

function StopsTimeline({ load }: { load: LoadSummaryDto }) {
  const t = useTime();
  const pickedUp = load.status === "in_transit" || load.status === "at_delivery" || load.status === "delivered";
  const stops = [
    { k: "Pickup", s: load.pickup, color: "#15803d", note: pickedUp ? "Picked up" : load.status === "at_pickup" ? "At pickup now" : load.eta?.target === "pickup" ? `ETA ${t.time(load.eta.at)}` : "" },
    { k: "Delivery", s: load.delivery, color: "#b91c1c", note: load.status === "at_delivery" ? "At delivery now" : load.eta?.target === "delivery" ? (load.eta.late ? `Late · ETA ${t.time(load.eta.at)}` : `On time · ETA ${t.time(load.eta.at)}`) : "" }
  ];
  return (
    <ol className="m-0 grid list-none gap-2 p-0">
      {stops.map((x, i) => (
        <li key={x.k} className="relative grid grid-cols-[16px_minmax(0,1fr)_auto] gap-2">
          <span aria-hidden="true" className="mt-1 size-3.5 rounded-full border-[3px] bg-background" style={{ borderColor: x.color }} />
          {i === 0 && <span aria-hidden="true" className="absolute left-[6.5px] top-5 h-[calc(100%-6px)] border-l border-dashed border-muted-foreground/50" />}
          <span className="min-w-0">
            <span className="block text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">{x.k}</span>
            <span className="block truncate text-[13px] font-semibold">{x.s.name ?? shortPlace(null, x.s.address)}</span>
            <span className="block text-xs text-muted-foreground">{x.s.address}</span>
            {x.note && <span className={cn("block text-[11.5px]", x.note.startsWith("Late") ? "text-danger" : "text-muted-foreground")}>{x.note}</span>}
          </span>
          <span className="whitespace-nowrap text-xs font-semibold">{x.s.appointmentAt ? `Appt ${t.time(x.s.appointmentAt)}` : ""}</span>
        </li>
      ))}
    </ol>
  );
}

function ProgressLine({ load }: { load: LoadSummaryDto }) {
  const u = useUnits();
  const p = progress(load);
  const pw = load.paperwork;
  return (
    <div className="flex items-center gap-2">
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-[linear-gradient(90deg,#15803d,#1d4ed8)] transition-[width] duration-500" style={{ width: `${p.pct}%` }} />
      </span>
      <span className="shrink-0 text-xs font-semibold tabular-nums">
        {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")}/{u.fmtDist(p.total / 1000, 0)}
      </span>
      {pw && pw.requiredCount > 0 && (
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-muted px-1.5 text-[11px] font-semibold tabular-nums">
          <FileText className="size-3" aria-hidden="true" />
          {pw.requiredDone}/{pw.requiredCount}
        </span>
      )}
    </div>
  );
}

// ---------- load quick view (A03B) ----------

function LoadQuickView({ load, driver, canChange, onClose, onChangeDriver }: { load: LoadSummaryDto; driver: MapDriverDto; canChange: boolean; onClose: () => void; onChangeDriver: () => void }) {
  const u = useUnits();
  const t = useTime();
  const p = progress(load);
  const pw = load.paperwork;
  const now = load.lastPosition;
  const nowAddr = useAddress(now?.latitude ?? null, now?.longitude ?? null, (now?.speedKph ?? 0) > 8);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-[440px]"
        title={`${load.reference} · ${LOAD_STATUS_META[load.status]?.label ?? load.status}`}
        description={[driver.name, load.vehicle ? `${load.vehicle.name}${load.trackingMode === "vehicle" ? " tracker" : ""}` : "phone", load.delivery.name].filter(Boolean).join(" · ")}
      >
        <div className="grid gap-3 px-5 py-4">
          <StopsTimeline load={load} />
          <div className="grid gap-1.5 rounded-lg bg-muted/60 p-3">
            <div className="flex items-center justify-between text-xs">
              <span>
                <b className="tabular-nums">
                  {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")} of {u.fmtDist(p.total / 1000, 0)}
                </b>{" "}
                · {u.fmtDist(p.left / 1000, 0)} left
              </span>
              {load.eta && <b className={load.eta.late ? "text-danger" : "text-success"}>ETA {t.time(load.eta.at)}</b>}
            </div>
            <span className="relative h-2 rounded-full bg-background">
              <span className="block h-full rounded-full bg-[#1d4ed8] transition-[width] duration-500" style={{ width: `${p.pct}%` }} />
              <span aria-hidden="true" className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[#1d4ed8] bg-background" style={{ left: `${p.pct}%` }} />
            </span>
            {now && (
              <span className="truncate text-[11.5px] text-muted-foreground">
                Now: {nowAddr?.label ?? "on the road"}
                {now.speedKph != null && now.speedKph > 8 ? ` · ${u.fmtSpeed(now.speedKph)}` : ""}
              </span>
            )}
          </div>
          {pw && pw.requiredCount > 0 && (
            <p className="m-0 flex items-center gap-2 text-xs">
              <span className="font-bold uppercase tracking-wide text-muted-foreground">
                Paperwork {pw.requiredDone}/{pw.requiredCount}
              </span>
              {pw.missing > 0 ? <span className="rounded-full bg-warning-soft px-2 py-0.5 font-semibold text-warning">{pw.missing} missing</span> : <span className="rounded-full bg-success-soft px-2 py-0.5 font-semibold text-success">All in</span>}
              {pw.docs > 0 && <span className="text-muted-foreground">{pw.docs} file{pw.docs === 1 ? "" : "s"}</span>}
            </p>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Link href={`/loads/${load.id}`} className="inline-flex h-10 items-center justify-center rounded-lg bg-[#0a2463] text-sm font-semibold text-white no-underline">
              Open load
            </Link>
            {canChange ? (
              <button type="button" onClick={onChangeDriver} className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg border border-border bg-background text-sm font-semibold">
                Change driver
              </button>
            ) : (
              <span />
            )}
            <Link href={`/loads/${load.id}#share`} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold text-foreground no-underline">
              <Share2 className="size-4" aria-hidden="true" /> Share link
            </Link>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
