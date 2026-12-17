"use client";
/**
 * "Fleet at a glance": a small live map on the dashboard. It loads the map library and opens
 * the live stream only when the card scrolls into view, so the rest of the dashboard is not
 * slowed down. Clicking a vehicle opens Live tracking focused on it; there are no other tools here.
 */
import "maplibre-gl/dist/maplibre-gl.css";
import { readMapIcons, useMapIcons } from "@/lib/map-icons";
import { isFleetIcon } from "@/app/(app)/map/fleet-model";
import type { Map as MlMap, Popup } from "maplibre-gl";
import { preferredStyleUrl, attachGoogleAttribution } from "@/lib/map-style";
import { Maximize2, Radio } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { mainCluster } from "@/lib/map-fit";
import { useEffect, useRef, useState } from "react";
import { useUnits } from "@/components/app/units-context";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import type { CurrentDeviceLocation } from "@/lib/locations";
import { asVehicleType } from "@/lib/schemas/vehicle";
import { FleetLayer, STATE_COLORS, type FleetPoint } from "../map/fleet-layer";
import { deviceLabel, FALLBACK_VIEW, hasStaleFix, mapState, type MapState } from "../map/fleet-model";
import { useFleetStream } from "../map/use-fleet-stream";
import { countFleet } from "@rio-gps/core/vehicle-status";
import { naturalCompare } from "@rio-gps/core/sort";
import { createMap } from "@/lib/map-create";

const LEGEND: [MapState, string][] = [
  ["moving", "Moving"],
  ["idle", "Idling"],
  ["stopped", "Stopped"],
  ["power_cut", "Power cut"],
  ["offline", "No signal"]
];

const SUB: Record<MapState, string> = { moving: "", idle: "Idling", stopped: "Parked", power_cut: "Power cut", parked: "Unhooked", offline: "No signal" };

