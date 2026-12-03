"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { Download, History, IdCard, Map as MapIcon, Truck } from "lucide-react";
import { cn } from "@/lib/cn";
import maplibregl, { type Map as MlMap } from "maplibre-gl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/app/page-header";
import { ErrorBoundary } from "@/components/app/error-boundary";
import { EmptyState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { preferredStyleUrl, attachGoogleAttribution } from "@/lib/map-style";
import { HistoryPanel } from "../map/history-panel";

const FALLBACK = { center: [-85, 43] as [number, number], zoom: 4 };

/** The Trip history page: its own map with the track layers, the history layout around it. */
export function TripsView({ vehicles, deviceId, initial, canExport, drivers = [], driverId = null }: { vehicles: { deviceId: string; label: string }[]; deviceId: string | null; initial: { from: string; to: string } | null; canExport: boolean; drivers?: { id: string; label: string }[]; driverId?: string | null }) {
  const router = useRouter();
  const div = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  // Bumped when the base map (and our track layers) are ready, so a track loaded first is drawn.
  const [layersReady, setLayersReady] = useState(0);
  const byDriver = Boolean(driverId);
  const driver = drivers.find((d) => d.id === driverId);
  const current = byDriver ? { deviceId: driverId!, label: driver?.label ?? "Driver" } : vehicles.find((v) => v.deviceId === deviceId);
  const key = byDriver ? `d:${driverId}` : deviceId;

  useEffect(() => {
    if (!div.current || !key) return;
    const m = new maplibregl.Map({ container: div.current, style: preferredStyleUrl(), center: FALLBACK.center, zoom: FALLBACK.zoom, attributionControl: { compact: true } });
    attachGoogleAttribution(m);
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
  }, [key]);

  const exportHref = (() => {
    if (!deviceId || byDriver) return null;
    // Whole 5 minutes, so the server and the browser build the same link (no hydration mismatch).
    const step = 5 * 60_000;
    const end = Math.ceil(Date.now() / step) * step;
    const to = initial?.to ?? new Date(end).toISOString();
    const from = initial?.from ?? new Date(end - 24 * 3_600_000).toISOString();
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
            {deviceId && !byDriver && (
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
      {!key ? (
        <EmptyState icon={Truck} title="No vehicles with a tracker yet" description="Trip history shows once a vehicle has a GPS tracker or a driver's phone reporting." />
      ) : (
        <ErrorBoundary label="Trip history">
        <HistoryPanel
          key={`${key}|${initial?.from ?? ""}`}
          variant="page"
          map={map}
          redrawKey={layersReady}
          deviceId={byDriver ? driverId! : deviceId!}
          driverId={byDriver ? driverId! : undefined}
          deviceName={current?.label ?? ""}
          initial={initial}
          onClose={() => router.push("/map")}
          mapSlot={<div ref={div} className="h-full w-full" />}
          vehiclePicker={
            <span className="flex items-center gap-1.5">
              <span role="radiogroup" aria-label="Show trips by" className="flex gap-0.5 rounded-lg bg-muted p-0.5">
                {(
                  [
                    ["vehicle", "Vehicle", Truck],
                    ["driver", "Driver", IdCard]
                  ] as const
                ).map(([k, label, Icon]) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={(k === "driver") === byDriver}
                    disabled={k === "driver" && drivers.length === 0}
                    onClick={() => router.replace(k === "driver" ? `/trips?driver=${drivers[0]?.id ?? ""}` : `/trips?device=${vehicles[0]?.deviceId ?? ""}`)}
                    className={cn("inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 px-2.5 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-50", (k === "driver") === byDriver ? "bg-background text-primary shadow-card" : "bg-transparent text-muted-foreground")}
                  >
                    <Icon className="size-3.5" aria-hidden="true" /> {label}
                  </button>
                ))}
              </span>
              <label className="relative inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-background pl-3 pr-2 text-sm font-semibold shadow-sm">
                {byDriver ? <IdCard className="size-4 text-primary" aria-hidden="true" /> : <Truck className="size-4 text-primary" aria-hidden="true" />}
                <span className="sr-only">{byDriver ? "Driver" : "Vehicle"}</span>
                <select
                  value={byDriver ? driverId! : deviceId!}
                  onChange={(e) => router.replace(byDriver ? `/trips?driver=${e.target.value}` : `/trips?device=${e.target.value}`)}
                  className="max-w-[260px] cursor-pointer appearance-none border-0 bg-transparent pr-5 text-sm font-semibold outline-none"
                >
                  {byDriver
                    ? drivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))
                    : vehicles.map((v) => (
                        <option key={v.deviceId} value={v.deviceId}>
                          {v.label}
                        </option>
                      ))}
                </select>
                <span aria-hidden="true" className="pointer-events-none absolute right-2.5 text-muted-foreground">
                  ▾
                </span>
              </label>
            </span>
          }
        />
        </ErrorBoundary>
      )}
    </>
  );
}
