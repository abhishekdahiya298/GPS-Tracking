"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibregl, { type GeoJSONSource, type Map as MlMap, type Marker } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { preferredStyleUrl, attachGoogleAttribution } from "@/lib/map-style";
import { pin } from "./load-map";
import { createMap } from "@/lib/map-create";

type Pt = { latitude: number; longitude: number };
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });

/**
 * A50 §6: the map beside the New load form. Pickup (P), delivery (D), a line between them and the
 * driver's last position; it refits each time a stop is picked. North America when empty.
 */
export function StopsPreviewMap({ pickup, delivery, driver, middle = [] }: { middle?: Pt[]; pickup: Pt | null; delivery: Pt | null; driver: Pt | null }) {
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!div.current || map.current) return;
    const m = createMap(maplibregl.Map, { container: div.current, style: preferredStyleUrl(), center: [-88, 42], zoom: 3.4, attributionControl: { compact: true } });
    if (!m) return;
    attachGoogleAttribution(m);
    m.getCanvas().setAttribute("aria-label", "Map of the load's pickup and delivery");
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: false, showCompass: false }), "top-right");
    m.on("styleimagemissing", (e) => {
      if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    m.on("load", () => {
      m.addSource("route", { type: "geojson", data: fc([]) });
      m.addLayer({ id: "route-casing", type: "line", source: "route", layout: { "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9 } });
      m.addLayer({ id: "route-line", type: "line", source: "route", layout: { "line-cap": "round" }, paint: { "line-color": "#12357f", "line-width": 3.5, "line-dasharray": [2, 1.5] } });
      setLoaded(true);
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const markers: Marker[] = [];
    if (pickup) markers.push(new maplibregl.Marker({ element: pin("P", "#15803d"), anchor: "bottom" }).setLngLat([pickup.longitude, pickup.latitude]).addTo(m));
    middle.forEach((p, i) => markers.push(new maplibregl.Marker({ element: pin(String(i + 2), "#1d4ed8"), anchor: "bottom" }).setLngLat([p.longitude, p.latitude]).addTo(m)));
    if (delivery) markers.push(new maplibregl.Marker({ element: pin("D", "#b91c1c"), anchor: "bottom" }).setLngLat([delivery.longitude, delivery.latitude]).addTo(m));
    if (driver) {
      const el = document.createElement("div");
      el.setAttribute("aria-hidden", "true");
      el.style.cssText = "width:16px;height:16px;border-radius:50%;background:#1d4fb8;border:3px solid #fff;box-shadow:0 0 0 5px rgba(29,79,184,.22),0 1px 4px rgba(0,0,0,.4)";
      markers.push(new maplibregl.Marker({ element: el }).setLngLat([driver.longitude, driver.latitude]).addTo(m));
    }
    (m.getSource("route") as GeoJSONSource).setData(
      fc(pickup && delivery ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[pickup.longitude, pickup.latitude], ...middle.map(p => [p.longitude, p.latitude]), [delivery.longitude, delivery.latitude]] } }] : [])
    );
    const pts = [pickup, ...middle, delivery, driver].filter((p): p is Pt => Boolean(p));
    if (pts.length === 1) m.flyTo({ center: [pts[0]!.longitude, pts[0]!.latitude], zoom: 9, duration: 600 });
    else if (pts.length > 1) {
      const b = new maplibregl.LngLatBounds();
      pts.forEach((p) => b.extend([p.longitude, p.latitude]));
      m.fitBounds(b, { padding: 56, maxZoom: 11, duration: 600 });
    }
    return () => markers.forEach((mk) => mk.remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redraw only when a spot actually moves
  }, [loaded, middle, pickup?.latitude, pickup?.longitude, delivery?.latitude, delivery?.longitude, driver?.latitude, driver?.longitude]);

  // maplibre makes its container position:relative, so the box that fills the panel is a wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={div} className="h-full w-full" />
    </div>
  );
}
