"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibregl from "maplibre-gl";
import { useEffect, useRef } from "react";
import { preferredStyleUrl, attachGoogleAttribution } from "@/lib/map-style";
import { createMap } from "@/lib/map-create";

/** A05 "Live position": a small map with the vehicle and its label. */
export function PointMap({ lat, lon, label, sub, color }: { lat: number; lon: number; label: string; sub: string; color: string }) {
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  useEffect(() => {
    if (!div.current) return;
    const m = createMap(maplibregl.Map, { container: div.current, style: preferredStyleUrl(), center: [lon, lat], zoom: 11, attributionControl: { compact: true }, cooperativeGestures: true });
    if (!m) return;
    attachGoogleAttribution(m);
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.getCanvas().setAttribute("aria-label", `Map: ${label}`);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const el = document.createElement("div");
    el.style.cssText = "display:grid;justify-items:center;gap:3px";
    el.innerHTML = "";
    const tag = document.createElement("div");
    tag.style.cssText = `background:#fff;border-top:3px solid ${color};border-radius:6px;padding:2px 8px;font:700 11.5px system-ui,sans-serif;color:#0a2463;text-align:center;box-shadow:0 2px 8px rgba(10,36,99,.25);white-space:nowrap`;
    tag.textContent = label;
    const s = document.createElement("div");
    s.style.cssText = "font-weight:500;font-size:10.5px;color:#5b6475";
    s.textContent = sub;
    tag.appendChild(s);
    const dot = document.createElement("div");
    dot.style.cssText = `width:16px;height:16px;border-radius:50%;background:${color};border:3px solid #fff;box-shadow:0 0 0 6px color-mix(in srgb, ${color} 25%, transparent)`;
    el.append(tag, dot);
    marker.current?.remove();
    marker.current = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([lon, lat]).addTo(m);
    m.easeTo({ center: [lon, lat], duration: 400 });
  }, [lat, lon, label, sub, color]);
  return <div ref={div} className="h-[260px] overflow-hidden rounded-xl border border-border bg-[#eef2f7]" />;
}
