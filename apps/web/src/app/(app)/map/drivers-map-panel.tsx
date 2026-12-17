"use client";
import { ink } from "@/lib/ink";
import { DRIVER_STATUS_COLOR, DRIVER_STATUS_LABEL, driverStatus, sinceText, type DriverStatus, type DriverStatusKey } from "@rio-gps/core/driver-status";
import { stopTime, etaStop } from "@rio-gps/core/stop-time";
import { VehiclePicture, type PictureState } from "@/components/app/vehicle-picture";
import { ChevronLeft, ChevronRight, Clock, FileText, Gauge, History, Link2, MapPin, MapPinOff, Package, Phone, Plus, Route, Send, ShieldCheck, Smartphone, UserPlus, Users, X } from "lucide-react";
import Link from "next/link";
import type { Map as MlMap, Marker } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { useTime } from "@/components/app/time-context";
import { api } from "@/lib/client/api";
import { placeText, useAddressState } from "@/lib/use-address";
import type { LoadSummaryDto } from "@/lib/loads";
import type { VehicleInfo } from "./live-map";
import { SearchInput } from "@/components/app/search-input";
import { RelativeTime } from "@/components/app/local-time";
import { useUnits } from "@/components/app/units-context";
import { Button, IconButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { MapDriverDto } from "@/lib/driver-app";
import type { CurrentDeviceLocation } from "@/lib/locations";
import { cn } from "@/lib/cn";
import { AppStateChip, Battery } from "../drivers/driver-app-bits";
import { AskLocationDialog, canAskAgainAt } from "../drivers/ask-location-dialog";
import { DriverAvatar } from "../drivers/drivers-view";
import { AssignLoadDialog } from "../drivers/assign-load-dialog";
import { LoadStatusPill } from "@/components/app/load-status-pill";
import { NewLoadDialog } from "../loads/new-load-dialog";
import { ChangeDriverDialog, LoadQuickView, ProgressLine, progress, StopsTimeline } from "../loads/load-popups";
import { isLoadLate, shortPlace } from "@/lib/load-meta";

type DFilter = "all" | "driving" | "stopped" | "no_signal" | "location_off" | "no_app";
interface Row {
  d: MapDriverDto;
  loc: CurrentDeviceLocation["location"];
  /** One status for this driver (shared rules: packages/core/driver-status). */
  st: DriverStatus;
  driving: boolean;
  speed: number;
}

/**
 * Live map → Drivers (A03): every active driver, always on (no duty switch), with or without a
 * load. Only the driver's own phone supplies the pin.
 */
export function DriversMapPanel({
  map,
  devices,
  version,
  onFocus,
  onVisiblePhones,
  vehicleInfo = {},
  canAddDriver = false,
  canLoads = false
}: {
  map: MlMap | null;
  devices: MutableRefObject<Map<string, CurrentDeviceLocation>>;
  version: number;
  onVisiblePhones: (ids: string[]) => void;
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
  const [newLoad, setNewLoad] = useState<MapDriverDto | null>(null);
  const [changeFor, setChangeFor] = useState<LoadSummaryDto | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/drivers/map", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Couldn't load drivers"))))
        .then((j: { drivers: MapDriverDto[] }) => live && (setDrivers(j.drivers), setError(null)))
        .catch((e: Error) => live && setError(e.message));
    void load();
    // A tab nobody is looking at does not ask every 30 s; it catches up the moment it is shown again.
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 30_000);
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload]);

  const rows = useMemo(() => {
    void version;
    return (drivers ?? []).map((driver) => {
      // Keep the truck capability for dispatch, but never substitute its position.
      const deviceId = driver.app.state === "no_app" || driver.app.state === "signed_out" ? null : driver.app.phoneDeviceId;
      const d = { ...driver, deviceId };
      const dev = d.deviceId ? devices.current.get(d.deviceId) : undefined;
      const loc = dev?.kind === "phone" ? dev.location : null;
      const speed = loc?.speedKph ?? 0;
      const st = driverStatus({ appState: d.app.state, lastReportAt: d.app.lastReportAt, position: loc ? { at: loc.recordedAt, speedKph: loc.speedKph } : null });
      return { d, loc, st, driving: st.key === "driving", speed };
    });
  }, [drivers, devices, version]);

  const counts = {
    all: rows.length,
    driving: rows.filter((r) => r.driving).length,
    stopped: rows.filter((r) => r.st.key === "stopped").length,
    no_signal: rows.filter((r) => r.st.key === "no_signal").length,
    location_off: rows.filter((r) => r.st.key === "location_off").length,
    no_app: rows.filter((r) => r.st.key === "pending" || r.st.key === "signed_out").length
  };
  const sharing = rows.filter((r) => r.d.app.state === "sharing").length;
  const q = search.trim().toLowerCase();
  const shown = useMemo(() => rows
    .filter((r) => (filter === "all" ? true : filter === "no_app" ? r.st.key === "pending" || r.st.key === "signed_out" : r.st.key === filter))
    .filter((r) => !q || r.d.name.toLowerCase().includes(q) || (r.d.phone ?? "").includes(q) || r.d.load?.reference.toLowerCase().includes(q) || (r.d.vehicle?.name ?? "").toLowerCase().includes(q))
    .sort((a, b) => ORDER.indexOf(a.st.key) - ORDER.indexOf(b.st.key) || Number(!!b.loc) - Number(!!a.loc) || a.d.name.localeCompare(b.d.name)), [rows, filter, q]);

  useEffect(() => {
    onVisiblePhones(shown.flatMap(r => r.loc && r.d.deviceId ? [r.d.deviceId] : []));
  }, [shown, onVisiblePhones]);

  // A driver marker always represents a phone fix.
  const markers = useRef(new Map<string, Marker>());
  useEffect(() => {
    if (!map) return;
    let cancelled = false;
    void import("maplibre-gl").then(({ default: ml }) => {
      if (cancelled) return;
      const keep = new Set<string>();
      for (const r of shown) {
        if (!r.loc) continue;
        keep.add(r.d.id);
        const color = STATE_LOOK[driverState(r)].color;
        let m = markers.current.get(r.d.id);
        if (!m) {
          const el = document.createElement("button");
          el.type = "button";
          el.className = "driver-pin";
          el.setAttribute("aria-label", `${r.d.name} on the map`);

          m = new ml.Marker({ element: el, anchor: "bottom" }).setLngLat([r.loc.longitude, r.loc.latitude]).addTo(map);
          markers.current.set(r.d.id, m);
        }
        const el = m.getElement();
        el.onclick = () => {
          setSelected(r.d.id);
          if (r.d.deviceId) onFocus(r.d.deviceId);
        };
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
        sub.textContent = r.driving ? u.fmtSpeed(r.speed) : STATE_LOOK[driverState(r)].label;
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
  }, [map, shown, selected, onFocus, u]);
  useEffect(
    () => () => {
      for (const m of markers.current.values()) m.remove();
      markers.current.clear();
    },
    []
  );


  const TABS: { k: DFilter; label: string; full?: string; color: string }[] = [
    { k: "all", label: "All", color: "#0a2463" },
    { k: "driving", label: "Driving", color: "#15803d" },
    { k: "stopped", label: "Stopped", color: "#b91c1c" },
    { k: "no_signal", label: "No signal", color: "#64748b" },
    { k: "location_off", label: "Loc. off", full: "Location off", color: "#b91c1c" },
    { k: "no_app", label: "Pending", color: "#c2410c" }
  ];

  const pick = useCallback(
    (r: Row) => {
      setSelected(r.d.id);
      if (r.d.deviceId && r.loc) onFocus(r.d.deviceId);
    },
    [onFocus]
  );
  const focused = useRef(false);
  useEffect(() => {
    if (!map || focused.current || !drivers) return;
    const id = new URLSearchParams(window.location.search).get("focus");
    const match = id && rows.find(r => r.d.deviceId === id);
    if (match && match.loc) {
      focused.current = true;
      pick(match);
    }
  }, [drivers, map, rows, pick]);
  const selIndex = shown.findIndex((r) => r.d.id === selected);
  const sel = selIndex >= 0 ? shown[selIndex]! : null;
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

  // The driver's details open in the list column, so the map stays in full view with the driver on it.
  // Over the map only on phones (the list is a bottom sheet there) or when the list is hidden.
  const [listHost, setListHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const find = () => {
      const el = document.querySelector<HTMLElement>("[data-map-list]");
      setListHost(el && el.offsetParent !== null && window.matchMedia("(min-width: 768px)").matches ? el : null);
    };
    find();
    window.addEventListener("resize", find);
    return () => window.removeEventListener("resize", find);
  }, [selected]);
  const dockHost = listHost ?? map?.getContainer().parentElement ?? null;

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
        <div role="radiogroup" aria-label="Filter drivers" className="grid grid-cols-6 gap-1">
          {TABS.map((t) => {
            const on = filter === t.k;
            return (
              <button
                key={t.k}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={`${counts[t.k]} ${t.full ?? t.label}`}
                title={t.full ?? t.label}
                onClick={() => setFilter(t.k)}
                className={cn("grid cursor-pointer justify-items-center gap-px rounded-lg border-0 px-0.5 py-1 transition-[filter]", on ? "text-white shadow-sm" : "text-foreground hover:brightness-95")}
                style={on ? { background: `linear-gradient(135deg, ${t.color}, color-mix(in srgb, ${t.color} 70%, #000))` } : { background: `color-mix(in srgb, ${t.color} 10%, var(--color-background))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${t.color} 30%, transparent)` }}
              >
                <span className="text-[15px] font-extrabold leading-[18px] tabular-nums" style={on ? undefined : { color: t.color }}>
                  {counts[t.k]}
                </span>
                <span className="w-full truncate text-center text-2xs font-semibold">{t.label}</span>
              </button>
            );
          })}
        </div>
        <p className="m-0 text-2xs text-muted-foreground">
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
                  onLoadChanged={() => setReload((n) => n + 1)}
                  onAssign={() => setAssign(r.d)}
                  onAsk={() => setAsk(r.d)}
                />
              </li>
            ))}
          </ul>
        )}
        <p className="m-2 mt-3 flex items-start gap-1.5 text-2xs text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          Pins show the last location from each driver’s phone. Open Vehicles to see truck trackers.
        </p>
      </div>
      {sel &&
        dockHost &&
        createPortal(
          <DriverDock
            inList={!!listHost}
            r={sel}
            info={sel.d.vehicle ? vehicleInfo[sel.d.vehicle.id] : undefined}
            position={selIndex >= 0 ? `${selIndex + 1} of ${shown.length} drivers` : null}
            canLoads={canLoads}
            onPrev={() => step(-1)}
            onNext={() => step(1)}
            onClose={() => setSelected(null)}
            onLoad={(load) => setQuick({ load, driver: sel.d })}
            onLoadChanged={() => setReload((n) => n + 1)}
            onAssign={() => setAssign(sel.d)}
            onNewLoad={() => setNewLoad(sel.d)}
            onChangeDriver={(l) => setChangeFor(l)}
            onAsk={() => setAsk(sel.d)}
          />,
          dockHost
        )}
      {quick && (
        <LoadQuickView
          load={quick.load}
          driverName={quick.driver.name}
          onClose={() => setQuick(null)}
          onChangeDriver={
            canLoads
              ? () => {
                  setQuick(null);
                  setChangeFor(quick.load);
                }
              : undefined
          }
        />
      )}
      {assign && (
        <AssignLoadDialog
          driver={{ id: assign.id, name: assign.name, phone: assign.phone, vehicle: assign.vehicle, hasTracker: assign.source === "tracker", position: rows.find((r) => r.d.id === assign.id)?.loc ?? null }}
          onClose={() => setAssign(null)}
          onDone={() => setReload((n) => n + 1)}
        />
      )}
      {newLoad && (
        <NewLoadDialog
          driver={{
            id: newLoad.id,
            name: newLoad.name,
            phone: newLoad.phone,
            vehicle: newLoad.vehicle,
            hasTracker: newLoad.source === "tracker",
            hasApp: newLoad.app.state !== "no_app" && newLoad.app.state !== "signed_out",
            position: rows.find((r) => r.d.id === newLoad.id)?.loc ?? null,
            status: rows.find((r) => r.d.id === newLoad.id)?.driving ? "driving" : "free now"
          }}
          onClose={() => setNewLoad(null)}
          onCreated={() => setReload((n) => n + 1)}
        />
      )}
      {changeFor && <ChangeDriverDialog load={changeFor} onClose={() => setChangeFor(null)} onDone={() => setReload((n) => n + 1)} />}
      {ask && <AskLocationDialog driverId={ask.id} driverName={ask.name} since={ask.app.lastReportAt} onClose={() => setAsk(null)} onSent={() => setReload((n) => n + 1)} />}
    </>
  );
}