function toPoint(d: CurrentDeviceLocation, now: number, offlineSeconds: number, fmtSpeed?: (kph: number) => string): FleetPoint | null {
  // Vehicles with a tracker only (the dashboard tiles' rule); drivers' phones are on the full live map.
  if (!d.location || d.kind === "phone") return null;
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

/** Camera tilt for Live 3D icons. */
const TILT = 45;

type Chip = "all" | "moving" | "idle" | "stopped" | "power_cut" | "offline";
const CHIPS: { key: Chip; label: string; on: string; off: string }[] = [
  { key: "all", label: "All", on: "bg-navy text-white border-navy", off: "border-border text-foreground" },
  { key: "moving", label: "Moving", on: "bg-[#166534] text-white border-[#166534]", off: "border-success/30 bg-success-soft text-success" },
  { key: "idle", label: "Idling", on: "bg-[#9a3412] text-white border-[#9a3412]", off: "border-warning/30 bg-warning-soft text-warning" },
  { key: "stopped", label: "Stopped", on: "bg-[#991b1b] text-white border-[#991b1b]", off: "border-danger/30 bg-danger-soft text-danger" },
  { key: "power_cut", label: "Power cut", on: "bg-[#a16207] text-white border-[#a16207]", off: "border-warning/30 bg-warning-soft text-warning" },
  { key: "offline", label: "No signal", on: "bg-[#3b4558] text-white border-[#3b4558]", off: "border-border bg-muted text-muted-foreground" }
];
const chipOf = (s: MapState): Chip => (s === "parked" ? "stopped" : s);

/** Live map card for the carrier dashboard (A01): status chips that filter the map, and a strip of vehicles under it. */
export function FleetGlance({ offlineSeconds, className, mapClassName, initial = [] }: { offlineSeconds: number; className?: string; mapClassName?: string; initial?: CurrentDeviceLocation[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [filter, setFilter] = useState<Chip>("all");
  const [list, setList] = useState<CurrentDeviceLocation[]>(initial);
  const u = useUnits();
  const now = Date.now();
  // Vehicles with a GPS tracker only, like the dashboard tiles: a driver's phone is a driver, not a
  // vehicle. Both count with core countFleet, so "All 8 · No signal 4" matches the tiles above.
  const rows = list
    .filter((d) => d.kind !== "phone")
    .map((d) => {
      const raw = mapState(d, now, offlineSeconds);
      return { d, raw, s: chipOf(raw) };
    })
    .sort((a, b) => CHIPS.findIndex((c) => c.key === a.s) - CHIPS.findIndex((c) => c.key === b.s) || naturalCompare(deviceLabel(a.d), deviceLabel(b.d)));
  const tally = countFleet(rows.map((r) => ({ kind: r.d.kind, state: r.raw })));
  const count = (c: Chip) => tally[c];
  const shown = rows.filter((r) => filter === "all" || r.s === filter);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) return setVisible(true);
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "200px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Card className={className ?? "mb-5 min-w-0 overflow-hidden"}>
      <CardHeader className="flex-wrap items-center gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
            <Radio className="size-4" aria-hidden="true" />
          </span>
          <CardTitle>Fleet live map</CardTitle>
          <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success-soft px-2 py-0.5 text-2xs font-semibold text-success">
            <span className="size-1.5 animate-pulse rounded-full bg-success motion-reduce:animate-none" aria-hidden="true" /> Live
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show on the map">
          {CHIPS.filter((c) => c.key === "all" || count(c.key) > 0).map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={filter === c.key}
              onClick={() => setFilter(c.key)}
              className={cn("h-7 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition-colors", filter === c.key ? c.on : cn(c.off, "hover:brightness-95"))}
            >
              {c.label} {count(c.key)}
            </button>
          ))}
          <Link href="/map" className="ml-1 inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-semibold text-navy no-underline hover:bg-primary-soft/60 dark:text-foreground">
            <Maximize2 className="size-3.5" aria-hidden="true" /> Full screen
          </Link>
        </div>
      </CardHeader>
      <div ref={box} className={cn("relative bg-[#eef2f7] dark:bg-muted", mapClassName ?? "h-[300px] sm:h-[360px]")}>
        {visible ? <GlanceMap offlineSeconds={offlineSeconds} filter={filter} onDevices={setList} /> : <MapPlaceholder />}
        <ul aria-label="Map legend" className="pointer-events-none absolute bottom-2 left-2 m-0 flex list-none flex-wrap gap-x-3 gap-y-1 rounded-lg bg-background/90 px-2.5 py-1.5 text-2xs font-medium text-foreground shadow-card backdrop-blur">
          {LEGEND.map(([s, label]) => (
            <li key={s} className="flex items-center gap-1.5 px-0.5">
              <span aria-hidden="true" className="size-2 rounded-full" style={{ background: STATE_COLORS[s] }} />
              {label}
            </li>
          ))}
        </ul>
      </div>
      {shown.length > 0 && (
        <ul aria-label="Vehicles" className="m-0 flex list-none gap-2 overflow-x-auto border-t border-border bg-canvas/60 p-2.5 [scrollbar-width:thin]">
          {shown.slice(0, 24).map(({ d, s: st }) => {
            const speed = d.location?.speedKph;
            const sub = st === "moving" ? (speed != null ? u.fmtSpeed(speed) : "Moving") : CHIPS.find((c) => c.key === st)!.label;
            return (
              <li key={d.deviceId} className="shrink-0">
                <Link
                  href={`/map?focus=${encodeURIComponent(d.deviceId)}`}
                  className="flex w-36 flex-col rounded-lg border border-border border-l-4 bg-card px-2.5 py-1.5 text-foreground no-underline shadow-sm transition-transform hover:-translate-y-0.5"
                  style={{ borderLeftColor: STATE_COLORS[st as MapState] }}
                >
                  <span className="truncate text-xs font-semibold text-navy dark:text-foreground">{deviceLabel(d)}</span>
                  <span className="truncate text-2xs text-muted-foreground">{sub}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function MapPlaceholder() {
  return <div aria-hidden="true" className="absolute inset-0 animate-pulse bg-[linear-gradient(110deg,#eef2f7_30%,#e3e9f2_50%,#eef2f7_70%)]" />;
}

function GlanceMap({ offlineSeconds, filter, onDevices }: { offlineSeconds: number; filter: Chip; onDevices: (list: CurrentDeviceLocation[]) => void }) {
  const filterRef = useRef(filter);
  const keep = (p: FleetPoint) => filterRef.current === "all" || chipOf(p.state) === filterRef.current;
  const u = useUnits();
  const div = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const layer = useRef<FleetLayer | null>(null);
  const icons = useMapIcons();
  useEffect(() => {
    layer.current?.setIconPrefs(icons);
    // Live 3D models are seen from an angle, like on the live map.
    const m = mapRef.current;
    if (m && m.getPitch() !== (icons.style === "top" ? TILT : 0)) m.easeTo({ pitch: icons.style === "top" ? TILT : 0, duration: 300 });
  }, [icons]);
  const fitted = useRef(false);
  const [failed, setFailed] = useState(false);

  const fit = (list: FleetPoint[]) => {
    const m = mapRef.current;
    if (!m || fitted.current || list.length === 0) return;
    fitted.current = true;
    let [w, s, e, n] = [180, 90, -180, -90];
    const main = new Set(mainCluster(list.map((p) => p.lngLat as [number, number])));
    for (const p of list.filter((x) => main.has(x.lngLat as [number, number]))) {
      w = Math.min(w, p.lngLat[0]);
      e = Math.max(e, p.lngLat[0]);
      s = Math.min(s, p.lngLat[1]);
      n = Math.max(n, p.lngLat[1]);
    }
    m.fitBounds([[w, s], [e, n]], { padding: 48, maxZoom: 12, duration: 0, pitch: readMapIcons().style === "top" ? TILT : 0 });
  };

  const { devices } = useFleetStream({
    onSnapshot: (list) => {
      const pts = list.map((d) => toPoint(d, Date.now(), offlineSeconds, u.fmtSpeed)).filter((p): p is FleetPoint => p !== null);
      layer.current?.setSmallFleet(pts.length <= 60);
      layer.current?.reset(pts.filter(keep));
      fit(pts);
      onDevices(list);
    },
    onUpdate: () => {
      redraw();
      onDevices([...devices.current.values()]);
    }
  });

  const redraw = () => {
    const pts = [...devices.current.values()].map((d) => toPoint(d, Date.now(), offlineSeconds, u.fmtSpeed)).filter((p): p is FleetPoint => p !== null);
    layer.current?.reset(pts.filter(keep));
  };
  useEffect(() => {
    filterRef.current = filter;
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  useEffect(() => {
    let cancelled = false;
    let cleanup = () => {};
    // The map library is loaded only now, when the card is on screen.
    import("maplibre-gl")
      .then(({ default: maplibregl }) => {
        if (cancelled || !div.current) return;
        const m = createMap(maplibregl.Map, {
          container: div.current,
          style: preferredStyleUrl(),
          center: FALLBACK_VIEW.center,
          zoom: FALLBACK_VIEW.zoom,
          attributionControl: { compact: true },
          cooperativeGestures: true
        });
        if (!m) return;
        attachGoogleAttribution(m);
        mapRef.current = m;
        m.getCanvas().setAttribute("aria-label", "Small map of the fleet. Open the live map for the full vehicle list.");
        m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
        m.on("styleimagemissing", (e) => {
          if (!isFleetIcon(e.id) && !m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
        });
        m.on("error", () => {
          if (!m.isStyleLoaded()) setFailed(true);
        });
        let popup: Popup | null = null;
        const fl = new FleetLayer(m, {
          iconScale: 1.35,
          // Live 3D draws the same 3D models as the live map.
          liveModels: true,
          onSelect: (id) => window.location.assign(`/map?focus=${encodeURIComponent(id)}`),
          onHover: (id, ll) => {
            popup?.remove();
            popup = null;
            const d = id ? devices.current.get(id) : undefined;
            if (!d || !ll) return;
            const el = document.createElement("div");
            el.className = "text-xs font-medium";
            el.textContent = deviceLabel(d);
            popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 16 }).setLngLat(ll).setDOMContent(el).addTo(m);
          }
        });
        layer.current = fl;
        fl.setIconPrefs(readMapIcons());
        m.on("load", () => {
          fl.install();
          fl.setLabels(true);
          const pts = [...devices.current.values()].map((d) => toPoint(d, Date.now(), offlineSeconds, u.fmtSpeed)).filter((p): p is FleetPoint => p !== null);
          fl.setSmallFleet(pts.length <= 60);
          fl.reset(pts.filter(keep));
          fit(pts);
        });
        cleanup = () => {
          popup?.remove();
          fl.destroy();
          m.remove();
          mapRef.current = null;
          layer.current = null;
        };
      })
      .catch((err) => {
        console.error("map failed to load", err);
        setFailed(true);
      });
    return () => {
      cancelled = true;
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      {/* MapLibre sets position: relative on its container, so size it explicitly rather than with inset. */}
      <div ref={div} className="h-full w-full" />
      {failed && (
        <div className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-muted-foreground">
          <p className="m-0">
            The map could not load right now. <Link href="/vehicles">See vehicles as a list</Link>.
          </p>
        </div>
      )}
    </>
  );
}
