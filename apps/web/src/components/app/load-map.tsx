"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { circleRing, type LonLat } from "@rio-gps/core/geo";
import { farFromRouteNote, loadMapView } from "@rio-gps/core/load-map-view";
import type { NearTown } from "@rio-gps/core/place-text";
import { MapPin, Route as RouteIcon } from "lucide-react";
import maplibregl, { type GeoJSONSource, type Map as MlMap, type Marker } from "maplibre-gl";
import { preferredStyleUrl, attachGoogleAttribution } from "@/lib/map-style";
import { useEffect, useMemo, useRef, useState } from "react";
import { useUnits } from "@/components/app/units-context";
import { cn } from "@/lib/cn";
import { createMap } from "@/lib/map-create";

type Stop = { latitude: number; longitude: number; radiusM: number };
type Feature = GeoJSON.Feature;
const fc = (features: Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });

export function pin(label: string, color: string): HTMLElement {
  // The map library positions a marker by setting `transform` on its element, which would wipe out
  // the teardrop's own rotation (the letter then sat tilted in a lopsided shape). So the element
  // handed to the map is a plain box and the rotated teardrop lives inside it.
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = "width:26px;height:32px";
  const drop = document.createElement("div");
  drop.style.cssText = `box-sizing:border-box;width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center`;
  const t = document.createElement("span");
  t.textContent = label;
  t.style.cssText = "transform:rotate(45deg);color:#fff;font:600 12px system-ui,sans-serif";
  drop.appendChild(t);
  el.appendChild(drop);
  return el;
}

function truckDot(): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = "width:18px;height:18px;border-radius:50%;background:#1d4fb8;border:3px solid #fff;box-shadow:0 0 0 6px rgba(29,79,184,.25),0 1px 4px rgba(0,0,0,.4)";
  return el;
}

const NO_STOPS: import("@rio-gps/core/loads").IntermediateStop[] = [];

/**
 * Pickup (P) and delivery (D) with their arrival circles, the trail driven so far and the
 * current position. Fits the stops and the planned route (again when the road route arrives, unless
 * the person has moved the map); later updates move the marker only.
 *
 * A last position far from the trip (a phone abroad; core loadMapView) does not decide the view and
 * draws no line: the map stays on the route and a note offers to show where it is.
 */