// ---------- shared bits ----------

type StateKey = DriverStatusKey;
/** The truck picture's colour follows its driver. */
const TRUCK_LOOK: Record<DriverStatusKey, PictureState | undefined> = { driving: "moving", stopped: "stopped", location_off: "offline", no_signal: "offline", signed_out: undefined, pending: undefined };
/** Driving first, then stopped, then the ones that need a look. */
const ORDER: DriverStatusKey[] = ["driving", "stopped", "location_off", "no_signal", "signed_out", "pending"];
function driverState(r: Row): StateKey {
  return r.st.key;
}
const STATE_LOOK: Record<StateKey, { label: string; color: string }> = Object.fromEntries(
  (Object.keys(DRIVER_STATUS_LABEL) as DriverStatusKey[]).map((k) => [k, { label: DRIVER_STATUS_LABEL[k], color: DRIVER_STATUS_COLOR[k] }])
) as Record<StateKey, { label: string; color: string }>;

/** "Driving · 59 mph", "Stopped · 2 h", "No signal · 3 h". */
function StatePill({ k, speed, since }: { k: StateKey; speed?: string; since?: string | null }) {
  const s = STATE_LOOK[k];
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded-full px-1.5 text-2xs font-semibold" style={{ color: ink(s.color), background: `color-mix(in srgb, ${s.color} 12%, transparent)` }}>
      {s.label}{speed ? ` · ${speed}` : since && since !== "just now" ? ` · ${since}` : ""}
    </span>
  );
}

