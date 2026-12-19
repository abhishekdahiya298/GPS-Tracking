"use client";
import "maplibre-gl/dist/maplibre-gl.css";
/**
 * Loads map: every active load as one dot on the map, coloured by how it is going (on time, late,
 * location off, not started), with the ones needing attention ringed in red. The side panel
 * (a bottom sheet on phones) filters and lists them. Picking a load (its card or its dot) draws
 * that load's route only: its stops, solid where driven, dashed still to go, the view fitted to
 * it, and a summary card. Closing it returns to all the dots. "Show all routes" draws every
 * load's route at once for people who want that. Refreshes every 20 seconds while the tab is
 * visible.
 */
import { circleRing } from "@rio-gps/core/geo";
import { farFromRouteNote } from "@rio-gps/core/load-map-view";
import { AlertTriangle, ArrowRight, ChevronUp, Clock, Cpu, FileText, Info, List, MapPinOff, Maximize2, Package, PanelLeftClose, PanelLeftOpen, Phone, Plus, Route as RouteIcon, Share2, Smartphone, X } from "lucide-react";
import maplibregl, { type GeoJSONSource, type Map as MlMap, type MapLayerMouseEvent, type Marker } from "maplibre-gl";
import { preferredStyleUrl, attachGoogleAttribution } from "@/lib/map-style";
import Link from "next/link";
import { ink } from "@/lib/ink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pin } from "@/components/app/load-map";
import { EmptyState } from "@/components/app/states";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Alert } from "@/components/ui/alert";
import { Button, IconButton } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { mainCluster } from "@/lib/map-fit";
import { LOAD_TINT_ROW, loadStatusLabel, loadLook, loadMotion, loadRowTint, MOTION_META, needsAttention, shortPlace, waitingForFirstLocation, type LoadLook, type LoadMotion } from "@/lib/load-meta";
import { LOAD_SIGNAL_WORDS } from "@rio-gps/core/loads";
import type { LoadDetailDto, LoadSummaryDto } from "@/lib/loads";
import { progress, ProgressLine, ShareLinkDialog, StopsTimeline } from "../load-popups";
import { NewLoadDialog } from "../new-load-dialog";
import { keepSelection, loadCardText, loadRouteDrawing, matchesFilter, routeFitPadding, type LoadsMapFilter } from "./loads-map-model";
import { createMap } from "@/lib/map-create";
import { byTracker } from "@/lib/load-detail-model";

const REFRESH_MS = 20_000;
const CLUSTER_MAX_ZOOM = 7;
const FALLBACK = { center: [-85, 43] as [number, number], zoom: 4 };
const LEGEND_KEY = "rio.loadsMap.legend";

/**
 * Room around fitted loads so no dot ends up under the controls (top), the legend
 * (bottom-left, desktop) or the bottom sheet (phones).
 */
function fitPadding(base: number, legendOpen: boolean) {
  if (typeof window === "undefined" || window.innerWidth < 768) return { top: base, right: base, left: base, bottom: 170 };
  return { top: base, right: base, left: legendOpen ? base + 150 : base, bottom: base };
}

type Filter = LoadsMapFilter;
const FILTERS: { value: Filter; label: string; color: string }[] = [
  { value: "all", label: "All", color: "#0a2463" },
  { value: "moving", label: "Moving", color: "#15803d" },
  { value: "late", label: "Late", color: "#b91c1c" },
  { value: "off", label: "Loc. off", color: "#c2410c" },
  { value: "waiting", label: "Not started", color: "#475569" }
];

interface Row {
  load: LoadSummaryDto;
  motion: LoadMotion;
  attention: boolean;
  look: LoadLook;
}

/** Where a load sits on the map: its last ping, or its pickup until the driver shares. */
function anchorOf(l: LoadSummaryDto): [number, number] {
  return l.lastPosition ? [l.lastPosition.longitude, l.lastPosition.latitude] : [l.pickup.longitude, l.pickup.latitude];
}

function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

