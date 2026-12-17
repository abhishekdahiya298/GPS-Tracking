"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { CSV_BOM } from "@rio-gps/core/csv";
import { displayKey, displayOverrides, iconSizes, type MapDisplay } from "./map-display";
import { readMapIcons, resetMapIcons, saveMapIcons, useMapIcons } from "@/lib/map-icons";
import { edgeRows, isFleetIcon, isVehicleTracker } from "@/app/(app)/map/fleet-model";
import { DEFAULT_ORG_MAP_PREFS, type OrgMapPrefs } from "@/lib/org-map-prefs";
import { placeText, useAddressState } from "@/lib/use-address";
import { mainCluster } from "@/lib/map-fit";
import maplibregl, { type Map as MlMap, type Popup } from "maplibre-gl";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Box, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Download, Expand, ExternalLink, Gauge, History, IdCard, KeyRound, Layers, Locate, LocateFixed, MapPin, Maximize2, Minus, Navigation2, PanelLeftClose, PanelLeftOpen, Phone, Plus, Radio, Satellite, Share2, Shrink, Truck, Users, Wifi, X, Zap } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shapeRing } from "@rio-gps/core/geo";
import { SearchInput } from "@/components/app/search-input";
import { DriversMapPanel } from "./drivers-map-panel";
import { EmptyState } from "@/components/app/states";
import { Select } from "@/components/ui/input";
import { pictureState, VehiclePicture } from "@/components/app/vehicle-picture";
import { asVehicleType, VEHICLE_TYPE_LABEL } from "@/lib/schemas/vehicle";
import { PlateTag, VinTag, yearMakeModel } from "@/components/app/vehicle-tags";
import { DriverAvatar } from "../drivers/drivers-view";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Alert } from "@/components/ui/alert";
import { Button, IconButton } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import type { GeofenceDto } from "@/lib/alerts";
import { cn } from "@/lib/cn";
import { availableStyles, MAP_STYLES, type MapStyleId, saveStyle, savedStyle, setBuildings3d, styleUrl, attachGoogleAttribution } from "@/lib/map-style";
import type { CurrentDeviceLocation } from "@/lib/locations";
import { FleetLayer, STATE_COLORS, type FleetPoint } from "./fleet-layer";
import { compass, csvSafe, deviceLabel, FALLBACK_VIEW, fleetCountLine, hasStaleFix, iconName, mapState, MAP_STATES, noTruckPower, shownUntracked, STATE_ORDER, stateBucket, stateWords, untrackedVehicles, type MapState, type TrackerOffer, type UntrackedVehicle } from "./fleet-model";
import { useFleetStream } from "./use-fleet-stream";
import { createMap } from "@/lib/map-create";

// Loaded on first use: most sessions never open history.
const HistoryPanel = dynamic(() => import("./history-panel").then((m) => m.HistoryPanel), { ssr: false });
const ShareDialog = dynamic(() => import("../vehicles/share-dialog").then((m) => m.ShareDialog), { ssr: false });

/** One list card: name/tags, driver/speed, address (up to two lines). */
const ROW_H = 92;
const STATE_LABEL: Record<MapState, string> = { moving: "Moving", idle: "Idling", stopped: "Stopped", power_cut: "Power cut", parked: "Parked (unhooked)", offline: "No signal" };
const STATE_HINT: Record<MapState, string> = {
  moving: "Travelling",
  idle: "Engine on, not moving",
  stopped: "Parked, engine off",
  power_cut: "The truck's power to the tracker is gone: battery flat or switched off, or a loose wire",
  parked: "Unhooked, at last known spot",
  offline: "Not reporting right now; stored data uploads when it is back in coverage"
};
/** Badge grounds: the status colour's soft tint (text uses the status colour itself). */
/** Soft status fill that also works in dark mode (mixed with the page background). */
const tint = (c: string, pct = 26) => `color-mix(in srgb, ${c} ${pct}%, var(--color-background))`;
const STATE_TINT: Record<MapState, string> = { moving: tint("#0f5c2c"), idle: tint("#8f3d06"), stopped: tint("#9c1818"), power_cut: tint("#a16207"), parked: tint("#5a1fc0"), offline: tint("#6b7280") };
const PRIMARY = "#1d4ed8";
/** A status colour used as text or an icon: a touch darker on light pages, brighter in dark mode, so it always reads. */
const ink = (c: string) => `color-mix(in srgb, ${c} 62%, var(--color-foreground))`;
/** "45 min", "2 h 05 min", "2 d 8 h" (same as the phone app). */
function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  if (m >= 1440) return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}
/** One of the four live facts under the speed: coloured like the phone app. */
function Fact({ icon: Icon, label, value, color }: { icon: typeof Truck; label: string; value: string; color: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-hidden rounded-lg border px-1.5 py-1" style={{ background: tint(color, 22), borderColor: tint(color, 45) }}>
      <Icon className="size-3.5 shrink-0" style={{ color: ink(color) }} aria-hidden="true" />
      <span className="flex min-w-0 flex-col">
        <span className="text-3xs font-semibold leading-3 text-muted-foreground">{label}</span>
        <span className="truncate text-xs font-bold leading-4" style={{ color: ink(color) }}>{value}</span>
      </span>
    </div>
  );
}
const STATE_BADGE: Record<MapState, string> = { moving: "Moving", idle: "Idling", stopped: "Stopped", power_cut: "Power cut", parked: "Unhooked", offline: "No signal" };
/** Floating map controls: white, raised, 40px targets. */
const MAP_BTN =
  "grid size-10 cursor-pointer place-items-center border-0 bg-background text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-50";
/** Tracker names often carry the IMEI, e.g. "FTM164 (868038076566554)": show "FTM164" and "…6554". */
function splitName(name: string): { main: string; imei: string | null } {
  const m = /^(.*?)\s*\((\d{6,})\)\s*$/.exec(name);
  return m && m[1] && m[2] ? { main: m[1], imei: `…${m[2].slice(-4)}` } : { main: name, imei: null };
}
/** Below this width the card sits over the bottom sheet instead of beside the list. */
const WIDE = "(min-width: 768px)";
const ZONE_LAYERS = ["fences-fill", "fences-line", "fences-label"];
type Filter = "all" | Exclude<MapState, "parked">;