function fmtLate(m: number) {
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

function LoadMini({ load, onOpen, canWrite, onChanged }: { load: LoadSummaryDto; onOpen: () => void; /** May change loads: the status pill is the status menu. */ canWrite: boolean; onChanged: () => void }) {
  const u = useUnits();
  const t = useTime();
  const p = progress(load);
  const late = isLoadLate(load);
  const pw = load.paperwork;
  return (
    // A button in all but tag: the status pill inside it is a button of its own (its menu sets the stage).
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        e.stopPropagation();
        onOpen();
      }}
      className="grid w-full cursor-pointer gap-1 rounded-lg border-0 bg-background/80 px-2 py-1.5 text-left text-foreground shadow-[inset_0_0_0_1px_var(--color-border)] transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--color-primary)]"
      aria-label={`Load ${load.reference}: quick view`}
    >
      <span className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
        <Package className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <b className="truncate">{load.reference}</b>
        <LoadStatusPill load={load} canWrite={canWrite} onChanged={onChanged} />
        <span className={cn("ml-auto shrink-0 text-2xs font-bold", late ? "text-danger" : "text-success")}>
          {load.appointment?.state === "missed" ? "Missed appt" : load.eta ? (late && load.eta.lateByMinutes ? `${fmtLate(load.eta.lateByMinutes)} late` : `ETA ${stopTime(etaStop(load), load.eta.at, t.timeFormat, true)}`) : ""}
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-1 text-xs">
        <i className="size-2 shrink-0 rounded-full bg-stop-pickup" aria-hidden="true" />
        <span className="truncate">{shortPlace(load.pickup.name, load.pickup.address)}</span>
        <span className="text-muted-foreground" aria-label="to">
          →
        </span>
        <i className="size-2 shrink-0 rounded-full bg-stop-delivery" aria-hidden="true" />
        <span className="truncate">{shortPlace(load.delivery.name, load.delivery.address)}</span>
      </span>
      <span className="flex items-center gap-2">
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${p.pct}%`, background: late ? "#b91c1c" : "#1d4ed8" }} />
        </span>
        <span className="shrink-0 text-2xs font-semibold tabular-nums">
          {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")}/{u.fmtDist(p.total / 1000, 0)}
        </span>
        {pw && pw.requiredCount > 0 && (
          <span title="Required paperwork received" className={cn("inline-flex shrink-0 items-center gap-0.5 rounded-md px-1 text-2xs font-semibold tabular-nums", pw.requiredDone >= pw.requiredCount ? "bg-success-soft text-success" : "bg-muted text-muted-foreground")}>
            <FileText className="size-3" aria-hidden="true" />
            {pw.requiredDone}/{pw.requiredCount}
          </span>
        )}
      </span>
    </div>
  );
}

function VehicleRow({ d, info, compact }: { d: MapDriverDto; info?: VehicleInfo; compact?: boolean }) {
  const model = info ? [info.modelYear, info.make, info.model].filter(Boolean).join(" ") : "";
  return (
    <div className={cn("flex items-center gap-2.5 rounded-lg bg-background/80 px-2.5 shadow-[inset_0_0_0_1px_var(--color-border)]", compact ? "py-1.5" : "py-2.5")}>
      <VehiclePicture type="truck" thumb className="h-9 w-12 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-3xs font-bold uppercase tracking-wide text-muted-foreground">
          <Link2 className="size-3" aria-hidden="true" /> {d.vehicle ? "Attached" : "No truck"}
        </span>
        <span className="block truncate text-ui font-semibold">{d.vehicle ? d.vehicle.name : "Phone only"}</span>
        <span className="block truncate text-2xs text-muted-foreground">{d.vehicle ? model || "Assigned vehicle" : "Not in your fleet · location from phone"}</span>
      </span>
      {!d.vehicle && (
        <Link href="/drivers" onClick={(e) => e.stopPropagation()} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-semibold text-primary no-underline hover:border-primary/60">
          <Plus className="size-3.5" aria-hidden="true" /> Attach
        </Link>
      )}
    </div>
  );
}

function DriverCard({ r, info, selected, canLoads, onPick, onLoad, onLoadChanged, onAssign, onAsk }: { /** After the load's status was changed from its pill: fetch the drivers again. */ onLoadChanged: () => void; r: Row; info?: VehicleInfo; selected: boolean; canLoads: boolean; onPick: () => void; onLoad: (l: LoadSummaryDto) => void; onAssign: () => void; onAsk: () => void }) {
  const u = useUnits();
  const { d, loc, driving, speed } = r;
  const k = driverState(r);
  const color = STATE_LOOK[k].color;
  const addr = useAddressState(loc?.latitude ?? null, loc?.longitude ?? null, driving);
  const address = addr.address;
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
      className={cn("relative grid cursor-pointer grid-cols-[minmax(0,1fr)] gap-1 overflow-hidden rounded-xl py-1.5 pl-3 pr-2 transition-shadow", (k === "pending" || k === "signed_out") && "border border-dashed")}
      style={{
        background: `linear-gradient(110deg, color-mix(in srgb, ${color} 9%, var(--color-background)), color-mix(in srgb, ${color} 19%, var(--color-background)))`,
        boxShadow: selected ? `inset 0 0 0 2px #1d4ed8, 0 6px 16px -8px rgb(29 78 216 / .45)` : `inset 0 0 0 1px color-mix(in srgb, ${color} 28%, transparent)`,
        borderColor: k === "pending" || k === "signed_out" ? color : undefined
      }}
    >
      <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r" style={{ background: color }} />
      <div className="grid grid-cols-[30px_minmax(0,1fr)] items-start gap-2">
        <span className="relative">
          <DriverAvatar name={d.name} className="size-[30px] text-2xs" />
          <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-background" style={{ background: color }} />
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span className="flex flex-wrap items-start gap-1">
            <b className="min-w-[90px] flex-1 break-words text-ui leading-4">{d.name}</b>
            <StatePill k={k} speed={driving ? u.fmtSpeed(speed) : undefined} since={k === "stopped" || k === "no_signal" ? sinceText(r.st.since) : null} />
          </span>
          <span className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
            <Battery pct={d.app.batteryPct} charging={d.app.charging} />
            {k === "no_signal" && d.app.lastReportAt ? <><span>Phone last checked in</span><RelativeTime iso={d.app.lastReportAt} /></> : loc ? <><span>{k === "driving" ? "Updated" : "Last move"}</span><RelativeTime iso={loc.recordedAt} /></> : k === "signed_out" ? "Signed out of the app" : k === "pending" ? "Waiting for the app" : "No phone position yet"}
          </span>
        </span>
      </div>
      {loc && (
        <div className="flex min-w-0 items-start gap-1 text-xs leading-4">
          <MapPin className="size-3.5 shrink-0" style={{ color: ink(color) }} aria-hidden="true" />
          <span className="break-words">{address?.label ?? placeText(addr, loc.latitude, loc.longitude)}</span>
        </div>
      )}
      {d.load ? (
        <LoadMini load={d.load} onOpen={() => onLoad(d.load!)} canWrite={canLoads} onChanged={onLoadChanged} />
      ) : canLoads && k !== "pending" ? (
        <Button
          variant="secondary"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            onAssign();
          }}
          className="ml-[50px] w-fit text-primary"
        >
          <Package aria-hidden="true" /> Assign load
        </Button>
      ) : null}
      {(k === "location_off" || k === "no_signal") && (
        <span className="flex flex-wrap items-center gap-1.5">
          <MapPinOff className={cn("size-3.5", k === "location_off" ? "text-danger" : "text-muted-foreground")} aria-hidden="true" />
          <span className={cn("text-2xs", k === "location_off" ? "text-danger" : "text-muted-foreground")}>{k === "location_off" ? "Ask the driver to turn location on" : "Phone stopped sharing. Ask the driver to open RIO GPS"}</span>
          {d.app.canNotify && !canAskAgainAt(d.app.locationAskedAt) && (
            <Button
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                onAsk();
              }}
              className="ml-auto h-7 gap-1 px-2 text-xs"
            >
              <Send aria-hidden="true" /> Ask
            </Button>
          )}
          {d.phone && (
            <a href={`tel:${d.phone}`} onClick={(e) => e.stopPropagation()} className={cn("inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-semibold text-foreground no-underline", !(d.app.canNotify && !canAskAgainAt(d.app.locationAskedAt)) && "ml-auto")}>
              <Phone className="size-3.5" aria-hidden="true" /> Call
            </a>
          )}
        </span>
      )}
      {d.vehicle && <div className="flex min-w-0 items-center gap-1.5 border-t border-foreground/10 pt-1 text-2xs">
        <VehiclePicture type="truck" state={TRUCK_LOOK[k]} thumb className="h-6 w-9 shrink-0 rounded-md" />
        <b className="break-all">{d.vehicle.name}</b>
        <span className="text-muted-foreground">Attached</span>
        <span className="ml-auto truncate text-muted-foreground">{[info?.make, info?.model].filter(Boolean).join(" ")}</span>
      </div>}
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