export function LoadsMap({ initial, canWrite, orgName = "" }: { initial: LoadSummaryDto[]; canWrite: boolean; orgName?: string }) {
  const u = useUnits();
  const [loads, setLoads] = useState(initial);
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<LoadDetailDto | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // Legend open by default; the choice is remembered in this browser.
  const [legendOpen, setLegendOpen] = useState(true);
  // Every load's route at once is a tangle: off unless asked for. A selected load always shows its own.
  const [allRoutes, setAllRoutes] = useState(false);
  // The last location of the selected load is far from its route: the person asked to see it.
  const [showingFar, setShowingFar] = useState(false);
  const [creating, setCreating] = useState(false);
  const [share, setShare] = useState<LoadSummaryDto | null>(null);
  useEffect(() => {
    try {
      if (localStorage.getItem(LEGEND_KEY) === "closed") setLegendOpen(false);
    } catch {
      // storage unavailable: keep the default
    }
  }, []);
  const toggleLegend = () =>
    setLegendOpen((v) => {
      try {
        localStorage.setItem(LEGEND_KEY, v ? "closed" : "open");
      } catch {
        // ignore
      }
      return !v;
    });
  const mapDiv = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const stopMarkers = useRef<Marker[]>([]);
  const fitted = useRef(false);
  /** The view before a load was picked, to return to "all the dots" as they were. */
  const viewBefore = useRef<{ center: [number, number]; zoom: number } | null>(null);
  const cardEls = useRef(new Map<string, HTMLElement>());

  // ---- data ----
  const refresh = useCallback(async () => {
    try {
      setLoads((await api<{ loads: LoadSummaryDto[] }>("/api/loads?filter=active")).loads);
      setNow(Date.now());
      setRefreshError(false);
    } catch {
      setRefreshError(true);
    }
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      clearInterval(timer);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const rows: Row[] = useMemo(
    () =>
      loads
        .map((load) => ({ load, motion: loadMotion(load, now), attention: needsAttention(load), look: loadLook(load) }))
        // Problems first, then moving, stopped, waiting; newest first within a group.
        .sort((a, b) => Number(b.attention) - Number(a.attention) || MOTION_META[a.motion].order - MOTION_META[b.motion].order || b.load.createdAt.localeCompare(a.load.createdAt)),
    [loads, now]
  );
  const counts = useMemo(
    () => ({
      all: rows.length,
      moving: rows.filter((r) => r.motion === "moving").length,
      late: rows.filter((r) => r.look === "late").length,
      off: rows.filter((r) => r.look === "off").length,
      waiting: rows.filter((r) => r.look === "waiting").length
    }),
    [rows]
  );
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!matchesFilter(r, filter)) return false;
      if (!s) return true;
      const l = r.load;
      return [l.reference, l.driverName, l.driverPhone, l.carrierName, l.vehicle?.name, l.pickup.address, l.delivery.address, ...l.intermediateStops.flatMap(s => [s.name, s.address]), l.pickup.name, l.delivery.name].some((v) => v?.toLowerCase().includes(s));
    });
  }, [rows, filter, q]);
  const sel = shown.find((r) => r.load.id === selected) ?? null;
  // A filter or search that hides the selected load also drops its route and card.
  useEffect(() => {
    const keep = keepSelection(selected, shown.map((r) => r.load.id));
    if (keep !== selected) deselect(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, selected]);

  // Selected load's trail (and fresh detail) — refetched when it changes or the list refreshes.
  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let live = true;
    api<LoadDetailDto>(`/api/loads/${selected}`)
      .then((d) => live && setDetail(d))
      .catch(() => live && setDetail(null));
    return () => {
      live = false;
    };
  }, [selected, loads]);

  // ---- map ----
  useEffect(() => {
    if (!mapDiv.current || map.current) return;
    const m = createMap(maplibregl.Map, { container: mapDiv.current, style: preferredStyleUrl(), center: FALLBACK.center, zoom: FALLBACK.zoom, attributionControl: { compact: true }, renderWorldCopies: false });
    if (!m) return;
    attachGoogleAttribution(m);
    m.getCanvas().setAttribute("aria-label", "Map of active loads. Use the load list for keyboard access.");
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), "top-right");
    m.on("styleimagemissing", (e) => {
      if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    m.on("load", () => {
      // Selected load: arrival circles, trail, dashed line to the next stop (under the dots).
      m.addSource("sel-stops", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "sel-stops-fill", type: "fill", source: "sel-stops", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.12 } });
      m.addSource("sel-route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "sel-driven-casing", type: "line", source: "sel-route", filter: ["==", ["get", "part"], "driven"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9 } });
      m.addLayer({ id: "sel-driven", type: "line", source: "sel-route", filter: ["==", ["get", "part"], "driven"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1d4fb8", "line-width": 4 } });
      m.addLayer({ id: "sel-togo", type: "line", source: "sel-route", filter: ["==", ["get", "part"], "togo"], paint: { "line-color": "#1d4fb8", "line-width": 3, "line-dasharray": [1.5, 1.5], "line-opacity": 0.85 } });

      // "Show all routes": every load's line, solid where driven (pickup → now), dotted still to go.
      m.addSource("all-routes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "all-driven", type: "line", source: "all-routes", filter: ["==", ["get", "part"], "driven"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.85 } });
      m.addLayer({ id: "all-togo", type: "line", source: "all-routes", filter: ["==", ["get", "part"], "togo"], paint: { "line-color": ["get", "color"], "line-width": 2, "line-dasharray": [1, 2], "line-opacity": 0.8 } });
      m.addLayer({ id: "all-stops", type: "circle", source: "all-routes", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-width": 3, "circle-stroke-color": ["get", "color"] } });
      m.addSource("loads", { type: "geojson", data: { type: "FeatureCollection", features: [] }, cluster: true, clusterMaxZoom: CLUSTER_MAX_ZOOM, clusterRadius: 40, clusterProperties: { attention: ["+", ["get", "attentionN"]] } });
      m.addLayer({ id: "clusters", type: "circle", source: "loads", filter: ["has", "point_count"], paint: { "circle-color": "#0a2463", "circle-radius": ["step", ["get", "point_count"], 15, 10, 19, 50, 24], "circle-stroke-width": ["case", [">", ["get", "attention"], 0], 3, 2], "circle-stroke-color": ["case", [">", ["get", "attention"], 0], "#d81e2c", "#ffffff"] } });
      m.addLayer({ id: "load-ring", type: "circle", source: "loads", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "attention"], true]], paint: { "circle-radius": 13, "circle-color": "rgba(216,30,44,0.18)", "circle-stroke-color": "#d81e2c", "circle-stroke-width": 2 } });
      m.addLayer({ id: "load-dot", type: "circle", source: "loads", filter: ["!", ["has", "point_count"]], paint: { "circle-radius": 8, "circle-color": ["case", ["get", "nopos"], "#ffffff", ["get", "color"]], "circle-stroke-color": ["case", ["get", "nopos"], ["get", "color"], "#ffffff"], "circle-stroke-width": ["case", ["get", "nopos"], 3, 2.5] } });
      // The selected load's own dot: never inside a cluster, always on top.
      m.addSource("sel-pos", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "sel-pos-halo", type: "circle", source: "sel-pos", paint: { "circle-radius": 17, "circle-color": "rgba(29,79,184,0.18)", "circle-stroke-color": "#1d4fb8", "circle-stroke-width": 2 } });
      m.addLayer({ id: "sel-pos-dot", type: "circle", source: "sel-pos", paint: { "circle-radius": 9, "circle-color": ["case", ["get", "nopos"], "#ffffff", ["get", "color"]], "circle-stroke-color": ["case", ["get", "nopos"], ["get", "color"], "#ffffff"], "circle-stroke-width": 3 } });
      if (m.getStyle().glyphs) {
        m.addLayer({ id: "cluster-count", type: "symbol", source: "loads", filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-font": ["Noto Sans Bold"] }, paint: { "text-color": "#ffffff" } });
        m.addLayer({
          id: "load-label",
          type: "symbol",
          source: "loads",
          filter: ["!", ["has", "point_count"]],
          minzoom: 5,
          layout: { "text-field": ["get", "label"], "text-size": 12, "text-font": ["Noto Sans Bold"], "text-offset": [0, 1.3], "text-anchor": "top", "text-optional": true },
          paint: { "text-color": "#0a2463", "text-halo-color": "#ffffff", "text-halo-width": 1.6 }
        });
        m.addLayer({ id: "sel-pos-label", type: "symbol", source: "sel-pos", layout: { "text-field": ["get", "label"], "text-size": 13, "text-font": ["Noto Sans Bold"], "text-offset": [0, 1.5], "text-anchor": "top", "text-allow-overlap": true }, paint: { "text-color": "#0a2463", "text-halo-color": "#ffffff", "text-halo-width": 2 } });
      }
      const pick = (e: MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) selectRef.current(id);
      };
      m.on("click", "load-dot", pick);
      m.on("click", "clusters", (e) => {
        const f = e.features?.[0];
        const cid = f?.properties?.cluster_id as number | undefined;
        if (f && cid !== undefined)
          void (m.getSource("loads") as GeoJSONSource).getClusterExpansionZoom(cid).then((z) => m.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom: z + 0.5 }));
      });
      for (const l of ["load-dot", "clusters"]) {
        m.on("mouseenter", l, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", l, () => (m.getCanvas().style.cursor = ""));
      }
      setLoaded(true);
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dots: the same loads as the list (the chosen filter and the search). The selected load is
  // drawn on its own layer so it never hides in a cluster; the others fade while one is picked.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const dot = (r: Row): GeoJSON.Feature => ({
      type: "Feature",
      properties: { id: r.load.id, label: r.load.reference, color: LOOK_COLOR[r.look], attention: r.attention, attentionN: r.attention ? 1 : 0, nopos: !r.load.lastPosition },
      geometry: { type: "Point", coordinates: anchorOf(r.load) }
    });
    (m.getSource("loads") as GeoJSONSource).setData({ type: "FeatureCollection", features: shown.filter((r) => r.load.id !== sel?.load.id).map(dot) });
    (m.getSource("sel-pos") as GeoJSONSource).setData({ type: "FeatureCollection", features: sel ? [dot(sel)] : [] });
    const fade = sel ? 0.45 : 1;
    for (const id of ["clusters", "load-dot"]) {
      m.setPaintProperty(id, "circle-opacity", fade);
      m.setPaintProperty(id, "circle-stroke-opacity", fade);
    }
    m.setPaintProperty("load-ring", "circle-opacity", fade);
    m.setPaintProperty("load-ring", "circle-stroke-opacity", fade);
  }, [shown, loaded, sel]);

  // "Show all routes": every shown load's route (core guardedRouteLines: nothing drawn across the
  // world to a far-away last location).
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const features: GeoJSON.Feature[] = [];
    if (allRoutes) {
      for (const r of shown) {
        if (r.load.id === sel?.load.id) continue; // drawn by the selected-load overlay
        const l = r.load;
        const color = LOOK_COLOR[r.look];
        features.push(...loadRouteDrawing(l, { properties: { color } }).features);
        features.push({ type: "Feature", properties: { color: "#15803d" }, geometry: { type: "Point", coordinates: [l.pickup.longitude, l.pickup.latitude] } });
        // Extra stops too, so a multi-stop route's corners are stops you can see (green pickup, red delivery).
        for (const st of l.intermediateStops) features.push({ type: "Feature", properties: { color: st.kind === "pickup" ? "#15803d" : "#b91c1c" }, geometry: { type: "Point", coordinates: [st.longitude, st.latitude] } });
        features.push({ type: "Feature", properties: { color: "#b91c1c" }, geometry: { type: "Point", coordinates: [l.delivery.longitude, l.delivery.latitude] } });
      }
    }
    (m.getSource("all-routes") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
  }, [shown, loaded, allRoutes, sel]);

  const fitAll = useCallback(
    (animate: boolean) => {
      const m = map.current;
      const pts = rows.flatMap((r) => [anchorOf(r.load), [r.load.delivery.longitude, r.load.delivery.latitude] as [number, number]]);
      if (!m || pts.length === 0) return;
      const b = new maplibregl.LngLatBounds();
      mainCluster(pts).forEach((p) => b.extend(p));
      m.fitBounds(b, { padding: fitPadding(70, legendOpen), maxZoom: 11, duration: animate ? 600 : 0 });
    },
    [rows, legendOpen]
  );
  useEffect(() => {
    if (loaded && !fitted.current && rows.length > 0) {
      fitted.current = true;
      fitAll(false);
    }
  }, [loaded, rows, fitAll]);

  // The selected load's route: stop markers (A pickup, numbered extra stops, B delivery), solid
  // where driven (the real trail once it is loaded), dashed still to go.
  const selRoute = useMemo(() => (sel ? loadRouteDrawing(sel.load, { trail: detail?.id === sel.load.id ? detail.trail : null }) : null), [sel, detail]);
  const selFar = selRoute?.position && !selRoute.position.onRoute ? selRoute.position : null;
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    stopMarkers.current.forEach((mk) => mk.remove());
    stopMarkers.current = [];
    const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
    const s = sel?.load;
    if (!s || !selRoute) {
      for (const id of ["sel-stops", "sel-route"]) (m.getSource(id) as GeoJSONSource).setData(empty);
      return;
    }
    const ring = (st: { latitude: number; longitude: number; radiusM: number }) => circleRing([st.longitude, st.latitude], st.radiusM);
    (m.getSource("sel-stops") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { color: "#0e7c66" }, geometry: { type: "Polygon", coordinates: [ring(s.pickup)] } },
        { type: "Feature", properties: { color: "#d81e2c" }, geometry: { type: "Polygon", coordinates: [ring(s.delivery)] } }
      ]
    });
    stopMarkers.current = [
      ...s.intermediateStops.map((stop, i) => new maplibregl.Marker({ element: pin(String(i + 2), stop.kind === "pickup" ? "#0e7c66" : "#d81e2c"), anchor: "bottom" }).setLngLat([stop.longitude, stop.latitude]).addTo(m)),
      new maplibregl.Marker({ element: pin("A", "#0e7c66"), anchor: "bottom" }).setLngLat([s.pickup.longitude, s.pickup.latitude]).addTo(m),
      new maplibregl.Marker({ element: pin("B", "#d81e2c"), anchor: "bottom" }).setLngLat([s.delivery.longitude, s.delivery.latitude]).addTo(m)
    ];
    (m.getSource("sel-route") as GeoJSONSource).setData({ type: "FeatureCollection", features: selRoute.features });
  }, [sel, selRoute, loaded]);

  // Picked from the map: bring its card into view in the list, the same as picking the card.
  useEffect(() => {
    if (selected) cardEls.current.get(selected)?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [selected]);

  // /loads/map?focus=<loadId> (from the Loads list): select it once the map is ready.
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || !loaded) return;
    const id = new URLSearchParams(window.location.search).get("focus");
    focused.current = true;
    if (id && rows.some((r) => r.load.id === id)) select(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, rows]);

  /** Room around a fitted route: the buttons, the load's card on the right, the legend, the phone sheet. */
  function routePadding(cardOpen: boolean) {
    const box = mapDiv.current?.getBoundingClientRect();
    const phone = window.innerWidth < 768;
    return routeFitPadding({ width: box?.width ?? 800, height: box?.height ?? 600, phone, cardOpen, legendOpen, sheetHeight: phone ? 330 : undefined });
  }
  function fitPoints(pts: [number, number][], cardOpen: boolean) {
    const m = map.current;
    if (!m || pts.length === 0) return;
    const b = new maplibregl.LngLatBounds();
    pts.forEach((p) => b.extend(p));
    m.fitBounds(b, { padding: routePadding(cardOpen), maxZoom: 12, duration: 600 });
  }

  /** Pick a load (from its card or its dot): its route shows and the view fits it. */
  function select(id: string) {
    const r = rows.find((x) => x.load.id === id);
    const m = map.current;
    if (!r) return;
    if (m && !selected) viewBefore.current = { center: m.getCenter().toArray() as [number, number], zoom: m.getZoom() };
    setSelected(id);
    setShowingFar(false);
    setSheetOpen(false);
    // The stops, and the position when it is on this trip: a far-away last location never decides the view.
    fitPoints(loadRouteDrawing(r.load).fit, true);
  }
  const selectRef = useRef(select);
  selectRef.current = select;

  /** Close the selected load: back to all the dots, where the map was before. */
  function deselect(goBack = true) {
    setSelected(null);
    setShowingFar(false);
    const m = map.current;
    const before = viewBefore.current;
    viewBefore.current = null;
    if (goBack && m && before) m.easeTo({ center: before.center, zoom: before.zoom, duration: 600 });
  }

  // ---- panel ----
  const motionText = (r: Row) => (r.motion === "moving" && r.load.lastPosition ? u.fmtSpeed(r.load.lastPosition.speedKph) : MOTION_META[r.motion].label);

  const carriers = new Set(loads.map((l) => l.carrierName).filter(Boolean)).size;

  const card = sel && (
    <section aria-label={`Load ${sel.load.reference}`} className="absolute right-3 top-16 z-[3] flex max-h-[calc(100%-5.5rem)] w-[330px] max-w-[calc(100%-24px)] animate-in flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-pop slide-in-from-right-4">
      <div className="flex items-start gap-2.5 border-b border-border px-3 py-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white">
          <Package className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="m-0 flex flex-wrap items-center gap-1.5 text-base font-bold text-navy dark:text-foreground">
            {sel.load.reference}
            <span className={cn("rounded-full px-2 py-0.5 text-2xs font-semibold", sel.look === "late" ? "bg-danger-soft text-danger" : "bg-primary-soft text-primary")}>{sel.look === "late" ? "Late" : loadStatusLabel(sel.load)}</span>
            <FollowChip r={sel} />
          </p>
          <p className="m-0 truncate text-xs text-muted-foreground">{[sel.load.carrierName, sel.load.driverName, sel.load.vehicle?.name].filter(Boolean).join(" · ") || "No driver yet"}</p>
        </div>
        <IconButton label="Close load details" size="icon-sm" onClick={() => deselect()} className="shrink-0 text-muted-foreground hover:text-foreground">
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <div className="grid gap-2.5 overflow-y-auto p-3">
        <StopsTimeline load={sel.load} />
        <div className="grid gap-1 rounded-lg bg-muted/60 px-3 py-2">
          <ProgressLine load={sel.load} />
          <span className="truncate text-2xs text-muted-foreground">
            {sel.load.lastPosition ? `${motionText(sel)} · ping ${ago(sel.load.lastPosition.at, now)}` : "No location yet"}
          </span>
        </div>
        {selFar && selRoute && sel.load.lastPosition && (
          <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-warning/40 bg-warning-soft/40 px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 basis-40 font-medium">{farFromRouteNote({ distanceM: selFar.distanceM, near: sel.load.near, unit: u.distance === "km" ? "km" : "mi" })}</span>
            <button
              type="button"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs font-semibold text-primary hover:bg-muted"
              onClick={() => {
                const pos = sel.load.lastPosition!;
                fitPoints(showingFar ? selRoute.fit : [...selRoute.fit, [pos.longitude, pos.latitude]], true);
                setShowingFar((v) => !v);
              }}
            >
              {showingFar ? "Back to the route" : "Show last location"}
            </button>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <Button asChild size="sm">
            <Link href={`/loads/${sel.load.id}`}>Open load</Link>
          </Button>
          {sel.load.driverPhone ? (
            <Button asChild size="sm" variant="secondary">
              <a href={sel.look === "off" ? `sms:${sel.load.driverPhone}` : `tel:${sel.load.driverPhone}`}>
                <Phone /> {sel.look === "off" ? "Text" : "Call"}
              </a>
            </Button>
          ) : (
            <span />
          )}
          <Button size="sm" variant="secondary" onClick={() => setShare(sel.load)} title={`Your customer follows ${sel.load.reference} live until delivery. No login, ends automatically.`}>
            <Share2 /> Share
          </Button>
        </div>
      </div>
    </section>
  );

  const panel = (
    <>
      <div className="grid gap-2 border-b border-border px-4 pb-3 pt-3">
        <div className="flex items-center gap-2">
          <h1 className="m-0 text-lg font-bold text-navy dark:text-foreground">Live loads</h1>
          <span className="text-sm text-muted-foreground">
            {counts.all} active{carriers ? ` · ${carriers} carrier${carriers === 1 ? "" : "s"}` : ""}
          </span>
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-success/30 bg-success-soft px-2 py-0.5 text-2xs font-semibold text-success">
            <span className="size-1.5 animate-pulse rounded-full bg-success motion-reduce:animate-none" aria-hidden="true" /> Live
          </span>
        </div>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="PO #, carrier, driver, city…"
          aria-label="Search loads"
          className="box-border block h-9 w-full rounded-lg border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus-visible:border-ring"
        />
        <div role="radiogroup" aria-label="Show" className="grid grid-cols-5 gap-1">
          {FILTERS.map((f) => {
            const on = filter === f.value;
            return (
              <button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setFilter(f.value)}
                className={cn("grid cursor-pointer justify-items-center gap-px rounded-lg border-0 px-0.5 py-1", on ? "text-white shadow-sm" : "hover:brightness-95")}
                style={on ? { background: `linear-gradient(135deg, ${f.color}, color-mix(in srgb, ${f.color} 70%, #000))` } : { background: `color-mix(in srgb, ${f.color} 10%, var(--color-background))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${f.color} 28%, transparent)` }}
              >
                <span className="text-[15px] font-extrabold leading-[18px] tabular-nums" style={on ? undefined : { color: ink(f.color) }}>
                  {counts[f.value]}
                </span>
                <span className={cn("w-full truncate text-center text-2xs font-semibold", !on && "text-foreground")}>{f.label}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">
            Sort: <b className="text-foreground">Needs attention first</b>
          </span>
          <Link href="/loads" className="inline-flex items-center gap-1 font-semibold text-primary no-underline hover:underline">
            <List className="size-3.5" aria-hidden="true" /> List view
          </Link>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-canvas p-2">
        {rows.length === 0 ? (
          <EmptyState
            icon={Package}
            title="No active loads"
            description="Loads appear here when a driver accepts and starts sharing."
            action={
              canWrite ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus /> New load
                </Button>
              ) : undefined
            }
          />
        ) : shown.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No loads match this filter or search.</p>
        ) : (
          <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2 p-0" aria-label="Loads">
            {shown.map((r) => (
              <li key={r.load.id}>
                <LoadCard
                  r={r}
                  active={r.load.id === selected}
                  now={now}
                  onSelect={() => (r.load.id === selected ? deselect() : select(r.load.id))}
                  elRef={(el) => {
                    if (el) cardEls.current.set(r.load.id, el);
                    else cardEls.current.delete(r.load.id);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );

  return (
    <div className="absolute inset-0 flex">
      <div className="relative order-2 min-w-0 flex-1">
        <div className="absolute inset-0">
          <div ref={mapDiv} className="h-full w-full" />
        </div>
        <div className="absolute left-3 top-3 z-[1] flex flex-wrap gap-2 pr-14">
          <Button size="sm" variant="secondary" className="hidden md:inline-flex" aria-expanded={panelOpen} aria-label={panelOpen ? "Hide load list" : "Show load list"} title={panelOpen ? "Hide load list" : "Show load list"} onClick={() => setPanelOpen((v) => !v)}>
            {panelOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => fitAll(true)} disabled={rows.length === 0}>
            <Maximize2 /> Fit all loads
          </Button>
          <Button size="sm" variant="secondary" aria-pressed={allRoutes} title="Draw every load's route at once. Pick a load to see only its route." onClick={() => setAllRoutes((v) => !v)}>
            <RouteIcon /> {allRoutes ? "Hide all routes" : "Show all routes"}
          </Button>
        </div>
        {canWrite && (
          <div className="absolute right-14 top-3 z-[2]">
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus /> New load
            </Button>
          </div>
        )}
        {card}
        {/* Legend (desktop): collapsible to a small button so it never hides a load for long. */}
        <div className="absolute bottom-8 left-3 z-[1] hidden md:block">
          {legendOpen ? (
            <div className="rounded-lg border border-border bg-background/95 px-3 py-2 text-xs shadow-card">
              <div className="mb-1 flex items-center justify-between gap-3">
                <span className="font-semibold">Legend</span>
                <IconButton label="Hide legend" size="icon-sm" onClick={toggleLegend} className="size-5 rounded text-muted-foreground hover:text-foreground [&_svg]:size-3.5">
                  <X aria-hidden="true" />
                </IconButton>
              </div>
              <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0">
                {(["on_time", "late", "off", "waiting"] as const).map((k) => (
                  <li key={k} className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="size-2.5 rounded-full border-2 border-white shadow-sm" style={{ background: LOOK_COLOR[k] }} />
                    {LOOK_LABEL[k]}
                  </li>
                ))}
                {(sel || allRoutes) && (
                  <>
                    <li className="flex items-center gap-1.5">
                      <span aria-hidden="true" className="h-[3px] w-4 rounded bg-[#1d4fb8]" /> Driven
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-[#1d4fb8]" /> Still to go
                    </li>
                  </>
                )}
                {sel && (
                  <li className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="grid size-3.5 place-items-center rounded-full bg-[#0e7c66] text-[8px] font-bold leading-none text-white">A</span> Pickup
                    <span aria-hidden="true" className="ml-1.5 grid size-3.5 place-items-center rounded-full bg-[#d81e2c] text-[8px] font-bold leading-none text-white">B</span> Delivery
                  </li>
                )}
              </ul>
              {!sel && !allRoutes && <p className="m-0 mt-1 text-2xs text-muted-foreground">Pick a load to see its route.</p>}
            </div>
          ) : (
            <Button size="sm" variant="secondary" onClick={toggleLegend} aria-label="Show legend">
              <Info /> Legend
            </Button>
          )}
        </div>
        {refreshError && (
          <div className="absolute inset-x-3 top-14 z-[1] md:right-14">
            <Alert tone="warning">Couldn&apos;t refresh. Showing the last known positions; retrying.</Alert>
          </div>
        )}
      </div>

      {/* Side panel from md up, bottom sheet on phones. */}
      <aside
        aria-label="Loads"
        className={cn(
          "absolute inset-x-0 bottom-0 z-[2] flex flex-col rounded-t-xl border-t border-border bg-background shadow-pop transition-[height] duration-200",
          sheetOpen ? "h-[70%]" : sel ? "h-[330px]" : "h-[148px]",
          "md:static md:order-1 md:h-auto md:w-[360px] md:shrink-0 md:rounded-none md:border-r md:border-t-0 md:shadow-none md:transition-none",
          !panelOpen && "md:hidden"
        )}
      >
        <button type="button" className="flex shrink-0 cursor-pointer items-center justify-center gap-1 border-0 bg-transparent py-1.5 text-xs text-muted-foreground md:hidden" aria-expanded={sheetOpen} onClick={() => setSheetOpen((v) => !v)}>
          <ChevronUp className={cn("size-4 transition-transform", sheetOpen && "rotate-180")} aria-hidden="true" />
          {sheetOpen ? "Hide load list" : "Show load list"}
        </button>
        <div className="flex min-h-0 flex-1 flex-col">{panel}</div>
      </aside>
      {creating && <NewLoadDialog broker={{ orgName }} onClose={() => setCreating(false)} onCreated={() => void refresh()} />}
      {share && <ShareLinkDialog load={share} onClose={() => setShare(null)} />}
    </div>
  );
}

const LOOK_COLOR: Record<LoadLook, string> = { on_time: "#15803d", late: "#b91c1c", off: "#c2410c", waiting: "#64748b" };
const LOOK_LABEL: Record<LoadLook, string> = { on_time: "On time", late: "Late", off: "Location off", waiting: "Not started" };

/** "45 min", "7 h", "11 days": how long a load has been silent. */
function silentFor(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
}

function FollowChip({ r }: { r: Row }) {
  const l = r.load;
  // The red "No location for…" line under the card already says it; then show how it is followed.
  if (r.look === "off" && !l.driverPhone)
    return (
      <span className="inline-flex h-5 items-center gap-1 rounded-full bg-danger-soft px-1.5 text-2xs font-semibold text-danger">
        <MapPinOff className="size-3" aria-hidden="true" /> Location off
      </span>
    );
  if (r.look === "waiting")
    return (
      <span className="inline-flex h-5 items-center gap-1 rounded-full bg-muted px-1.5 text-2xs font-semibold text-muted-foreground">
        <Clock className="size-3" aria-hidden="true" /> {waitingForFirstLocation(l) ? LOAD_SIGNAL_WORDS.first_location : "Not started"}
      </span>
    );
  return byTracker(l) ? (
    <span className="inline-flex h-5 items-center gap-1 rounded-full bg-success-soft px-1.5 text-2xs font-semibold text-success">
      <Cpu className="size-3" aria-hidden="true" /> Tracker
    </span>
  ) : (
    <span className="inline-flex h-5 items-center gap-1 rounded-full bg-primary-soft px-1.5 text-2xs font-semibold text-primary">
      <Smartphone className="size-3" aria-hidden="true" /> Driver app
    </span>
  );
}

/**
 * A38B load card, laid out to read at the panel's width: load number and status pill; the lane;
 * the late or missed note on one full-width red line; carrier · driver and how it is followed;
 * progress with distance and paperwork. The background follows the load's status (the shared
 * rule, core loadTint); the selected card is outlined.
 */
function LoadCard({ r, active, now, onSelect, elRef }: { r: Row; active: boolean; now: number; onSelect: () => void; elRef?: (el: HTMLDivElement | null) => void }) {
  const t = useTime();
  const u = useUnits();
  const l = r.load;
  const p = progress(l);
  const color = LOOK_COLOR[r.look];
  const pw = l.paperwork;
  const late = r.look === "late";
  const text = loadCardText(l, r.look, { format: t.timeFormat, now });
  const silentMin = l.lastPosition ? Math.round((now - Date.parse(l.lastPosition.at)) / 60_000) : null;
  const pingText = l.lastPosition ? (r.look === "off" && l.driverPhone ? "" : `${r.look === "off" ? "last" : "ping"} ${ago(l.lastPosition.at, now)}`) : l.status === "invited" ? "not accepted" : "";
  return (
    <div
      ref={elRef}
      role="button"
      tabIndex={0}
      aria-pressed={active}
      data-load-card={l.reference}
      onClick={onSelect}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect())}
      className="relative cursor-pointer scroll-my-2 overflow-hidden rounded-xl bg-background text-sm transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      style={{ boxShadow: active ? "inset 0 0 0 2px var(--color-primary), 0 8px 18px -8px color-mix(in srgb, var(--color-primary) 60%, transparent)" : `inset 0 0 0 1px color-mix(in srgb, ${color} 25%, var(--color-border))` }}
    >
      <span className={cn("grid gap-1.5 py-2.5 pl-3.5 pr-3", LOAD_TINT_ROW[loadRowTint(l)])}>
        <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r" style={{ background: color }} />
        <span className="flex min-w-0 items-center gap-2">
          <b className="min-w-0 truncate text-[14px] text-navy dark:text-foreground">{l.reference}</b>
          <span className={cn("ml-auto shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-2xs font-semibold", r.look === "off" && "bg-primary-soft text-primary")} style={r.look === "off" ? undefined : { color: ink(color), background: `color-mix(in srgb, ${color} 14%, var(--color-background))` }}>
            {text.pill}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1 text-ui">
          <i className="size-2 shrink-0 rounded-full bg-status-moving" aria-hidden="true" />
          <span className="truncate">{shortPlace(l.pickup.name, l.pickup.address)}</span>
          <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-label="to" />
          <i className="size-2 shrink-0 rounded-full bg-status-stopped" aria-hidden="true" />
          <span className="truncate">{shortPlace(l.delivery.name, l.delivery.address)}</span>
        </span>
        {text.lateNote && (
          <span className="flex items-start gap-1 text-xs font-semibold leading-snug text-danger">
            <Clock className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{text.lateNote}</span>
          </span>
        )}
        {text.when && <span className={cn("truncate text-xs tabular-nums", late ? "text-muted-foreground" : r.look === "on_time" && l.eta ? "font-semibold text-success" : "text-muted-foreground")}>{text.when}</span>}
        <span className="flex min-w-0 items-center gap-1.5 text-ui">
          <span className="min-w-0 truncate">
            <b>{l.carrierName ?? "No carrier"}</b>
            {l.customerName ? <span className="text-muted-foreground"> · for {l.customerName}</span> : null}
            {l.driverName ? <span className="text-muted-foreground"> · {l.driverName}</span> : null}
          </span>
          <span className="ml-auto shrink-0">
            <FollowChip r={r} />
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span className="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-muted">
            <span className="block h-full rounded-full" style={{ width: `${p.pct}%`, background: color }} />
          </span>
          <span className="shrink-0 whitespace-nowrap text-2xs font-semibold tabular-nums">
            {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")}/{u.fmtDist(p.total / 1000, 0)}
          </span>
          {pingText && <span className="shrink-0 whitespace-nowrap text-2xs text-muted-foreground">· {pingText}</span>}
          {pw && pw.requiredCount > 0 && (
            <span title="Required paperwork in" className={cn("inline-flex shrink-0 items-center gap-0.5 rounded-md px-1 text-2xs font-semibold tabular-nums", pw.missing > 0 && (l.status === "in_transit" || l.status === "at_delivery") ? "bg-danger-soft text-danger" : pw.requiredDone >= pw.requiredCount ? "bg-success-soft text-success" : "bg-muted text-muted-foreground")}>
              <FileText className="size-3" aria-hidden="true" />
              {pw.requiredDone}/{pw.requiredCount}
            </span>
          )}
        </span>
        {r.look === "off" && l.driverPhone && (
          <span className="flex items-center justify-between gap-2 rounded-md bg-danger-soft px-2 py-1 text-[12px] font-semibold text-danger">
            <span className="flex min-w-0 items-center gap-1">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{l.sharingStopped ? "Driver paused sharing" : `No location${silentMin !== null ? ` for ${silentFor(silentMin)}` : " yet"}`}</span>
            </span>
            <a href={`sms:${l.driverPhone}`} onClick={(e) => e.stopPropagation()} className="shrink-0 text-danger no-underline hover:underline">
              Text driver
            </a>
          </span>
        )}
      </span>
    </div>
  );
}