export function LoadMap({ pickup, delivery, middle = NO_STOPS, trail = [], position, className, label = "Load map", route = null, near = null, unit }: { middle?: import("@rio-gps/core/loads").IntermediateStop[]; pickup: Stop; delivery: Stop; trail?: [number, number, number][]; position: { latitude: number; longitude: number } | null; className?: string; label?: string; /** Planned truck-safe route, [lon, lat] pairs. */ route?: [number, number][] | null; /** The town at the position, for the "far from this route" note. */ near?: NearTown | null; /** Distance unit for that note; the company's by default. */ unit?: "km" | "mi" }) {
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const truck = useRef<Marker | null>(null);
  const [loaded, setLoaded] = useState(false);
  const fitKey = useRef<string | null>(null);
  const userMoved = useRef(false);
  const [showingFar, setShowingFar] = useState(false);
  const companyUnit = useUnits().distance === "km" ? "km" : "mi";

  const view = useMemo(() => loadMapView({ stops: [pickup, ...middle, delivery], route, position, trail }), [pickup, middle, delivery, route, position, trail]);
  const far = view.position && !view.position.onRoute ? view.position : null;

  useEffect(() => {
    if (!div.current || map.current) return;
    // One world only: a far-away point never shows the continents twice.
    const m = createMap(maplibregl.Map, { container: div.current, style: preferredStyleUrl(), center: [pickup.longitude, pickup.latitude], zoom: 6, attributionControl: { compact: true }, renderWorldCopies: false });
    if (!m) return;
    attachGoogleAttribution(m);
    m.getCanvas().setAttribute("aria-label", label);
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), "top-right");
    m.on("styleimagemissing", (e) => {
      if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    // Only a person's own drag / zoom (it carries the browser event) stops later refits.
    m.on("movestart", (e) => {
      if ((e as { originalEvent?: unknown }).originalEvent) userMoved.current = true;
    });
    m.on("load", () => {
      m.addSource("stops", { type: "geojson", data: fc([]) });
      m.addLayer({ id: "stops-fill", type: "fill", source: "stops", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.12 } });
      m.addLayer({ id: "stops-line", type: "line", source: "stops", paint: { "line-color": ["get", "color"], "line-width": 1.5, "line-dasharray": [2, 1] } });
      m.addSource("route", { type: "geojson", data: fc([]) });
      m.addLayer({ id: "route-casing", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9 } });
      m.addLayer({ id: "route-line", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#b45309", "line-width": 4 } });
      m.addSource("trail", { type: "geojson", data: fc([]) });
      m.addLayer({ id: "trail-line", type: "line", source: "trail", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1d4fb8", "line-width": 3.5, "line-opacity": 0.8 } });
      setLoaded(true);
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stops: circles + pins.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const ring = (s: Stop) => circleRing([s.longitude, s.latitude], s.radiusM);
    (m.getSource("stops") as GeoJSONSource).setData(
      fc([
        { type: "Feature", properties: { color: "#0e7c66" }, geometry: { type: "Polygon", coordinates: [ring(pickup)] } },
        { type: "Feature", properties: { color: "#d81e2c" }, geometry: { type: "Polygon", coordinates: [ring(delivery)] } }
      ])
    );
    const markers = [
      ...middle.map((s, i) => new maplibregl.Marker({ element: pin(String(i + 2), s.kind === "pickup" ? "#0e7c66" : "#d81e2c"), anchor: "bottom" }).setLngLat([s.longitude, s.latitude]).addTo(m)),
      new maplibregl.Marker({ element: pin("P", "#0e7c66"), anchor: "bottom" }).setLngLat([pickup.longitude, pickup.latitude]).addTo(m),
      new maplibregl.Marker({ element: pin("D", "#d81e2c"), anchor: "bottom" }).setLngLat([delivery.longitude, delivery.latitude]).addTo(m)
    ];
    return () => markers.forEach((mk) => mk.remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redraw only when a stop actually changes
  }, [loaded, middle, pickup.latitude, pickup.longitude, pickup.radiusM, delivery.latitude, delivery.longitude, delivery.radiusM]);

  // Planned truck route.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    (m.getSource("route") as GeoJSONSource).setData(fc(route && route.length >= 2 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route } }] : []));
  }, [loaded, route]);

  // Trail: only the part on this trip, never a jump to a far-away point (core loadMapView).
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    (m.getSource("trail") as GeoJSONSource).setData(fc(view.trail.length ? [{ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: view.trail } }] : []));
  }, [loaded, view.trail]);

  // Current position.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    if (!position) {
      truck.current?.remove();
      truck.current = null;
      return;
    }
    const ll: LonLat = [position.longitude, position.latitude];
    if (!truck.current) truck.current = new maplibregl.Marker({ element: truckDot() }).setLngLat(ll).addTo(m);
    else truck.current.setLngLat(ll);
  }, [loaded, position?.latitude, position?.longitude, position]);

  // Fit the stops and the planned route: at first, when a stop changes, and again when the road
  // route arrives later (unless the person has already moved the map themselves).
  const stopsKey = [pickup, ...middle, delivery].map((s) => `${s.longitude.toFixed(5)},${s.latitude.toFixed(5)}`).join(";");
  const routeKey = route && route.length >= 2 ? `r${route.length}:${route[0]!.join(",")}:${route[route.length - 1]!.join(",")}` : "";
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const key = `${stopsKey}|${routeKey}`;
    const prev = fitKey.current;
    if (prev === key) return;
    fitKey.current = key;
    const stopsChanged = prev === null || prev.split("|")[0] !== stopsKey;
    if (!stopsChanged && userMoved.current) return;
    if (view.fit.length === 0) return;
    const b = new maplibregl.LngLatBounds();
    view.fit.forEach((p) => b.extend(p));
    m.fitBounds(b, { padding: 60, maxZoom: 13, duration: 0 });
    if (stopsChanged) userMoved.current = false;
    setShowingFar(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a moving position does not refit
  }, [loaded, stopsKey, routeKey]);

  const fitTo = (pts: [number, number][]) => {
    const m = map.current;
    if (!m || pts.length === 0) return;
    const b = new maplibregl.LngLatBounds();
    pts.forEach((p) => b.extend(p));
    m.fitBounds(b, { padding: 60, maxZoom: 13, duration: 600 });
  };

  return (
    <div className={cn("relative h-full min-h-[280px] w-full overflow-hidden rounded-xl", className)}>
      {/* The map library sets position: relative on its container; keep it filling the box. */}
      <div ref={div} className="!absolute inset-0" />
      {far && position && (
        <div role="status" className="absolute inset-x-2 bottom-8 z-[1] flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-warning/40 bg-background/95 px-3 py-2 text-xs shadow-card sm:left-2 sm:right-auto sm:max-w-[min(30rem,calc(100%-1rem))]">
          <span className="min-w-0 flex-1 basis-48 font-medium text-foreground">{farFromRouteNote({ distanceM: far.distanceM, near, unit: unit ?? companyUnit })}</span>
          <button
            type="button"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs font-semibold text-primary hover:bg-muted"
            onClick={() => {
              if (showingFar) fitTo(view.fit);
              else fitTo([...view.fit, [position.longitude, position.latitude]]);
              setShowingFar((v) => !v);
            }}
          >
            {showingFar ? <RouteIcon className="size-3.5" aria-hidden="true" /> : <MapPin className="size-3.5" aria-hidden="true" />}
            {showingFar ? "Back to the route" : "Show last location"}
          </button>
        </div>
      )}
    </div>
  );
}