function DriverDock({ inList, r, info, position, canLoads, onPrev, onNext, onClose, onLoad, onLoadChanged, onAssign, onNewLoad, onChangeDriver, onAsk }: { onLoadChanged: () => void; /** Shown in the list column (map stays clear) instead of floating over the map. */ inList?: boolean; r: Row; info?: VehicleInfo; position: string | null; canLoads: boolean; onPrev: () => void; onNext: () => void; onClose: () => void; onLoad: (l: LoadSummaryDto) => void; onAssign: () => void; onNewLoad: () => void; onChangeDriver: (l: LoadSummaryDto) => void; onAsk: () => void }) {
  const u = useUnits();
  const t = useTime();
  const { d, loc, driving, speed } = r;
  const k = driverState(r);
  const color = STATE_LOOK[k].color;
  const addr = useAddressState(loc?.latitude ?? null, loc?.longitude ?? null, driving);
  const address = addr.address;
  const today = useToday(d.deviceId);
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const load = d.load;
  return (
    <aside
      aria-label={`${d.name}: driver details`}
      className={cn(
        "absolute z-20 flex animate-in flex-col overflow-hidden bg-background",
        inList ? "inset-0 slide-in-from-left-4" : "bottom-3 right-3 top-[68px] w-[380px] max-w-[calc(100%-24px)] rounded-2xl border border-border shadow-pop slide-in-from-right-4"
      )}
    >
      <div className="border-b border-border bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-primary)_8%,var(--color-background)),var(--color-background))] px-4 pb-3 pt-3.5">
        <div className="flex items-start gap-3">
          <span className="relative">
            <DriverAvatar name={d.name} className="size-12 text-base" />
            <span className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-2 border-background" style={{ background: color }} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 truncate text-lg font-bold text-navy dark:text-foreground">{d.name}</h2>
            <p className="m-0 text-xs text-muted-foreground">
              {d.phone ?? "No phone"} · {d.vehicle ? d.vehicle.name : "no truck, phone only"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <IconButton label="Previous driver" variant="secondary" size="icon-sm" onClick={onPrev}>
              <ChevronLeft aria-hidden="true" />
            </IconButton>
            <IconButton label="Next driver" variant="secondary" size="icon-sm" onClick={onNext}>
              <ChevronRight aria-hidden="true" />
            </IconButton>
            <IconButton label="Close driver panel" size="icon-sm" onClick={onClose}>
              <X aria-hidden="true" />
            </IconButton>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <StatePill k={k} since={k === "stopped" || k === "no_signal" ? sinceText(r.st.since) : null} />
          <AppStateChip state={d.app.state} className="h-5 px-1.5 text-2xs" />
          {position && <span className="ml-auto text-2xs font-medium text-muted-foreground">{position}</span>}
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
            <p className="m-0 flex items-start gap-1.5 text-ui">
              <MapPin className="mt-0.5 size-4 shrink-0" style={{ color: ink(color) }} aria-hidden="true" />
              {address?.label ?? placeText(addr, loc.latitude, loc.longitude)}
            </p>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">No position yet.</p>
          )}
          {(k === "location_off" || k === "no_signal") && d.app.canNotify && !canAskAgainAt(d.app.locationAskedAt) && (
            <Button onClick={onAsk}>
              <Send aria-hidden="true" /> Ask to turn location on
            </Button>
          )}

          {load ? (
            <section className="grid gap-2.5 rounded-xl border border-primary/25 bg-primary-soft/30 p-3">
              <div className="flex items-center gap-2">
                <span className="text-2xs font-bold uppercase tracking-wide text-muted-foreground">Load</span>
                <Button variant="link" size="text" onClick={() => onLoad(load)} className="text-base font-bold">
                  {load.reference}
                </Button>
                <LoadStatusPill load={load} canWrite={canLoads} onChanged={onLoadChanged} />
                {load.eta && <span className={cn("ml-auto text-xs font-bold", load.eta.late ? "text-danger" : "text-success")}>ETA {stopTime(etaStop(load), load.eta.at, t.timeFormat, true)}</span>}
              </div>
              <StopsTimeline load={load} />
              <ProgressLine load={load} />
              <div className="grid grid-cols-2 gap-2">
                <Link href={`/loads/${load.id}`} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold text-navy no-underline hover:bg-muted dark:text-foreground">
                  <Package className="size-4" aria-hidden="true" /> Open load
                </Link>
                {canLoads ? (
                  <Button variant="secondary" onClick={() => onChangeDriver(load)}>
                    <Users aria-hidden="true" /> Change driver
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => onLoad(load)}>
                    Quick view
                  </Button>
                )}
              </div>
            </section>
          ) : canLoads && k !== "pending" ? (
            <section className="grid justify-items-start gap-2 rounded-xl border border-dashed border-primary/40 p-3">
              <p className="m-0 text-sm">
                <b>No load right now.</b> <span className="text-muted-foreground">Give {d.name.split(" ")[0]} the next one.</span>
              </p>
              <span className="flex flex-wrap gap-2">
                <Button onClick={onAssign}>
                  <Package aria-hidden="true" /> Assign load
                </Button>
                <Button variant="secondary" onClick={onNewLoad}>
                  <Plus aria-hidden="true" /> New load
                </Button>
              </span>
            </section>
          ) : null}

          <section className="grid gap-1.5">
            <h3 className="m-0 text-2xs font-bold uppercase tracking-wide text-muted-foreground">Vehicle</h3>
            <VehicleRow d={d} info={info} />
          </section>

          {today !== "off" && (
            <section className="grid gap-1.5">
              <h3 className="m-0 text-2xs font-bold uppercase tracking-wide text-muted-foreground">Today</h3>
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
          <a href={`/trips?device=${d.deviceId}&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(new Date().toISOString())}`} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold text-navy no-underline hover:bg-muted dark:text-foreground">
            <History className="size-4" aria-hidden="true" /> Trip history
          </a>
          {d.phone ? (
            <a href={`tel:${d.phone}`} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border-0 bg-navy text-sm font-semibold text-white no-underline">
              <Phone className="size-4" aria-hidden="true" /> Call {d.name.split(" ")[0]}
            </a>
          ) : (
            <Link href="/drivers" className="inline-flex h-9 items-center justify-center rounded-lg border border-border text-sm font-semibold no-underline">
              Driver record
            </Link>
          )}
          {/* Every load this driver had (delivered, cancelled, current), on their profile. */}
          <Link href={`/drivers/${d.id}?tab=loads`} className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold text-navy no-underline hover:bg-muted dark:text-foreground">
            <Package className="size-4" aria-hidden="true" /> Load history
          </Link>
        </div>
      )}
    </aside>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Gauge; label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-background px-2.5 py-2">
      <p className="m-0 flex items-center gap-1 text-2xs text-muted-foreground">
        <Icon className="size-3" aria-hidden="true" />
        {label}
      </p>
      <p className="m-0 mt-0.5 truncate text-[15px] font-bold tabular-nums">{value}</p>
    </div>
  );
}