function ago(iso: string | null, now: number) {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const SUB: Record<MapState, string> = { moving: "", idle: "Idling", stopped: "Parked", power_cut: "Power cut", parked: "Unhooked", offline: "No signal" };

function toPoint(d: CurrentDeviceLocation, now: number, offlineSeconds: number, fmtSpeed?: (kph: number) => string): FleetPoint | null {
  if (!isVehicleTracker(d) || !d.location) return null;
  const state = mapState(d, now, offlineSeconds);
  return {
    sub: hasStaleFix(d, now, offlineSeconds) ? "No GPS" : state === "moving" ? (fmtSpeed && d.location.speedKph !== null ? fmtSpeed(d.location.speedKph) : "") : SUB[state],
    id: d.deviceId,
    name: deviceLabel(d),
    state,
    type: d.vehicle ? asVehicleType(d.vehicle.type) : "other",
    lngLat: [d.location.longitude, d.location.latitude],
    heading: d.location.headingDeg,
    t: Date.parse(d.location.recordedAt)
  };
}

/** The status pill, the same words as every page. stale (no GPS position lately) shows as a note beside it. */
function StatusBadge({ state, stale = false, words }: { state: MapState; stale?: boolean; words?: string }) {
  const look: MapState = state;
  return (
    <span className="inline-flex shrink-0 items-center rounded-full px-2 text-xs font-semibold leading-[18px]" style={{ background: STATE_TINT[look], color: ink(STATE_COLORS[look]) }}>
      {words ?? STATE_BADGE[state]}
      {stale ? " · No GPS" : ""}
    </span>
  );
}

export interface VehicleInfo {
  vin: string | null;
  modelYear: number | null;
  make: string | null;
  model: string | null;
  sortOrder: number | null;
  plateRegion: string | null;
}

/** One vehicle in the list: name, plate/VIN, status, driver, speed and the full address. */
/**
 * The company's vehicles that have no tracker, after the tracked ones: greyed (they are not on the
 * map), each with its picture, name and plate, one friendly line and, for people who can manage
 * vehicles, the way to put a tracker on it (the same dialog as Vehicles and GPS devices).
 */
function NoTrackerGroup({ vehicles, offer, supportEmail, onAdd }: { vehicles: UntrackedVehicle[]; offer: TrackerOffer; supportEmail: string | null; onAdd: (v: UntrackedVehicle) => void }) {
  return (
    <section aria-label="Vehicles with no tracker yet" className="mt-2 pb-1" data-no-tracker>
      <h3 className="m-0 flex items-center gap-1.5 px-1 pb-1 text-2xs font-bold uppercase tracking-wide text-muted-foreground">
        No tracker yet <span className="rounded-full bg-muted px-1.5 tabular-nums">{vehicles.length}</span>
      </h3>
      <ul className="m-0 grid list-none gap-1.5 p-0">
        {vehicles.map((v) => {
          const nm = splitName(v.name);
          return (
            <li key={v.id} className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2.5 rounded-xl border border-dashed border-border bg-muted/40 py-2 pl-3 pr-2.5">
              <VehiclePicture type={v.type} state="offline" className="h-12 w-16 rounded-[10px] bg-background/70 opacity-60 grayscale" />
              <span className="grid min-w-0 gap-1">
                <span className="flex min-w-0 items-center gap-1 overflow-hidden">
                  <Link href={`/vehicles/${v.id}`} className="min-w-0 truncate text-ui font-bold text-muted-foreground no-underline hover:underline">
                    {nm.main}
                  </Link>
                  <PlateTag plate={v.licensePlate} className="bg-background/70" />
                  <span className="ml-auto shrink-0 pl-1 text-2xs text-muted-foreground">{VEHICLE_TYPE_LABEL[asVehicleType(v.type)]}</span>
                </span>
                <span className="text-2xs leading-[15px] text-muted-foreground">{v.onPhone ? "Followed by the driver's phone (Drivers tab). Add a RIO GPS tracker to see it here." : "Not on the map yet. Add a RIO GPS tracker to see it live."}</span>
                {offer === "assign" && (
                  <span>
                    <Button size="sm" variant="secondary" className="h-7 px-2 text-xs" onClick={() => onAdd(v)}>
                      <Plus /> Add tracker
                    </Button>
                  </span>
                )}
                {offer === "plan" && (
                  <Link href="/settings/plan" className="text-xs font-semibold text-primary no-underline hover:underline">
                    See plans with GPS trackers
                  </Link>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {offer && supportEmail && (
        <p className="m-0 px-1 pt-2 text-2xs leading-4 text-muted-foreground">
          RIO GPS trackers show each vehicle live, with trips, stops and alerts, trailers too. Need more?{" "}
          <a href={`mailto:${supportEmail}?subject=${encodeURIComponent("RIO GPS trackers for my vehicles")}`} className="font-semibold text-primary">
            Ask RIO GPS for trackers
          </a>
          .
        </p>
      )}
    </section>
  );
}

function ListRow({
  r,
  info,
  driver,
  active,
  now,
  speed,
  addresses,
  onClick
}: {
  r: { d: CurrentDeviceLocation; state: MapState; stale: boolean; name: string };
  info: VehicleInfo | undefined;
  driver: string | undefined;
  active: boolean;
  now: number;
  speed: string | null;
  addresses: boolean;
  onClick: () => void;
}) {
  const d = r.d;
  const nm = splitName(r.name);
  const loc = d.location;
  // With the street-address service off the server still answers with the nearest town (no outside call).
  const addr = useAddressState(loc ? loc.latitude : null, loc ? loc.longitude : null, r.state === "moving" && addresses);
  const address = addr.address;
  const look: MapState = r.stale ? "offline" : r.state;
  const where = !loc ? "No position yet" : placeText(addr, loc.latitude, loc.longitude);
  const ymm = info ? yearMakeModel(info) : null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-expanded={false}
      title={ymm ?? undefined}
      className={cn(
        "relative grid h-full w-full cursor-pointer grid-cols-[64px_minmax(0,1fr)] items-center gap-2.5 overflow-hidden rounded-xl border-0 py-2 pl-3 pr-2.5 text-left transition-shadow",
        active ? "shadow-[inset_0_0_0_2px_var(--color-primary),0_6px_14px_-6px_rgb(29_78_216/0.5)]" : "shadow-[inset_0_0_0_1px_var(--card-ring)] hover:shadow-[inset_0_0_0_1.5px_var(--card-ring-hover)]"
      )}
      style={{
        backgroundImage: `linear-gradient(110deg, ${tint(STATE_COLORS[look], 14)} 0%, ${tint(STATE_COLORS[look], 34)} 100%)`,
        ["--card-ring" as string]: `color-mix(in srgb, ${STATE_COLORS[look]} 22%, transparent)`,
        ["--card-ring-hover" as string]: `color-mix(in srgb, ${STATE_COLORS[look]} 45%, transparent)`
      }}
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1" style={{ background: STATE_COLORS[look] }} />
      <VehiclePicture type={d.vehicle?.type} state={pictureState(r.state)} className="h-12 w-16 rounded-[10px] bg-background/85 shadow-[inset_0_0_0_1px_white]" />
      <span className="grid min-w-0 gap-[3px]">
        <span className="flex min-w-0 items-center gap-1 overflow-hidden">
          <span className="shrink-0 text-ui font-bold text-foreground">{nm.main}</span>
          <PlateTag plate={d.vehicle?.licensePlate} className="bg-background/70" />
          <VinTag vin={info?.vin} short className="bg-background/70" />
          <span className="ml-auto shrink-0 pl-1 text-2xs tabular-nums text-muted-foreground">{d.lastSeenAt ? ago(d.lastSeenAt, now).replace(/ ago$/, "") : "No data"}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-foreground">
          <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-background/85 px-1.5 text-2xs font-bold" style={{ color: ink(STATE_COLORS[look]) }}>
            {STATE_BADGE[r.state]}
            {speed ? ` · ${speed}` : ""}
          </span>
          {r.stale && (
            <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-muted px-1.5 text-2xs font-bold text-muted-foreground" title="Reporting, but without a new GPS position lately (covered, under metal, or a GPS fault).">
              No GPS
            </span>
          )}
          {noTruckPower(d, r.state) && (
            <span className="inline-flex h-[18px] shrink-0 items-center gap-0.5 rounded-full bg-danger px-1.5 text-2xs font-bold text-danger-foreground" title="Driving, but the tracker gets no power from the truck: its wire or fuse is off. It runs on its own battery.">
              <Zap className="size-3" aria-hidden="true" /> No truck power
            </span>
          )}
          {driver ? (
            <>
              <IdCard className="size-3 shrink-0 text-[#0f766e]" aria-hidden="true" />
              <span className="truncate font-semibold">{driver}</span>
            </>
          ) : (
            <span className="truncate text-muted-foreground">{d.vehicle ? "No driver" : "No vehicle linked"}</span>
          )}
        </span>
        <span className="flex min-w-0 items-start gap-1 text-2xs leading-[15px] text-foreground/75">
          <MapPin className="mt-px size-3 shrink-0" style={{ color: ink(STATE_COLORS[look]) }} aria-hidden="true" />
          <span className="line-clamp-2 [overflow-wrap:anywhere]" title={address?.label ?? where}>
            {where}
          </span>
        </span>
      </span>
    </button>
  );
}

/** Up to this many vehicles, icons show at every zoom instead of dots. */
const NO_VEHICLES: (UntrackedVehicle & { status: string; trackers: number })[] = [];
const AssignDialog = dynamic(() => import("../_fleet/assign-dialog").then((m) => m.AssignDialog));
const SMALL_FLEET = 60;
const CONTROL_SPACE = 62;

export function LiveMap({
  offlineSeconds,
  groups = [],
  canShare = false,
  defaultStyle = "streets",
  addresses = false,
  platformAdmin = false,
  drivers = {},
  vehicleInfo = {},
  mapPrefs = DEFAULT_ORG_MAP_PREFS,
  canDrivers = false,
  canAddDriver = false,
  canLoads = false,
  initialView = "vehicles",
  fleetVehicles = NO_VEHICLES,
  trackerOffer = null,
  supportEmail = null
}: {
  /** Every vehicle of the company (id, name, plate, type, status, tracker count): the ones with no tracker are listed too. */
  fleetVehicles?: (UntrackedVehicle & { status: string; trackers: number })[];
  /** What this person may do about a vehicle with no tracker (pure rule: fleet-model trackerOffer). */
  trackerOffer?: TrackerOffer;
  /** Where to ask RIO GPS for trackers; only sent for people who can manage vehicles. */
  supportEmail?: string | null;
  /** ?view=drivers opens the Drivers list first. */
  initialView?: "vehicles" | "drivers";
  /** May invite drivers (Add driver on the Drivers view). */
  canAddDriver?: boolean;
  /** May assign and edit loads (Assign load, Change driver). */
  canLoads?: boolean;
  /** Show the Vehicles | Drivers switch (needs drivers and locations access). */
  canDrivers?: boolean;
  /** VIN, year/make/model and the company's list order of each vehicle (vehicle id → details). */
  vehicleInfo?: Record<string, VehicleInfo>;
  /** The company's map defaults (Settings → Map display). */
  mapPrefs?: OrgMapPrefs;
  /** Who drives each vehicle now (vehicle id → driver), from the Drivers page. */
  drivers?: Record<string, { name: string; phone: string | null }>;
  offlineSeconds: number;
  /** RIO staff (super admin): also sees tracker diagnostics and IMEIs. Customers see plain status. */
  platformAdmin?: boolean;
  /** The map look chosen in the platform console (Maps & addresses). */
  defaultStyle?: MapStyleId;
  /** Whether an address service is on: then the selected vehicle shows its street address. */
  addresses?: boolean;
  groups?: { id: string; name: string; vehicleIds: string[] }[];
  /** Whether this user may create public share links (the server enforces it regardless). */
  canShare?: boolean;
}) {
  const u = useUnits();
  const time = useTime();
  // Read from callbacks that are set up once (stream handlers, the popup effect).
  const timeRef = useRef(time);
  timeRef.current = time;
  const mapDiv = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  const layer = useRef<FleetLayer | null>(null);
  const icons = useMapIcons();
  const hover = useRef<Popup | null>(null);
  const fitted = useRef(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // Vehicles | Drivers (A03). Drivers is always on: every active driver, with or without a load.
  // From the URL on the server too (?view=drivers), so the first render matches and nothing flickers.
  const [mode, setMode] = useState<"vehicles" | "drivers">(initialView === "drivers" && canDrivers ? "drivers" : "vehicles");
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [deepLink, setDeepLink] = useState<{ device: string; from: string; to: string } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [groupId, setGroupId] = useState("");
  const [sort, setSort] = useState<"order" | "status" | "name" | "recent" | "speed">("order");
  const [overrides, setOverrides] = useState<Partial<MapDisplay>>({});
  useEffect(() => {
    try {
      setOverrides(displayOverrides(JSON.parse(localStorage.getItem(displayKey) ?? "{}")));
    } catch {
      // Blocked storage or a stale preference. Keep company defaults.
    }
  }, []);
  const saveDisplay = (next: Partial<MapDisplay>) => {
    setOverrides(next);
    try {
      if (Object.keys(next).length) localStorage.setItem(displayKey, JSON.stringify(next));
      else localStorage.removeItem(displayKey);
    } catch {
      // Session-only when storage is unavailable.
    }
  };
  const display: MapDisplay = { ...mapPrefs, size: "Auto", follow: true, ...overrides };
  const { cluster: clustered, labels: showLabels, nearby: showNearby, zones: showZones } = display;
  useEffect(() => layer.current?.setSize(display.size), [map, display.size]);
  const [now, setNow] = useState(() => Date.now());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [nearbyOpen, setNearbyOpen] = useState(true);
  const showZonesRef = useRef(mapPrefs.zones);
  showZonesRef.current = showZones;
  const driverIds = useRef(new Set<string>());
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [follow, setFollow] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [mapStyle, setMapStyle] = useState<MapStyleId>(defaultStyle);
  // Google package: Google and Satellite join the free styles (known only in the browser).
  const [styles, setStyles] = useState<ReadonlyArray<{ id: MapStyleId; label: string }>>(MAP_STYLES);
  useEffect(() => setStyles(availableStyles()), []);
  const [bearing, setBearing] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [is3d, setIs3d] = useState(false);
  // An explicit 2D choice takes precedence over automatic tilt on Live 3D selections.
  const preferFlat = useRef(false);
  useEffect(() => {
    layer.current?.setIconPrefs(is3d ? { ...icons, style: "top" } : icons);
  }, [icons, is3d]);
  const is3dRef = useRef(false);
  is3dRef.current = is3d;
  const styleRef = useRef<MapStyleId>("streets");
  styleRef.current = mapStyle;
  /** Pan the map so a vehicle picked on the map isn't left under the card. */
  const centerOnRef = useRef<(id: string) => void>(() => undefined);
  const shellRef = useRef<HTMLDivElement>(null);
  /** Zones are fetched once and re-added whenever the base map changes. */
  const fencesRef = useRef<GeofenceDto[] | null>(null);
  // Read inside stream callbacks that are created once.
  const followRef = useRef<string | null>(null);
  followRef.current = follow ? selected : null;
  // The layer tracks the followed vehicle every frame while it glides.
  useEffect(() => {
    layer.current?.setFollow(follow ? selected : null);
  }, [follow, selected]);

  const mapRef = useRef<MlMap | null>(null);

  const { devices, conn, version, loaded } = useFleetStream({
    onSnapshot: (list) => {
      const pts = list.map((d) => toPoint(d, Date.now(), offlineSeconds, u.fmtSpeed)).filter((p): p is FleetPoint => p !== null);
      layer.current?.reset(pts);
      fitFleet(false);
    },
    onUpdate: (list) => {
      const pts = list.map((d) => toPoint(d, Date.now(), offlineSeconds, u.fmtSpeed)).filter((p): p is FleetPoint => p !== null);
      layer.current?.upsert(pts);
      // Follow mode: keep the selected vehicle in view as it moves.
      const f = followRef.current;
      const hit = f ? pts.find((p) => p.id === f) : undefined;
      // While gliding, the layer keeps the camera on the drawn marker every frame.
      if (hit && !layer.current?.isGliding(hit.id) && !mapRef.current?.isMoving()) {
        const headingUp = is3dRef.current && hit.state === "moving" && hit.heading != null;
        mapRef.current?.easeTo({ center: hit.lngLat, ...(headingUp ? { bearing: hit.heading! } : {}), duration: 900 });
      }
    },
    onAlert: (a) => {
      toast.warning(`${a.vehicleName ?? "A vehicle"}: ${a.ruleName}`, {
        description: timeRef.current.time(a.occurredAt),
        action: { label: "View", onClick: () => window.location.assign("/alerts") }
      });
    }
  });

  // Fit to the fleet (first snapshot, or on demand). Fallback: North America.
  const fitFleet = useCallback(
    (animate = true, visibleIds?: Set<string>) => {
      const m = map ?? mapRef.current;
      if (!m || (!animate && !m.getSource("track"))) return;
      const b = new maplibregl.LngLatBounds();
      const pts: [number, number][] = [];
      for (const d of devices.current.values()) {
        if (visibleIds && !visibleIds.has(d.deviceId)) continue;
        if (!d.location || (modeRef.current === "drivers" ? !driverIds.current.has(d.deviceId) : !isVehicleTracker(d))) continue;
        pts.push([d.location.longitude, d.location.latitude]);
      }
      (animate ? pts : mainCluster(pts)).forEach((p) => b.extend(p));
      if (b.isEmpty()) return;
      if (!animate && fitted.current) return;
      const opening = !fitted.current;
      fitted.current = true;
      // Opening: one smooth flight from the wide view down onto the fleet (like the phone app);
      // afterwards "Fit all" is a short move.
      m.fitBounds(b, { pitch: 0, bearing: 0, padding: { top: 90, bottom: 70, left: 80, right: 90 }, maxZoom: pts.length === 1 ? 16 : 13, duration: opening ? 1150 : 500 });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map]
  );

  const updateDriverIds = useCallback((ids: string[]) => {
    driverIds.current = new Set(ids);
    if (modeRef.current === "drivers") fitFleet(false);
  }, [fitFleet]);

  // Map init (once).
  useEffect(() => {
    if (!mapDiv.current) return;
    const initialStyle = savedStyle();
    setMapStyle(initialStyle);
    const m = createMap(maplibregl.Map, { container: mapDiv.current, style: styleUrl(initialStyle), center: FALLBACK_VIEW.center, zoom: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? FALLBACK_VIEW.zoom : 0.6, attributionControl: { compact: true } });
    if (!m) return;
    attachGoogleAttribution(m);
    mapRef.current = m;
    m.getCanvas().setAttribute("aria-label", "Fleet map. Use the vehicle list for keyboard access.");
    m.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: u.speed === "mph" ? "imperial" : "metric" }), "bottom-right");
    m.on("styleimagemissing", (e) => {
      // The OpenFreeMap styles reference a few icons their sprites don't ship.
      if (!isFleetIcon(e.id) && !m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    // Panning by hand means "let me look around": stop following.
    m.on("dragstart", () => setFollow(false));
    m.on("rotatestart", (event) => {
      if (event.originalEvent) setFollow(false);
    });
    m.on("rotate", () => setBearing(Math.round(m.getBearing())));
    m.on("error", (e) => {
      console.error("map error", e.error);
      if (!m.isStyleLoaded()) setMapError("Map tiles failed to load. Vehicle positions are still updating in the list.");
    });
    const fl = new FleetLayer(m, {
      liveModels: true,
      onSelect: (id) => {
        centerOnRef.current(id);
      },
      onHover: (id, ll) => {
        hover.current?.remove();
        hover.current = null;
        if (!id || !ll) return;
        const d = devicesRef.current.get(id);
        if (!d) return;
        const el = document.createElement("div");
        el.className = "text-xs font-medium";
        el.textContent = deviceLabel(d);
        hover.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 16 }).setLngLat(ll).setDOMContent(el).addTo(m);
      }
    });
    layer.current = fl;
    if (modeRef.current === "drivers") fl.filter(null, new Set());
    fl.setIconPrefs(readMapIcons());

    const addFences = (list: GeofenceDto[]) => {
      if (m.getSource("fences")) return;
      m.addSource("fences", {
        type: "geojson",
        data: { type: "FeatureCollection", features: list.map((f) => ({ type: "Feature", properties: { name: f.name, color: f.color }, geometry: { type: "Polygon", coordinates: [shapeRing(f.shape)] } })) }
      });
      m.addLayer({ id: "fences-fill", type: "fill", source: "fences", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.1 } }, "track-line");
      m.addLayer({ id: "fences-line", type: "line", source: "fences", paint: { "line-color": ["get", "color"], "line-width": 1.5 } }, "track-line");
      if (m.getStyle().glyphs) {
        m.addLayer(
          { id: "fences-label", type: "symbol", source: "fences", minzoom: 12, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12 }, paint: { "text-color": "#374151", "text-halo-color": "#fff", "text-halo-width": 1.5 } },
          "track-line"
        );
      }
      const visible = showZonesRef.current ? "visible" : "none";
      for (const id of ZONE_LAYERS) if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", visible);
    };

    // Runs for the first style and again after every base-map switch (setStyle drops our layers).
    let first = true;
    m.on("style.load", () => {
      setMapError(null);
      m.setProjection({ type: "globe" });
      if (!m.getSource("track")) {
        m.addSource("track", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({ id: "track-line", type: "line", source: "track", paint: { "line-color": "#2f5bea", "line-width": 4, "line-opacity": 0.85 }, layout: { "line-join": "round", "line-cap": "round" } });
      }
      // Trip replay: the part already played (green) over the full track (blue), and the stops.
      if (!m.getSource("track-done")) {
        m.addSource("track-done", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({ id: "track-done", type: "line", source: "track-done", paint: { "line-color": "#16a34a", "line-width": 4.5 }, layout: { "line-join": "round", "line-cap": "round" } });
      }
      if (!m.getSource("track-stops")) {
        m.addSource("track-stops", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({ id: "track-stops", type: "circle", source: "track-stops", paint: { "circle-radius": 6, "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } });
      }
      fl.install();
      if (is3dRef.current) setBuildings3d(m, true, styleRef.current === "dark");
      if (!m.getSource("track-pos")) {
        m.addSource("track-pos", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({
          id: "track-pos",
          type: "symbol",
          source: "track-pos",
          layout: { "icon-image": "veh-moving", "icon-rotate": ["to-number", ["coalesce", ["get", "heading"], 0]], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-size": 1.15 }
        });
      }
      if (first) {
        first = false;
        // Seed from whatever the stream already has (snapshot may arrive before the style).
        fl.reset([...devicesRef.current.values()].map((d) => toPoint(d, Date.now(), offlineSeconds, u.fmtSpeed)).filter((p): p is FleetPoint => p !== null));
        fitFleetRef.current(false);
        // Zones overlay (skipped if the role can't read zones).
        fetch("/api/geofences", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((b: { geofences: GeofenceDto[] } | null) => {
            if (!b || !mapRef.current) return;
            fencesRef.current = b.geofences;
            addFences(b.geofences);
          })
          .catch((err) => console.error("zones failed to load", err));
      } else if (fencesRef.current) {
        addFences(fencesRef.current);
      }
    });
    setMap(m);
    return () => {
      fl.destroy();
      m.remove();
      mapRef.current = null;
      layer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Base-map switch: remembered per browser.
  const switchStyle = (id: MapStyleId) => {
    setMapStyle(id);
    styleRef.current = id;
    saveStyle(id);
    mapRef.current?.setStyle(styleUrl(id));
  };

  // 3D: tilt the camera and raise buildings to their real height (like Mapbox's 3D view).
  const toggle3d = () => {
    const m = mapRef.current;
    if (!m) return;
    const on = !is3d;
    preferFlat.current = !on;
    setIs3d(on);
    setBuildings3d(m, on, mapStyle === "dark");
    const center = selected && layer.current?.displayed(selected);
    m.easeTo({
      ...(center ? { center } : {}),
      pitch: on ? 55 : 0,
      bearing: on ? m.getBearing() : 0,
      zoom: on && center ? Math.max(m.getZoom(), 16) : m.getZoom(),
      duration: 700
    });
  };

  // Full screen for the whole tracking view (list + map), not just the canvas.
  useEffect(() => {
    const on = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else shellRef.current?.requestFullscreen().catch(() => toast.error("Full screen isn't available in this browser."));
  };

  const locateMe = () => {
    if (!navigator.geolocation) {
      toast.error("Your browser can't share its location.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFollow(false);
        mapRef.current?.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: Math.max(mapRef.current.getZoom(), 13), duration: 700 });
      },
      () => toast.error("Couldn't get your location. Check the browser's location permission."),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 }
    );
  };

  const devicesRef = devices;
  const fitFleetRef = useRef(fitFleet);
  fitFleetRef.current = fitFleet;

  // Re-evaluate offline state periodically (no events arrive from a silent device).
  useEffect(() => {
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      const pts = [...devices.current.values()].map((d) => toPoint(d, n, offlineSeconds, u.fmtSpeed)).filter((p): p is FleetPoint => p !== null);
      layer.current?.upsert(pts.filter((p) => p.state === "offline"));
    }, 30_000);
    return () => clearInterval(t);
  }, [devices, offlineSeconds, u.fmtSpeed]);

  // Deep link from trip reports: /map?device=<id>&from=<ISO>&to=<ISO>
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const device = q.get("device");
    const f = q.get("from");
    const t = q.get("to");
    if (device && f && t && !Number.isNaN(Date.parse(f)) && !Number.isNaN(Date.parse(t))) setDeepLink({ device, from: f, to: t });
    const focusId = q.get("focus");
    if (focusId) setFocusParam(focusId);
    // /map?trips=<deviceId>: open that vehicle's trip history (last 24 hours).
    const tripsId = q.get("trips");
    if (tripsId) setTripsParam(tripsId);
  }, []);
  const [tripsParam, setTripsParam] = useState<string | null>(null);
  useEffect(() => {
    if (!tripsParam || !loaded) return;
    if (devices.current.has(tripsParam)) {
      setSelected(tripsParam);
      setPanelOpen(true);
      setHistoryFor(tripsParam);
    }
    setTripsParam(null);
  }, [tripsParam, loaded, devices, version]);
  // /map?focus=<deviceId> (from Vehicles "Show on map"): select and center once the snapshot has it.
  const [focusParam, setFocusParam] = useState<string | null>(null);
  useEffect(() => {
    if (!focusParam || !loaded || !map) return;
    const device = devices.current.get(focusParam);
    if (mode === "vehicles" && device && isVehicleTracker(device)) focus(focusParam);
    setFocusParam(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusParam, loaded, map, version]);
  useEffect(() => {
    if (deepLink && loaded && devices.current.has(deepLink.device)) {
      setSelected(deepLink.device);
      setPanelOpen(true);
      setHistoryFor(deepLink.device);
    }
  }, [deepLink, loaded, devices, version]);

  // List (recomputed at most once per stream tick, not per GPS event).
  const all = useMemo(() => {
    const rows = [...devices.current.values()].filter(isVehicleTracker).map((d) => ({ d, state: mapState(d, now, offlineSeconds), stale: hasStaleFix(d, now, offlineSeconds), name: deviceLabel(d) }));
    const byName = (a: (typeof rows)[number], b: (typeof rows)[number]) => a.name.localeCompare(b.name, undefined, { numeric: true });
    const order = (r: (typeof rows)[number]) => (r.d.vehicle ? (vehicleInfo[r.d.vehicle.id]?.sortOrder ?? null) : null);
    const byStatus = (a: (typeof rows)[number], b: (typeof rows)[number]) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || byName(a, b);
    rows.sort(
      sort === "order"
        ? (a, b) => {
            // The company's numbered vehicles first (1, 2, …), then everyone else moving first.
            const oa = order(a);
            const ob = order(b);
            if (oa !== null || ob !== null) return oa === null ? 1 : ob === null ? -1 : oa - ob || byStatus(a, b);
            return byStatus(a, b);
          }
        : sort === "name"
        ? byName
        : sort === "recent"
          ? (a, b) => Date.parse(b.d.lastSeenAt ?? "1970-01-01") - Date.parse(a.d.lastSeenAt ?? "1970-01-01") || byName(a, b)
          : sort === "speed"
            ? (a, b) => (b.d.location?.speedKph ?? -1) - (a.d.location?.speedKph ?? -1) || byName(a, b)
            : byStatus
    );
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, now, offlineSeconds, sort, vehicleInfo]);
  // Group filter: the list, the counts and the map all narrow to the group's vehicles.
  const groupSet = useMemo(() => {
    const g = groups.find((x) => x.id === groupId);
    return g ? new Set(g.vehicleIds) : null;
  }, [groups, groupId]);
  const scoped = useMemo(() => (groupSet ? all.filter((r) => r.d.vehicle && groupSet.has(r.d.vehicle.id)) : all), [all, groupSet]);
  const counts = useMemo(() => {
    const c = { all: scoped.length, moving: 0, idle: 0, stopped: 0, power_cut: 0, offline: 0 };
    for (const r of scoped) c[stateBucket(r.state)]++;
    return c;
  }, [scoped]);
  // Vehicles with no tracker: in the list (under "No tracker yet"), never on the map or in a status count.
  const untracked = useMemo(() => untrackedVehicles(fleetVehicles, new Set(all.flatMap((r) => (r.d.vehicle ? [r.d.vehicle.id] : [])))), [fleetVehicles, all]);
  const noTracker = useMemo(() => shownUntracked(untracked, { filter, search, group: groupSet }), [untracked, filter, search, groupSet]);
  const untrackedInScope = useMemo(() => (groupSet ? untracked.filter((v) => groupSet.has(v.id)) : untracked), [untracked, groupSet]);
  const countLine = fleetCountLine(counts.all, untrackedInScope.length, untrackedInScope.filter((v) => v.onPhone).length);
  const [trackerFor, setTrackerFor] = useState<UntrackedVehicle | null>(null);
  const fleetTotal = counts.all + untrackedInScope.length;
  // Power cut gets its own chip only when a truck has it, so the usual five still fit.
  const chipStates = MAP_STATES.filter((f) => f !== "power_cut" || counts.power_cut > 0 || filter === "power_cut");
  const q = search.trim().toLowerCase();
  const rows = useMemo(
    () => scoped.filter((r) => (filter === "all" || stateBucket(r.state) === filter) && (!q || r.name.toLowerCase().includes(q) || (r.d.vehicle?.licensePlate ?? "").toLowerCase().includes(q) || (r.d.vehicle ? (drivers[r.d.vehicle.id]?.name ?? "") : "").toLowerCase().includes(q) || (r.d.vehicle ? (vehicleInfo[r.d.vehicle.id]?.vin ?? "") : "").toLowerCase().includes(q))),
    [scoped, filter, q, drivers, vehicleInfo]
  );
  const shownTotal = rows.length + noTracker.length;

  // Keep the map filter in step with the list.
  useEffect(() => {
    if (mode === "drivers") {
      layer.current?.filter(null, new Set());
      return;
    }
    layer.current?.filter(filter === "all" ? null : filter === "stopped" ? ["stopped", "parked"] : [filter], q || groupSet ? new Set(rows.map((r) => r.d.deviceId)) : null);
    if (selected && !historyFor && !sharing && (q || groupSet || filter !== "all") && !rows.some(r => r.d.deviceId === selected)) {
      setSelected(null);
    }
  }, [filter, q, groupSet, rows, mode, map, selected, historyFor, sharing]);
  useEffect(() => {
    if (mode === "vehicles") fitFleet(false);
  }, [mode, fitFleet]);

  useEffect(() => {
    layer.current?.setLabels(showLabels);
  }, [showLabels, map]);
  useEffect(() => {
    layer.current?.setClustering(clustered);
  }, [clustered, map]);
  // A small fleet shows its vehicle icons at every zoom for ungrouped vehicles.
  const smallFleet = all.length <= SMALL_FLEET;
  useEffect(() => {
    layer.current?.setSmallFleet(smallFleet);
  }, [smallFleet, map]);

  /** Download what the list shows right now (after search and filters) as a spreadsheet file. */
  const exportCsv = () => {
    const head = ["vehicle", "plate", "type", "status", `speed_${u.speed === "mph" ? "mph" : "kmh"}`, "ignition", "latitude", "longitude", "last_gps_fix", "time_zone"];
    const lines = rows.map((r) => {
      const l = r.d.location;
      return [
        r.name,
        r.d.vehicle?.licensePlate ?? "",
        r.d.vehicle ? VEHICLE_TYPE_LABEL[asVehicleType(r.d.vehicle.type)] : "",
        r.stale ? "No current GPS" : STATE_LABEL[r.state],
        l?.speedKph === null || l?.speedKph === undefined ? "" : Math.round(u.speed_(l.speedKph)),
        l?.ignition === null || l?.ignition === undefined ? "" : l.ignition ? "on" : "off",
        l ? l.latitude.toFixed(6) : "",
        l ? l.longitude.toFixed(6) : "",
        l ? time.iso(l.recordedAt) : "",
        l ? time.abbr(l.recordedAt) : ""
      ]
        .map(csvSafe)
        .join(",");
    });
    const blob = new Blob([CSV_BOM + [head.join(","), ...lines].join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `fleet-positions-${time.dayKey(new Date().toISOString())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast.success(`Exported ${rows.length} vehicle${rows.length === 1 ? "" : "s"}.`);
  };
  useEffect(() => {
    if (!map) return;
    for (const id of ZONE_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", showZones ? "visible" : "none");
  }, [showZones, map]);
  // Following only makes sense while one vehicle is selected.
  useEffect(() => {
    if (!selected || historyFor) setFollow(false);
  }, [selected, historyFor]);

  // Selection: halo on the map; details show in the floating card.
  const sel = selected ? devices.current.get(selected) : undefined;
  const selState: MapState = sel ? mapState(sel, now, offlineSeconds) : "offline";
  const selStale = sel ? hasStaleFix(sel, now, offlineSeconds) : false;
  useEffect(() => {
    layer.current?.select(selected);
  }, [selected, map]);
  useEffect(() => {
    if (!selected) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !historyFor && !sharing) setSelected(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [selected, historyFor, sharing]);

  // Only the phone sheet overlaps the map. Centre desktop vehicles in the full map area.
  const paddedRef = useRef(false);
  const cardPadding = useCallback((expanded: boolean) => {
    paddedRef.current = true;
    const viewport = mapRef.current?.getContainer();
    const height = viewport?.clientHeight ?? 0;
    if (window.matchMedia(WIDE).matches) return { top: 0, right: 0, bottom: 0, left: 0 };
    return !expanded
      ? { top: 60, right: 0, bottom: 96, left: 0 }
      : { top: 120, right: 0, bottom: Math.min(360, Math.round(height * 0.55)), left: 0 };
  }, []);
  useEffect(() => {
    if (!map || !selected || historyFor) return;
    const reposition = () => {
      if (paddedRef.current) map.setPadding(cardPadding(detailsOpen));
    };
    map.on("resize", reposition);
    return () => { map.off("resize", reposition); };
  }, [map, selected, historyFor, cardPadding, detailsOpen]);
  const focus = useCallback(
    (id: string, startFollowing = false) => {
      setSelected(id);
      setPanelOpen(true);
      setDetailsOpen(true);
      setSheetOpen(false);
      const d = devices.current.get(id);
      if (!map || !d?.location) {
        setFollow(false);
        return;
      }
      const tilted = is3d || (icons.style === "top" && !preferFlat.current);
      if (tilted && !is3d) {
        setIs3d(true);
        setBuildings3d(map, true, styleRef.current === "dark");
      }
      const center = layer.current?.displayed(id) ?? [d.location.longitude, d.location.latitude] as [number, number];
      const heading = layer.current?.displayedHeading(id) ?? d.location.headingDeg;
      const moving = mapState(d, Date.now(), offlineSeconds) === "moving";
      const autoFollow = display.follow && tilted && moving && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const driving = startFollowing || autoFollow;
      setFollow(driving);
      // Start just behind the cab in Follow. Otherwise show a three-quarter view
      // on entry and preserve the dispatcher's orientation on subsequent picks.
      const bearing = tilted && driving && moving && heading != null ? heading : tilted && !is3d ? 32 : map.getBearing();
      map.flyTo({
        center, bearing, pitch: tilted ? 55 : 0,
        zoom: Math.max(map.getZoom(), tilted ? 16 : smallFleet ? 14 : 15.5),
        padding: cardPadding(true), duration: 800
      });
    },
    [map, devices, icons.style, is3d, offlineSeconds, display.follow, smallFleet, cardPadding]
  );
  centerOnRef.current = focus;
  // Drivers view: fly to the driver; the docked driver panel replaces the vehicle card.
  const flyToDevice = useCallback(
    (id: string) => {
      const d = devices.current.get(id);
      if (d?.location) map?.flyTo({ center: [d.location.longitude, d.location.latitude], zoom: Math.max(map.getZoom(), 13), padding: { top: 80, bottom: 40, left: 40, right: 420 }, duration: 700 });
    },
    [map, devices]
  );
  // Card closed (or history opened): give the map its full area back.
  useEffect(() => {
    if ((selected && !historyFor) || !paddedRef.current) return;
    paddedRef.current = false;
    mapRef.current?.easeTo({ padding: { top: 0, right: 0, bottom: 0, left: 0 }, duration: 300 });
  }, [selected, historyFor]);

  const toggleDetails = () => {
    setDetailsOpen(!detailsOpen);
    if (sel?.location) map?.easeTo({ padding: cardPadding(!detailsOpen), duration: 300 });
  };

  // Windowed list: only the visible rows are rendered.
  const listRef = useRef<HTMLDivElement>(null);
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(WIDE);
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const expandedIndex = desktop && detailsOpen && !historyFor ? rows.findIndex(r => r.d.deviceId === selected) : -1;
  const [expandedHeight, setExpandedHeight] = useState(350);
  const [expandedRow, setExpandedRow] = useState<HTMLLIElement | null>(null);
  useEffect(() => {
    if (!expandedRow) return;
    const observer = new ResizeObserver(() => {
      if (expandedRow.offsetHeight) setExpandedHeight(expandedRow.offsetHeight);
    });
    observer.observe(expandedRow);
    return () => observer.disconnect();
  }, [expandedRow]);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(600);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, historyFor]);
  // Filtering a long, scrolled fleet should immediately reveal the first result.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [groupId, q, filter, sort, historyFor, mode]);
  // Keep the selected vehicle's row in view (selection can come from the map, a link or search).
  useEffect(() => {
    const el = listRef.current;
    if (!el || !selected) return;
    const i = rows.findIndex((r) => r.d.deviceId === selected);
    if (i < 0) return;
    const top = i * ROW_H;
    if (detailsOpen && window.matchMedia(WIDE).matches) {
      el.scrollTop = top;
      return;
    }
    if (top < el.scrollTop || top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTo({ top: Math.max(0, top - el.clientHeight / 2 + ROW_H / 2) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, panelOpen, historyFor, detailsOpen, desktop]);
  // Keep the expanded row's extra height in the spacers even after it scrolls out of view.
  const extra = expandedIndex < 0 ? 0 : Math.max(0, expandedHeight - ROW_H);
  const start = Math.max(0, Math.floor((scrollTop - extra) / ROW_H) - 5);
  const end = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + 5);
  const paddingTop = start * ROW_H + (expandedIndex < start ? extra : 0);
  const paddingBottom = (rows.length - end) * ROW_H + (expandedIndex >= end ? extra : 0);

  const connLabel = conn === "live" ? "Live" : conn === "connecting" ? "Connecting…" : "Reconnecting…";
  const historyDevice = historyFor ? devices.current.get(historyFor) : undefined;

  const renderPanel = () => (
    <>
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <h1 className="m-0 text-base font-extrabold tracking-tight text-primary">Live map</h1>
        {/* Every vehicle of the company counts here, with how many have no tracker; the status chips count tracked ones. */}
        <span className="min-w-0 truncate text-xs text-muted-foreground" data-fleet-count title={countLine ?? undefined}>
          {mode === "drivers" ? "Driver phones" : shownTotal === fleetTotal ? (countLine ?? `${fleetTotal} vehicle${fleetTotal === 1 ? "" : "s"}`) : `${shownTotal} of ${fleetTotal} vehicle${fleetTotal === 1 ? "" : "s"}`}
        </span>
        <span role="status" className={cn("ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-semibold", conn === "live" ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>
          {conn === "live" ? <span aria-hidden="true" className="live-ping inline-block size-1.5 rounded-full bg-current" /> : <Radio className="size-3" aria-hidden="true" />} {connLabel}
        </span>
      </div>

      {canDrivers && !historyFor && (
        <div role="tablist" aria-label="Show" className="mx-3 mb-2 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
          {(
            [
              ["vehicles", "Vehicles", "On trackers", Truck],
              ["drivers", "Drivers", "On phones", Users]
            ] as const
          ).map(([k, label, hint, Icon]) => {
            const on = mode === k;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => {
                  if (mode === k) return;
                  setSelected(null);
                  setFollow(false);
                  hover.current?.remove();
                  driverIds.current.clear();
                  fitted.current = false;
                  setMode(k);
                }}
                className={cn("flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left", on ? "bg-[linear-gradient(135deg,#1849c6,#0a2463)] text-white shadow-card" : "bg-transparent text-foreground hover:bg-background/60")}
              >
                <span className={cn("grid size-7 shrink-0 place-items-center rounded-md", on ? "bg-white/15" : "bg-background text-primary")}>
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 leading-tight">
                  <b className="block truncate text-ui">{label}</b>
                  <span className={cn("block truncate text-2xs", on ? "text-white/75" : "text-muted-foreground")}>{hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {historyFor && historyDevice ? (
        <div className="min-h-0 flex-1 overflow-auto border-t border-border">
          <HistoryPanel
            key={historyFor}
            map={map}
            deviceId={historyFor}
            vehicleType={historyDevice.vehicle?.type ?? "truck"}
            deviceName={deviceLabel(historyDevice)}
            initial={deepLink?.device === historyFor ? deepLink : null}
            onClose={() => {
              setHistoryFor(null);
              setDeepLink(null);
            }}
          />
        </div>
      ) : mode === "drivers" && canDrivers ? (
        <DriversMapPanel onVisiblePhones={updateDriverIds} map={map} devices={devices} version={version} onFocus={flyToDevice} vehicleInfo={vehicleInfo} canAddDriver={canAddDriver} canLoads={canLoads} />
      ) : (
        <>
          <div className="@container grid grid-cols-[minmax(0,1fr)] gap-2 border-b border-border bg-gradient-to-b from-background to-canvas px-3 pb-2.5">
            <div className="flex min-w-0 gap-1.5">
              <div className="min-w-0 flex-1">
                <SearchInput value={search} onChange={setSearch} placeholder="Vehicle, driver, plate, VIN" label="Search vehicles" debounceMs={150} className="sm:w-full" />
              </div>
              <Select aria-label="Sort vehicles" title="Sort" className="w-[6.5rem] shrink-0 px-2 text-xs" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                <option value="order">Your order</option>
                <option value="status">Moving first</option>
                <option value="name">Name</option>
                <option value="recent">Latest update</option>
                <option value="speed">Speed</option>
              </Select>
              <Button size="md" variant="secondary" className="shrink-0 px-2.5" onClick={exportCsv} disabled={rows.length === 0} aria-label="Export this list as CSV" title="Export this list as CSV">
                <Download />
              </Button>
            </div>
            {/* Always one row; each tile is as wide as its label ("Power cut" never wraps) and shares the rest.
                On a very narrow screen the row scrolls sideways instead of wrapping. */}
            <div role="radiogroup" aria-label="Filter by status" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(["all", ...chipStates] as Filter[]).map((f) => {
                const on = filter === f;
                const n = f === "all" ? fleetTotal : counts[f]; // All lists every vehicle, the ones without a tracker too
                const color = f === "all" ? PRIMARY : STATE_COLORS[f];
                return (
                  <button
                    key={f}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    title={f === "all" ? "Every vehicle" : STATE_HINT[f]}
                    onClick={() => setFilter(f)}
                    className={cn("grid flex-[1_0_auto] cursor-pointer justify-items-center gap-px rounded-lg border-0 px-1.5 py-1 transition-shadow", on ? "text-white" : "text-foreground hover:brightness-95")}
                    style={
                      on
                        ? { background: `linear-gradient(135deg, ${f === "all" ? "#1849c6" : color}, ${f === "all" ? "#0a2463" : ink(color)})`, boxShadow: `0 4px 10px -4px ${color}` }
                        : { background: tint(color, 12), boxShadow: `inset 0 0 0 1px ${tint(color, 40)}` }
                    }
                  >
                    <span className="inline-flex items-center gap-1 text-[15px] font-extrabold leading-[18px] tabular-nums" style={on ? undefined : { color: f === "all" ? undefined : ink(color) }}>
                      {f !== "all" && <span aria-hidden="true" className="inline-block size-1.5 shrink-0 rounded-full" style={{ background: on ? "currentColor" : color }} />}
                      {n}
                    </span>
                    <span className="whitespace-nowrap text-2xs font-semibold leading-[14px]">{f === "all" ? "All" : STATE_LABEL[f]}</span>
                  </button>
                );
              })}
            </div>
            {groups.length > 0 && (
              <div className="flex items-center gap-1">
                {groups.length > 4 ? (
                  <Select aria-label="Vehicle group" value={groupId} onChange={(event) => setGroupId(event.target.value)} className="min-w-0 flex-1 text-xs">
                    <option value="">All groups ({all.length + untracked.length})</option>
                    {groups.map(g => <option key={g.id} value={g.id}>{g.name} ({g.vehicleIds.length})</option>)}
                  </Select>
                ) : (
                <div role="radiogroup" aria-label="Filter by group" className="flex flex-wrap items-center gap-1">
                <span className="mr-0.5 inline-flex items-center gap-1 text-2xs font-bold uppercase tracking-wide text-muted-foreground">
                  <Layers className="size-3" aria-hidden="true" /> Groups
                </span>
                {[{ id: "", name: "All", n: all.length + untracked.length }, ...groups.map((g) => ({ id: g.id, name: g.name, n: all.filter((r) => r.d.vehicle && g.vehicleIds.includes(r.d.vehicle.id)).length + untracked.filter((v) => g.vehicleIds.includes(v.id)).length }))].map((g) => {
                  const on = groupId === g.id;
                  return (
                    <button
                      key={g.id || "all"}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setGroupId(g.id)}
                      title={`${g.name} (${g.n})`}
                      className={cn(
                        "inline-flex h-6 max-w-[11rem] cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border-0 px-2 text-2xs font-semibold transition-colors",
                        on ? "bg-primary text-primary-foreground" : "bg-background text-foreground shadow-[inset_0_0_0_1px_var(--color-border)] hover:bg-muted"
                      )}
                    >
                      <span className="min-w-0 truncate">{g.name}</span>
                      <span className={cn("shrink-0 tabular-nums", on ? "opacity-80" : "text-muted-foreground")}>{g.n}</span>
                    </button>
                  );
                })}
                </div>
                )}
                <Link href="/vehicles" title="Manage groups" aria-label="Manage groups" className="grid size-6 place-items-center rounded-md bg-background text-primary no-underline shadow-[inset_0_0_0_1px_var(--color-border)] hover:bg-muted">
                  <Plus className="size-3" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>

          <div ref={listRef} className="relative min-h-0 flex-1 overflow-auto bg-canvas px-2 py-1.5" onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
            {!loaded ? (
              <div className="grid gap-3 p-2" aria-busy="true" aria-label="Loading vehicles">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : all.length === 0 && untracked.length === 0 ? (
              <EmptyState
                icon={Truck}
                title="No vehicles on the map yet"
                description="Add a vehicle and assign a GPS device. It appears here as soon as the device reports a position."
                action={
                  <Button asChild size="sm">
                    <Link href="/vehicles">Go to vehicles</Link>
                  </Button>
                }
              />
            ) : rows.length === 0 && noTracker.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="m-0 text-sm font-semibold">No vehicles in this view</p>
                <p className="m-0 text-xs text-muted-foreground">Vehicles appear here as soon as their status changes or they match your search.</p>
              </div>
            ) : (
              <>
              {rows.length > 0 && (
              <ul className="relative m-0 list-none p-0" style={{ paddingTop, paddingBottom }} aria-label="Vehicles">
                {rows.slice(start, end).map((r, i) => {
                  const d = r.d;
                  if (start + i === expandedIndex) {
                    return <li key={d.deviceId} ref={setExpandedRow} className="py-[3px]">{vehicleCard}</li>;
                  }
                  return (
                    <li key={d.deviceId} className="py-[3px]" style={{ height: ROW_H }}>
                      <ListRow
                        r={r}
                        info={d.vehicle ? vehicleInfo[d.vehicle.id] : undefined}
                        driver={d.vehicle ? drivers[d.vehicle.id]?.name : undefined}
                        active={d.deviceId === selected}
                        now={now}
                        addresses={addresses}
                        speed={r.state === "moving" && !r.stale && d.location ? u.fmtSpeed(d.location.speedKph) : null}
                        onClick={() => focus(d.deviceId)}
                      />
                    </li>
                  );
                })}
              </ul>
              )}
              {noTracker.length > 0 && <NoTrackerGroup vehicles={noTracker} offer={trackerOffer} supportEmail={supportEmail} onAdd={setTrackerFor} />}
              </>
            )}
          </div>
        </>
      )}
      {trackerFor && <AssignDialog open onOpenChange={(o) => !o && setTrackerFor(null)} mode="device" fixedId={trackerFor.id} title={`Add a tracker to ${trackerFor.name}`} onDone={() => window.location.reload()} />}
    </>
  );

  // Previous / next vehicle in the list order (Life360-style): edge chips, the card's arrows and ← / →.
  const located = mode === "drivers" ? [] : rows.filter((r) => r.d.location);
  const selIdx = located.findIndex((r) => r.d.deviceId === selected);
  const neighbour = (by: -1 | 1) => (selIdx < 0 || located.length < 2 ? undefined : located[(selIdx + by + located.length) % located.length]);
  const stepTo = (by: -1 | 1) => {
    const n = neighbour(by);
    if (n) focus(n.d.deviceId);
  };
  const touchX = useRef<number | null>(null);
  const stepRef = useRef(stepTo);
  stepRef.current = stepTo;
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.defaultPrevented || el?.closest("input,textarea,select,[role=menu],[role=dialog]") || el?.isContentEditable) return;
      if (e.key === "ArrowLeft") stepRef.current(-1);
      if (e.key === "ArrowRight") stepRef.current(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);
  // Edge hints do not need to re-render the entire sidebar at camera frame rate.
  const [, setViewTick] = useState(0);
  useEffect(() => {
    const m = map;
    if (!m || !showNearby || (follow && !nearbyOpen)) return;
    let timer = 0;
    const onMove = () => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        setViewTick((t) => t + 1);
      }, 120);
    };
    m.on("move", onMove);
    return () => {
      m.off("move", onMove);
      window.clearTimeout(timer);
    };
  }, [map, follow, nearbyOpen, showNearby]);
  // Compact shortcuts only. Keep all vehicles searchable in the sidebar.
  const nearbyChips = () => {
    const m = mapRef.current;
    if (!m || historyFor || mode !== "vehicles" || located.length < 2) return null;
    const { clientWidth: w, clientHeight: h } = m.getContainer();
    const bounds = m.getBounds();
    if (bounds.getEast() - bounds.getWest() >= 60 || bounds.getNorth() - bounds.getSouth() >= 40) return null;
    const offscreen = (p: { x: number; y: number }) => p.x < 0 || p.x > w || p.y < 0 || p.y > h;
    const project = (r: (typeof located)[number]) =>
      m.project(layer.current?.displayed(r.d.deviceId) ?? [r.d.location!.longitude, r.d.location!.latitude]);
    if (!located.some(r => r.d.deviceId !== selected && offscreen(project(r)))) return null;
    const toggle = (
      <Button
        size="sm"
        variant="secondary"
        className={cn("absolute bottom-24 right-3 z-[2] gap-1 rounded-full border-0 px-2.5 text-xs shadow-pop", (sheetOpen || sel) && "hidden md:inline-flex")}
        aria-expanded={nearbyOpen}
        onClick={() => setNearbyOpen(v => !v)}
      >
        <Navigation2 className="!size-3" /> Nearby
        <ChevronUp className={cn("!size-3", nearbyOpen && "rotate-180")} />
      </Button>
    );
    if (!nearbyOpen || ((sheetOpen || sel) && !desktop) || h < 250) return toggle;
    const closest = located
      .filter(r => r.d.deviceId !== selected)
      .map(r => ({ r, p: project(r) }))
      .filter(({ p }) => offscreen(p))
      .map(o => ({ ...o, dist: Math.hypot(o.p.x - w / 2, o.p.y - h / 2) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, desktop ? 4 : 2);
    const lay = (left: boolean) => {
      const limit = h - 150;
      const items = closest.filter(({ p }) => (p.x < w / 2) === left);
      return edgeRows(items, 66, limit).map(o => ({ ...o, left }));
    };
    return (
      <>
        {toggle}
        {[...lay(true), ...lay(false)].map(({ r, p, y, left }) => {
          const x = left ? 66 : w - CONTROL_SPACE - 56;
          const deg = Math.atan2(p.x - x, y + 16 - p.y) * 180 / Math.PI;
          const name = splitName(r.name).main;
          const tone = STATE_COLORS[r.stale ? "offline" : r.state];
          const status = r.stale ? "No GPS" : r.state === "moving" && r.d.location ? u.fmtSpeed(r.d.location.speedKph) : stateWords(r.d, r.state, STATE_BADGE);
          return (
            <button
              key={r.d.deviceId}
              type="button"
              onClick={() => focus(r.d.deviceId)}
              title={`${name} · ${status}`}
              aria-label={`${name}, ${status}. Show on the map`}
              className="absolute z-[1] flex h-8 max-w-[144px] cursor-pointer items-center gap-1 rounded-full border bg-background pl-1 pr-2 text-xs font-bold shadow-sm transition-shadow hover:shadow-pop focus-visible:ring-2"
              style={{ top: y, backgroundImage: `linear-gradient(${tint(tone, 17)}, ${tint(tone, 17)})`, borderColor: tint(tone, 48), ...(left ? { left: 10 } : { right: CONTROL_SPACE }) }}
            >
              <span className="grid size-4 shrink-0 place-items-center rounded-full text-white" style={{ background: STATE_COLORS[r.stale ? "offline" : r.state] }}>
                <Navigation2 aria-hidden="true" className="size-3 fill-current" style={{ transform: `rotate(${deg}deg)` }} />
              </span>
              <VehiclePicture type={r.d.vehicle?.type} state={pictureState(r.state)} className="size-6 shrink-0" />
              <span className="truncate">{name}</span>
            </button>
          );
        })}
      </>
    );
  };

  const selAddr = useAddressState(sel?.location ? sel.location.latitude : null, sel?.location ? sel.location.longitude : null, selState === "moving" && addresses);
  const address = selAddr.address;

  const selInfo = sel?.vehicle ? vehicleInfo[sel.vehicle.id] : undefined;
  const selYmm = selInfo ? yearMakeModel(selInfo) : null;
  const selDriver = sel?.vehicle ? drivers[sel.vehicle.id] : undefined;
  const canStep = located.length > 1 && selIdx >= 0;
  const vehicleHref = sel?.vehicle ? `/vehicles/${sel.vehicle.id}` : null;
  const vehicleCard = sel && !historyFor && (!detailsOpen ? (
    <section
      aria-label="Selected vehicle"
      className={cn("absolute inset-x-3 bottom-9 z-[2] flex items-center gap-1 rounded-2xl border border-border bg-background p-2 shadow-pop md:inset-x-auto md:bottom-5 md:left-4 md:w-[380px] md:max-w-[calc(100%-2rem)]", sheetOpen && "hidden md:flex")}
    >
      {canStep && <IconButton label="Previous vehicle" size="icon-sm" onClick={() => stepTo(-1)}><ChevronLeft /></IconButton>}
      <button
        type="button"
        aria-expanded={false}
        title="Show vehicle details"
        onClick={toggleDetails}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl border-0 bg-transparent p-1 text-left hover:bg-primary-soft"
      >
        <VehiclePicture type={sel.vehicle?.type} state={pictureState(selState)} className="h-10 w-12 shrink-0 rounded-lg bg-white" />
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-sm font-bold text-foreground">{splitName(deviceLabel(sel)).main}</span>
          <span className="truncate text-xs font-semibold" style={{ color: ink(STATE_COLORS[selState]) }}>
            {selStale ? "No GPS" : stateWords(sel, selState, STATE_BADGE)}
            {!selStale && selState === "moving" && sel.location && ` · ${u.fmtSpeed(sel.location.speedKph)}`}
          </span>
        </span>
        <ChevronUp className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {canStep && <IconButton label="Next vehicle" size="icon-sm" onClick={() => stepTo(1)}><ChevronRight /></IconButton>}
      <IconButton label="Close vehicle details" size="icon-sm" onClick={() => setSelected(null)}><X /></IconButton>
    </section>
  ) : (
    <div className={cn("absolute inset-x-3 z-[2] bottom-9 md:static", sheetOpen && "hidden md:block")}>
      <section
        key={sel.deviceId}
        aria-label="Selected vehicle"
        className="relative grid animate-in grid-cols-[minmax(0,1fr)] gap-1.5 overflow-hidden rounded-xl border border-border bg-background p-2 pl-3 shadow-pop md:shadow-card"
        style={{ backgroundImage: `linear-gradient(160deg, ${tint(STATE_COLORS[selState], 8)} 0%, ${tint(STATE_COLORS[selState], 19)} 100%)` }}
        onTouchStart={(e) => {
          touchX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const x0 = touchX.current;
          const x1 = e.changedTouches[0]?.clientX;
          touchX.current = null;
          if (x0 != null && x1 != null && Math.abs(x1 - x0) > 60) stepTo(x1 < x0 ? 1 : -1);
        }}
      >
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1" style={{ background: STATE_COLORS[selState] }} />
        <IconButton label="Close vehicle details" size="icon-sm" className="absolute right-2 top-2 z-[1] size-7 bg-background/70 text-muted-foreground hover:bg-background hover:text-foreground" onClick={() => setSelected(null)}>
          <X aria-hidden="true" />
        </IconButton>
        <IconButton label="Collapse vehicle details" size="icon-sm" className="absolute right-10 top-2 z-[1] size-7 bg-background/70" onClick={toggleDetails}>
          <ChevronDown />
        </IconButton>
        {/* Header: opens the vehicle's full page. */}
        {(() => {
          const head = (
            <>
              <VehiclePicture type={sel.vehicle?.type} state={pictureState(selState)} className="h-10 w-12 shrink-0 rounded-xl bg-background" />
              <span className="grid min-w-0 flex-1 gap-1">
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 pr-14">
                  <span className="break-words text-[15px] font-extrabold text-primary">{splitName(deviceLabel(sel)).main}</span>
                  {platformAdmin && splitName(deviceLabel(sel)).imei && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{splitName(deviceLabel(sel)).imei}</span>}
                  {selYmm && <span className="text-2xs text-muted-foreground">{selYmm}</span>}
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-1">
                  <StatusBadge state={selState} stale={selStale} words={sel ? stateWords(sel, selState, STATE_BADGE) : undefined} />
                  {sel.vehicle ? (
                    <>
                      <PlateTag plate={sel.vehicle.licensePlate} className="h-[22px] bg-background px-2 text-xs font-extrabold tracking-wide text-foreground shadow-[inset_0_0_0_1px_#94a3b8]" />
                      <VinTag vin={selInfo?.vin} className="h-[22px] bg-background/80 px-2 text-2xs" />
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">GPS tracker · no vehicle linked</span>
                  )}
                </span>
              </span>
            </>
          );
          return vehicleHref ? (
            <Link href={vehicleHref} title="Open the vehicle page" className="-m-1 flex items-center gap-3 rounded-xl p-1 text-foreground no-underline hover:bg-background/60">
              {head}
            </Link>
          ) : (
            <div className="flex items-center gap-3">{head}</div>
          );
        })()}
        {sel.vehicle && (
          <div className="flex items-center gap-2 rounded-lg bg-background/70 px-2 py-1">
            {selDriver ? (
              <>
                <DriverAvatar name={selDriver.name} className="size-7 text-3xs" />
                <span className="min-w-0 flex-1 truncate text-ui font-semibold">{selDriver.name}</span>
                {selDriver.phone && (
                  <a href={`tel:${selDriver.phone}`} title={`Call ${selDriver.phone}`} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-success-soft px-2 text-xs font-semibold text-success no-underline hover:brightness-95">
                    <Phone className="size-3" aria-hidden="true" /> Call
                  </a>
                )}
              </>
            ) : (
              <Link href="/drivers" className="text-xs text-muted-foreground no-underline hover:text-primary hover:underline">
                <IdCard className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
                No driver · assign one
              </Link>
            )}
          </div>
        )}
        {sel.location ? (
          <>
            {selStale ? (
              // Reporting, but the newest position is old: never show its speed as current.
              <div className="flex items-center gap-2 rounded-lg px-2 py-1" style={{ background: tint(STATE_COLORS.idle) }}>
                <Satellite className="size-5 shrink-0" style={{ color: ink(STATE_COLORS.idle) }} aria-hidden="true" />
                <div className="min-w-0">
                  <p className="m-0 text-ui font-bold">{platformAdmin ? "No current GPS position" : "Location may be out of date"}</p>
                  <p className="m-0 text-xs text-muted-foreground">
                    {platformAdmin
                      ? `The tracker is online, but its newest position is ${durationText((now - Date.parse(sel.location.recordedAt)) / 60000)} old. It may be uploading stored records or have no GPS signal.`
                      : `Last known position, ${durationText((now - Date.parse(sel.location.recordedAt)) / 60000)} ago.`}
                  </p>
                </div>
              </div>
            ) : selState === "offline" || selState === "parked" ? (
              // Not reporting: say so plainly instead of showing a speed that is no longer true.
              <div className="flex items-center gap-2 rounded-lg px-2 py-1" style={{ background: tint(STATE_COLORS.idle) }}>
                <Radio className="size-5 shrink-0" style={{ color: ink(STATE_COLORS.idle) }} aria-hidden="true" />
                <div className="min-w-0">
                  <p className="m-0 text-ui font-bold">{sel.lastSeenAt ? `Not reporting for ${durationText((now - Date.parse(sel.lastSeenAt)) / 60000)}` : "No report yet"}</p>
                  <p className="m-0 text-xs text-muted-foreground">
                    {platformAdmin
                      ? selState === "parked"
                        ? "Unhooked trailer: it reports only on its own battery."
                        : "Usually no power or no mobile signal."
                      : selState === "parked"
                        ? "Parked trailer. Its position updates when it moves."
                        : "Showing its last known position."}
                  </p>
                </div>
              </div>
            ) : null}
            <div className={cn("grid gap-1.5", platformAdmin ? "grid-cols-[repeat(4,minmax(0,1fr))]" : "grid-cols-[repeat(3,minmax(0,1fr))]")}>
              <Fact icon={Gauge} label="Speed" value={selStale || selState === "offline" || selState === "parked" ? "—" : u.fmtSpeed(selState === "moving" ? sel.location.speedKph : 0)} color={selState === "moving" && !selStale ? STATE_COLORS.moving : STATE_COLORS.offline} />
              <Fact icon={KeyRound} label="Ignition" value={selStale || sel.location.ignition === null ? "Unknown" : sel.location.ignition ? "On" : "Off"} color={selStale ? STATE_COLORS.offline : sel.location.ignition === false ? STATE_COLORS.stopped : sel.location.ignition ? STATE_COLORS.moving : STATE_COLORS.offline} />
              <Fact icon={Satellite} label={platformAdmin ? "GPS" : "Updated"} value={now - Date.parse(sel.location.recordedAt) < 120_000 ? "Live" : ago(sel.location.recordedAt, now)} color={now - Date.parse(sel.location.recordedAt) < 120_000 ? PRIMARY : STATE_COLORS.idle} />
              {platformAdmin && <Fact icon={Wifi} label="Tracker" value={selState === "offline" || selState === "parked" ? "Offline" : "Online"} color={selState === "offline" || selState === "parked" ? STATE_COLORS.offline : STATE_COLORS.moving} />}
            </div>
            <div className="flex items-center gap-2 rounded-lg px-2 py-1" style={{ background: tint(PRIMARY, 16) }}>
              <MapPin className="size-4 shrink-0" style={{ color: ink(PRIMARY) }} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <span className="sr-only">Last location: </span>
                <p className="m-0 text-ui font-bold leading-5 [overflow-wrap:anywhere]" title={address?.label}>
                  {placeText(selAddr, sel.location.latitude, sel.location.longitude, "line1")}
                </p>
                <p className="m-0 text-xs text-foreground/80" title={`${time.dateTimeSec(sel.location.recordedAt)} ${time.abbr(sel.location.recordedAt)}`}>
                  {[address?.line2, selState === "moving" && !selStale && compass(sel.location.headingDeg) ? `heading ${compass(sel.location.headingDeg)}` : null].filter(Boolean).join(" · ")}
                </p>
              </div>
              <button
                type="button"
                aria-label={address ? "Copy address" : "Copy coordinates"}
                title={address ? "Copy address" : "Copy coordinates"}
                className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-background/80 text-primary hover:bg-muted"
                onClick={() => {
                  const text = address?.label ?? placeText(selAddr, sel.location!.latitude, sel.location!.longitude);
                  navigator.clipboard.writeText(text).then(
                    () => toast.success(address ? "Address copied." : "Coordinates copied."),
                    () => toast.error("Couldn't copy. Select the text and copy it.")
                  );
                }}
              >
                <Copy className="size-3.5" aria-hidden="true" />
              </button>
              <a
                className="grid size-8 shrink-0 place-items-center rounded-lg bg-background/80 text-primary hover:bg-muted"
                href={`https://www.google.com/maps/search/?api=1&query=${sel.location.latitude.toFixed(6)},${sel.location.longitude.toFixed(6)}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open in Google Maps"
                title="Open in Google Maps"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </>
        ) : (
          <p className="m-0 text-xs text-muted-foreground">{platformAdmin ? "This tracker hasn't reported a position yet." : "No position yet. It appears here as soon as the vehicle reports."}</p>
        )}
        <div className="flex gap-1.5">
          {vehicleHref && (
            <Button asChild size="sm" className="min-w-0 flex-1">
              <Link href={vehicleHref}>
                <Truck /> Details
              </Link>
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            className="min-w-0 flex-1"
            onClick={() => {
              setPanelOpen(true);
              setHistoryFor(sel.deviceId);
              setSheetOpen(true);
            }}
          >
            <History /> Trip history
          </Button>
          <Button
            size="sm"
            variant={follow ? "primary" : "secondary"}
            className="shrink-0 px-2.5"
            aria-pressed={follow}
            disabled={!sel.location}
            aria-label={follow ? "Stop following" : "Follow on the map"}
            title={follow ? "Following: click to stop" : "Follow on the map"}
            onClick={() => {
              if (follow) setFollow(false);
              else focus(sel.deviceId, true);
            }}
          >
            <LocateFixed />
          </Button>
          {canShare && sel.vehicle && (
            <Button size="sm" variant="secondary" className="shrink-0 px-2.5" onClick={() => setSharing(true)} aria-label="Share live location" title="Share live location">
              <Share2 />
            </Button>
          )}
        </div>
      </section>
      {canStep && (
        <div className="mt-1 hidden items-center justify-center gap-1 md:flex">
          <IconButton label="Previous vehicle" size="icon-sm" onClick={() => stepTo(-1)}><ChevronLeft /></IconButton>
          {located.length <= 12 ? (
            located.map((r, i) => <span key={r.d.deviceId} className={cn("h-1.5 rounded-full transition-all", i === selIdx ? "w-4" : "w-1.5 bg-foreground/25")} style={i === selIdx ? { background: STATE_COLORS[selState] } : undefined} />)
          ) : null}
          <span className="ml-1.5 rounded-full bg-background/90 px-2 text-2xs font-bold text-foreground shadow-card">
            {selIdx + 1} of {located.length}
          </span>
          <IconButton label="Next vehicle" size="icon-sm" onClick={() => stepTo(1)}><ChevronRight /></IconButton>
        </div>
      )}
    </div>
  ));

  return (
    <div ref={shellRef} className="absolute inset-0 flex bg-canvas">
      <div className="relative isolate order-2 mb-11 min-w-0 flex-1 md:mb-0">
        {/* maplibre's CSS sets position:relative on the map element, so size it via a wrapper. */}
        <div className="absolute inset-0 isolate bg-[#0b1e42]">
          <div ref={mapDiv} className="h-full w-full" />
          {!loaded && !mapError && <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center text-sm font-medium text-sky-100">Loading the map…</div>}
        </div>

        {/* Top bar: view tools on the left, base map on the right. */}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-[1] flex flex-wrap items-start gap-2">
          <div className="pointer-events-auto flex flex-wrap gap-2">
            <Button
              size="md"
              variant="secondary"
              className="hidden border-0 shadow-pop md:inline-flex"
              aria-expanded={panelOpen}
              aria-label={panelOpen ? "Hide list" : "Show list"}
              title={panelOpen ? "Hide list" : "Show list"}
              onClick={() => setPanelOpen((v) => !v)}
            >
              {panelOpen ? <PanelLeftClose /> : <><PanelLeftOpen /> {mode === "vehicles" ? `Vehicles (${fleetTotal})` : "Drivers"}</>}
            </Button>
            <Button size="md" variant="secondary" className="border-0 shadow-pop" onClick={() => {
              setFollow(false);
              setSelected(null);
              paddedRef.current = false;
              map?.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
              setIs3d(false);
              if (map && is3d) setBuildings3d(map, false, mapStyle === "dark");
              fitFleet(true, mode === "vehicles" ? new Set(located.map(r => r.d.deviceId)) : undefined);
            }} disabled={mode === "vehicles" && !located.length}>
              <Maximize2 className="hidden sm:block" /> {mode === "vehicles" && (q || groupSet || filter !== "all") ? "Fit results" : "Fit all"}
            </Button>
            <Menu.Root>
              <Menu.Trigger asChild>
                <Button size="md" variant="secondary" className="border-0 shadow-pop data-[state=open]:bg-primary-soft data-[state=open]:text-primary">
                  <Layers /> Map settings <ChevronDown className="hidden !size-3.5 sm:block" />
                </Button>
              </Menu.Trigger>
              <Menu.Portal container={shellRef.current ?? undefined}>
                <Menu.Content align="start" sideOffset={6} className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] w-[280px] animate-in overflow-auto rounded-xl border border-border bg-background p-2 shadow-pop">
                  <div className="xl:hidden">
                    <Menu.Label className="px-2.5 py-1.5 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Map style</Menu.Label>
                    <Menu.RadioGroup value={mapStyle} onValueChange={id => id !== mapStyle && switchStyle(id as MapStyleId)} className="mb-2 grid grid-cols-3 rounded-lg bg-muted p-1">
                      {styles.map(style => (
                        <Menu.RadioItem key={style.id} value={style.id} className="cursor-pointer rounded-md py-1.5 text-center text-xs font-semibold outline-none data-[highlighted]:text-primary data-[state=checked]:bg-background data-[state=checked]:text-primary data-[state=checked]:shadow-card">
                          {style.label}
                        </Menu.RadioItem>
                      ))}
                    </Menu.RadioGroup>
                  </div>
                  <Menu.Label className="px-2.5 py-1.5 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Vehicle icons</Menu.Label>
                  <Menu.RadioGroup
                    value={icons.style}
                    onValueChange={(style) => {
                      if (style !== "top" && is3d) toggle3d();
                      preferFlat.current = false;
                      saveMapIcons({ style: style as typeof icons.style });
                    }}
                    className="grid grid-cols-2 gap-1"
                  >
                    {([["top", "Live 3D"], ["photo", "Photo"]] as const).map(([style, title]) => (
                      <Menu.RadioItem key={style} value={style} onSelect={e => e.preventDefault()} className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-transparent py-1.5 text-2xs font-semibold outline-none data-[highlighted]:bg-muted data-[state=checked]:border-primary data-[state=checked]:bg-primary-soft data-[state=checked]:text-primary">
                        {/* eslint-disable-next-line @next/next/no-img-element -- previews use the local marker assets */}
                        <img alt="" className="h-8 w-8 object-contain" src={`/fleet-art/map/icons/${iconName("semi", "moving", { ...icons, style })}.png`} />
                        {title}
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioGroup>
                  <Menu.Label className="mt-2 px-2.5 py-1.5 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Icon size</Menu.Label>
                  <Menu.RadioGroup value={display.size} onValueChange={size => saveDisplay({ ...overrides, size: size as MapDisplay["size"] })} className="grid grid-cols-3 rounded-lg bg-muted p-1">
                    {iconSizes.map(size => (
                      <Menu.RadioItem key={size} value={size} onSelect={e => e.preventDefault()} className="cursor-pointer rounded-md py-1.5 text-center text-xs font-semibold outline-none data-[highlighted]:text-primary data-[state=checked]:bg-background data-[state=checked]:text-primary data-[state=checked]:shadow-card">
                        {size}
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioGroup>
                  <p className="mx-2 mt-1.5 text-xs text-muted-foreground">Auto keeps the fleet compact and enlarges the selected 3D vehicle as you zoom in.</p>
                  <Menu.Separator className="my-2 h-px bg-border" />
                  <Menu.Label className="px-2.5 pb-1 pt-1.5 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Show on map</Menu.Label>
                  {(
                    [
                      ["Vehicle names", "labels"],
                      ["Group nearby vehicles", "cluster"],
                      ["Nearby shortcuts", "nearby"],
                      ["Follow moving vehicles in 3D", "follow"],
                      ["Zones", "zones"]
                    ] as const
                  ).map(([label, key]) => (
                    <Menu.CheckboxItem
                      key={key}
                      checked={display[key]}
                      onCheckedChange={(v) => {
                        saveDisplay({ ...overrides, [key]: v === true });
                        if (key === "follow" && !v) setFollow(false);
                        if (key === "nearby") setNearbyOpen(v);
                      }}
                      onSelect={(e) => e.preventDefault()}
                      className="flex cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-muted"
                    >
                      <span aria-hidden="true" className={cn("grid size-4 place-items-center rounded border", display[key] ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                        <Menu.ItemIndicator>
                          <Check className="size-3" strokeWidth={3} />
                        </Menu.ItemIndicator>
                      </span>
                      {label}
                    </Menu.CheckboxItem>
                  ))}
                  <Menu.Separator className="my-2 h-px bg-border" />
                  <Menu.Item className="cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-semibold text-primary outline-none data-[highlighted]:bg-muted"
                    onSelect={() => {
                      saveDisplay({});
                      resetMapIcons();
                      if (is3d) toggle3d();
                      preferFlat.current = false;
                    }}>
                    Reset to defaults
                  </Menu.Item>
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          </div>
          <div className="flex-1" />
          <Segmented label="Map style" size="md" solid className="pointer-events-auto hidden p-1 shadow-pop xl:flex" value={mapStyle} onChange={(id) => id !== mapStyle && switchStyle(id)} options={styles.map((st) => ({ value: st.id, label: st.label }))} />
          <Button size="md" variant={is3d ? "primary" : "secondary"} className="pointer-events-auto border-0 shadow-pop sm:hidden" aria-label={is3d ? "Switch to 2D view" : "Switch to 3D view"} onClick={toggle3d}>
            {is3d ? "2D" : "3D"}
          </Button>
        </div>

        {/* Right rail: zoom, north, my location, full screen. */}
        <div className="absolute right-3 top-1/2 z-[1] hidden -translate-y-1/2 flex-col gap-2 sm:flex">
          <div className="flex flex-col overflow-hidden rounded-lg shadow-pop">
            <button type="button" aria-label="Zoom in" title="Zoom in" className={cn(MAP_BTN, "border-b border-border")} onClick={() => map?.zoomIn()}>
              <Plus className="size-[18px]" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Zoom out" title="Zoom out" className={MAP_BTN} onClick={() => map?.zoomOut()}>
              <Minus className="size-[18px]" aria-hidden="true" />
            </button>
          </div>
          <button type="button" aria-label="Reset bearing to north" title="Reset bearing to north" className={cn(MAP_BTN, "rounded-lg shadow-pop")} onClick={() => {
              preferFlat.current = true;
              map?.resetNorthPitch();
              if (is3d) {
                setIs3d(false);
                if (map) setBuildings3d(map, false, mapStyle === "dark");
              }
            }}>
            <Navigation2 className="size-[18px] fill-danger text-danger transition-transform" style={{ transform: `rotate(${-bearing}deg)` }} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={is3d}
            aria-label={is3d ? "Switch to 2D view" : "Switch to 3D view"}
            title={is3d ? "2D view" : "3D view with buildings"}
            className={cn(MAP_BTN, "rounded-lg text-ui font-bold shadow-pop", is3d && "bg-primary text-primary-foreground hover:bg-primary-hover")}
            onClick={toggle3d}
          >
            {is3d ? "2D" : <Box className="size-[18px]" aria-hidden="true" />}
          </button>
          <button type="button" aria-label="Show my location" title="Show my location" className={cn(MAP_BTN, "rounded-lg shadow-pop")} onClick={locateMe}>
            <Locate className="size-[18px]" aria-hidden="true" />
          </button>
          <button type="button" aria-label={fullscreen ? "Exit full screen" : "Full screen"} title={fullscreen ? "Exit full screen" : "Full screen"} className={cn(MAP_BTN, "rounded-lg shadow-pop")} onClick={toggleFullscreen}>
            {fullscreen ? <Shrink className="size-[18px]" aria-hidden="true" /> : <Expand className="size-[18px]" aria-hidden="true" />}
          </button>
        </div>

        {!desktop && vehicleCard}
        {showNearby && nearbyChips()}

        {follow && sel && (
          <div className="pointer-events-none absolute inset-x-0 top-16 z-[1] flex justify-center">
            <span role="status" className="pointer-events-auto inline-flex animate-in items-center gap-2 rounded-full bg-foreground px-3 py-1.5 text-xs font-medium text-background shadow-pop">
              <LocateFixed className="size-3.5" aria-hidden="true" /> Following {deviceLabel(sel)}
              <Button variant="link" size="text" className="text-background underline" onClick={() => setFollow(false)}>
                Stop
              </Button>
            </span>
          </div>
        )}
        {mapError && (
          <div className="absolute inset-x-3 top-16 z-[1] md:right-16">
            <Alert tone="warning">{mapError}</Alert>
          </div>
        )}
      </div>

      {/* One panel: bottom sheet on phones, side panel from md up. */}
      <aside
        aria-label="Vehicles"
        data-map-list
        className={cn(
          "absolute inset-x-0 bottom-0 z-[2] flex flex-col rounded-t-xl border-t border-border bg-background shadow-pop transition-[height] duration-200",
          sheetOpen || historyFor ? "h-[70%]" : "h-11 overflow-hidden",
          "md:relative md:inset-auto md:order-1 md:h-auto md:w-[370px] md:shrink-0 md:rounded-none md:border-r md:border-t-0 md:shadow-none md:transition-none",
          !panelOpen && "md:hidden"
        )}
      >
        <button
          type="button"
          className="flex h-11 shrink-0 cursor-pointer items-center justify-center gap-1 border-0 bg-transparent py-1.5 text-xs text-muted-foreground md:hidden"
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen((v) => !v)}
        >
          <ChevronUp className={cn("size-4 transition-transform", sheetOpen && "rotate-180")} aria-hidden="true" />
          {sheetOpen ? "Hide vehicle list" : mode === "vehicles" ? `Show vehicle list (${fleetTotal})` : "Show drivers"}
        </button>
        <div className={cn("min-h-0 flex-1 flex-col", sheetOpen || historyFor ? "flex" : "hidden md:flex")}>{renderPanel()}</div>
      </aside>
      {sharing && sel?.vehicle && <ShareDialog vehicle={{ id: sel.vehicle.id, name: sel.vehicle.name, hasDevice: true }} onClose={() => setSharing(false)} />}
    </div>
  );
}
