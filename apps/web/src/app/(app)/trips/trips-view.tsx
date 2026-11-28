"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { Download, History, Map as MapIcon, Truck } from "lucide-react";
import maplibregl, { type Map as MlMap } from "maplibre-gl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { preferredStyleUrl } from "@/lib/map-style";
import { HistoryPanel } from "../map/history-panel";

const FALLBACK = { center: [-85, 43] as [number, number], zoom: 4 };

/** The Trip history page: its own map with the track layers, the history layout around it. */
export function TripsView({ vehicles, deviceId, initial, canExport }: { vehicles: { deviceId: string; label: string }[]; deviceId: string | null; initial: { from: string; to: string } | null; canExport: boolean }) {
  const router = useRouter();
  const div = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  // Bumped when the base map (and our track layers) are ready, so a track loaded first is drawn.
  const [layersReady, setLayersReady] = useState(0);
  const current = vehicles.find((v) => v.deviceId === deviceId);

  useEffect(() => {
    if (!div.current || !deviceId) return;
    const m = new maplibregl.Map({ container: div.current, style: preferredStyleUrl(), center: FALLBACK.center, zoom: FALLBACK.zoom, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.getCanvas().setAttribute("aria-label", "Map of the trip. The trips and stops list beside it has every detail.");
    m.on("styleimagemissing", (e) => {
      if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    m.on("style.load", () => {
      const empty = { type: "FeatureCollection" as const, features: [] };
      if (!m.getSource("track")) {
        m.addSource("track", { type: "geojson", data: empty });
        m.addLayer({ id: "track-line", type: "line", source: "track", paint: { "line-color": "#2f5bea", "line-width": 4, "line-opacity": 0.85 }, layout: { "line-join": "round", "line-cap": "round" } });
        m.addSource("track-done", { type: "geojson", data: empty });
        m.addLayer({ id: "track-done", type: "line", source: "track-done", paint: { "line-color": "#16a34a", "line-width": 5 }, layout: { "line-join": "round", "line-cap": "round" } });
        m.addSource("track-stops", { type: "geojson", data: empty });
        m.addLayer({ id: "track-stops", type: "circle", source: "track-stops", paint: { "circle-radius": 6, "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } });
        m.addSource("track-pos", { type: "geojson", data: empty });
        m.addLayer({ id: "track-pos-halo", type: "circle", source: "track-pos", paint: { "circle-radius": 16, "circle-color": "rgba(29,79,184,0.2)" } });
        m.addLayer({ id: "track-pos", type: "circle", source: "track-pos", paint: { "circle-radius": 8, "circle-color": "#1d4fb8", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } });
      }
      setLayersReady((n) => n + 1);
    });
    // The list and numbers load at once, even when the base map is slow or offline.
    setMap(m);
    return () => {
      setMap(null);
      m.remove();
    };
  }, [deviceId]);

  const exportHref = (() => {
    if (!deviceId) return null;
    const to = initial?.to ?? new Date().toISOString();
    const from = initial?.from ?? new Date(Date.now() - 24 * 3_600_000).toISOString();
    return `/api/reports/trips?deviceId=${deviceId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&format=csv`;
  })();

  return (
    <>
      <PageHeader
        icon={History}
        title="Trip history"
        description={current?.label ?? "Pick a vehicle"}
        actions={
          <>
            {deviceId && (
              <Button asChild variant="secondary">
                <Link href={`/map?focus=${deviceId}`}>
                  <MapIcon /> Live map
                </Link>
              </Button>
            )}
            {canExport && exportHref && (
              <Button asChild variant="secondary">
                <a href={exportHref}>
                  <Download /> Export
                </a>
              </Button>
            )}
          </>
        }
      />
      {!deviceId ? (
        <EmptyState icon={Truck} title="No vehicles with a tracker yet" description="Trip history shows once a vehicle has a GPS tracker or a driver's phone reporting." />
      ) : (
        <HistoryPanel
          key={`${deviceId}|${initial?.from ?? ""}`}
          variant="page"
          map={map}
          redrawKey={layersReady}
          deviceId={deviceId}
          deviceName={current?.label ?? ""}
          initial={initial}
          onClose={() => router.push("/map")}
          mapSlot={<div ref={div} className="h-full w-full" />}
          vehiclePicker={
            <label className="relative inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-background pl-3 pr-2 text-sm font-semibold shadow-sm">
              <Truck className="size-4 text-primary" aria-hidden="true" />
              <span className="sr-only">Vehicle</span>
              <select
                value={deviceId}
                onChange={(e) => router.replace(`/trips?device=${e.target.value}`)}
                className="max-w-[260px] cursor-pointer appearance-none border-0 bg-transparent pr-5 text-sm font-semibold outline-none"
              >
                {vehicles.map((v) => (
                  <option key={v.deviceId} value={v.deviceId}>
                    {v.label}
                  </option>
                ))}
              </select>
              <span aria-hidden="true" className="pointer-events-none absolute right-2.5 text-muted-foreground">
                ▾
              </span>
            </label>
          }
        />
      )}
    </>
  );
}
