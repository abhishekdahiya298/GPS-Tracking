"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { circleRing } from "@rio-gps/core/geo";
import maplibregl, { type GeoJSONSource, type Map as MlMap, type Marker } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { preferredStyleUrl, attachGoogleAttribution } from "@/lib/map-style";
import { createMap } from "@/lib/map-create";

/** A stop or saved place on the small pin map. */
export interface PinStop {
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
  /** Recentres the map when it changes (a new search pick), not on every drag. */
  address: string;
}

/** Small map: click to place the stop, drag the pin to adjust; shows the arrival circle. */
export function StopPinMap({ stop, color, onMove, className = "h-48" }: { stop: PinStop; color: string; onMove: (lat: number, lon: number) => void; className?: string }) {
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const [loaded, setLoaded] = useState(false);
  const move = useRef(onMove);
  move.current = onMove;

  useEffect(() => {
    if (!div.current || map.current) return;
    const m = createMap(maplibregl.Map, { container: div.current, style: preferredStyleUrl(), center: [stop.longitude ?? -79.38, stop.latitude ?? 43.65], zoom: stop.latitude !== null ? 13 : 3, attributionControl: { compact: true } });
    if (!m) return;
    attachGoogleAttribution(m);
    m.getCanvas().setAttribute("aria-label", "Stop location. Search for the address above; click the map to adjust.");
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: false, showCompass: false }), "top-right");
    m.on("styleimagemissing", (e) => {
      if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    m.on("load", () => {
      m.addSource("circle", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "circle-fill", type: "fill", source: "circle", paint: { "fill-color": color, "fill-opacity": 0.15 } });
      m.addLayer({ id: "circle-line", type: "line", source: "circle", paint: { "line-color": color, "line-width": 1.5 } });
      setLoaded(true);
    });
    m.on("click", (e) => move.current(e.lngLat.lat, e.lngLat.lng));
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const src = m.getSource("circle") as GeoJSONSource;
    if (stop.latitude === null || stop.longitude === null) {
      src.setData({ type: "FeatureCollection", features: [] });
      marker.current?.remove();
      marker.current = null;
      return;
    }
    const ll: [number, number] = [stop.longitude, stop.latitude];
    src.setData({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circleRing(ll, stop.radiusM)] } }] });
    if (!marker.current) {
      marker.current = new maplibregl.Marker({ color, draggable: true }).setLngLat(ll).addTo(m);
      marker.current.on("dragend", () => {
        const p = marker.current!.getLngLat();
        move.current(p.lat, p.lng);
      });
    } else marker.current.setLngLat(ll);
  }, [loaded, stop.latitude, stop.longitude, stop.radiusM, color]);

  // Recentre when a search result is picked (not on every drag).
  const lastCentered = useRef<string>("");
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || stop.latitude === null || stop.longitude === null) return;
    const key = stop.address;
    if (lastCentered.current === key) return;
    lastCentered.current = key;
    m.easeTo({ center: [stop.longitude, stop.latitude], zoom: Math.max(m.getZoom(), 13), duration: 400 });
  }, [loaded, stop.address, stop.latitude, stop.longitude]);

  return <div ref={div} className={`${className} w-full overflow-hidden rounded-lg border border-border`} />;
}

