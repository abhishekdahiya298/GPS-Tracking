"use client";
/**
 * "Live loads map" card on the broker dashboard (A45): every active load with a position as a
 * labelled marker (reference · carrier, and how it is doing), chips that filter the map, and
 * a strip of load cards under it. Loads the map library only when the card is on screen and
 * refreshes every 30 seconds while the tab is visible. The full tools live on /loads/map.
 */
import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MlMap, Marker } from "maplibre-gl";
import { Maximize2, MapPin } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { mainCluster } from "@/lib/map-fit";
import { preferredStyleUrl } from "@/lib/map-style";
import { loadLook, shortPlace, waitingForFirstLocation, type LoadLook } from "@/lib/load-meta";
import { LOAD_SIGNAL_WORDS } from "@rio-gps/core/loads";
import type { LoadSummaryDto } from "@/lib/loads";

const REFRESH_MS = 30_000;
const FALLBACK = { center: [-85, 43] as [number, number], zoom: 4 };

const LOOK: Record<LoadLook, { label: string; color: string; chipOn: string; chipOff: string }> = {
  on_time: { label: "On time", color: "#15803d", chipOn: "bg-[#166534] text-white border-[#166534]", chipOff: "border-success/30 bg-success-soft text-success" },
  late: { label: "Late", color: "#c81e2b", chipOn: "bg-[#991b1b] text-white border-[#991b1b]", chipOff: "border-danger/30 bg-danger-soft text-danger" },
  off: { label: "Location off", color: "#ea580c", chipOn: "bg-status-idle text-white border-status-idle", chipOff: "border-status-idle/30 bg-[#fff1e6] text-status-idle dark:bg-status-idle/15 dark:text-[#fb923c]" },
  waiting: { label: "Waiting", color: "#64748b", chipOn: "bg-[#3b4558] text-white border-[#3b4558]", chipOff: "border-border bg-muted text-muted-foreground" }
};

type Filter = "all" | LoadLook;

function lateText(m: number | null | undefined) {
  if (!m || m <= 0) return "Running late";
  return `Late ${m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`}`;
}

function markerSub(l: LoadSummaryDto, look: LoadLook) {
  if (look === "late") return lateText(l.eta?.lateByMinutes);
  if (look === "off") return l.sharingStopped ? "Driver paused" : "Location off";
  if (look === "waiting" && waitingForFirstLocation(l)) return LOAD_SIGNAL_WORDS.first_location;
  if (l.status === "at_pickup") return "At pickup";
  if (l.status === "at_delivery") return "At delivery";
  return "On time";
}

function markerEl(l: LoadSummaryDto, look: LoadLook): HTMLElement {
  const color = LOOK[look].color;
  const el = document.createElement("a");
  el.href = `/loads/${l.id}`;
  el.style.cssText = "display:flex;flex-direction:column;align-items:center;text-decoration:none;cursor:pointer";
  const card = document.createElement("div");
  card.style.cssText = `background:#fff;border-radius:6px;border-top:3px solid ${color};box-shadow:0 2px 8px rgba(10,36,99,.22);padding:3px 8px;text-align:center;white-space:nowrap;font:600 11px system-ui,sans-serif;color:#0a2463`;
  const who = l.carrierName ?? l.driverName;
  card.textContent = `${l.reference}${who ? ` · ${who.split(" ")[0]}` : ""}`;
  const sub = document.createElement("div");
  sub.style.cssText = `font-weight:500;font-size:10px;color:${look === "on_time" ? "#475569" : color}`;
  sub.textContent = markerSub(l, look);
  card.appendChild(sub);
  const dot = document.createElement("div");
  dot.style.cssText = `width:14px;height:14px;margin-top:3px;border-radius:50%;background:${color};border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)`;
  el.append(card, dot);
  el.setAttribute("aria-label", `${l.reference}, ${markerSub(l, look)}`);
  return el;
}

export function LoadsGlance({ initial, className }: { initial: LoadSummaryDto[]; className?: string }) {
  const [loads, setLoads] = useState(initial);
  const [filter, setFilter] = useState<Filter>("all");
  const [visible, setVisible] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) return setVisible(true);
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && (setVisible(true), io.disconnect()), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        setLoads((await api<{ loads: LoadSummaryDto[] }>("/api/loads?filter=active")).loads);
      } catch {
        /* keep the last list; the next tick retries */
      }
    };
    const t = setInterval(tick, REFRESH_MS);
    return () => clearInterval(t);
  }, []);

  const rows = loads.map((l) => ({ l, look: loadLook(l) }));
  const count = (f: Filter) => (f === "all" ? rows.length : rows.filter((r) => r.look === f).length);
  const shown = rows.filter((r) => filter === "all" || r.look === filter);
  const chips: Filter[] = ["all", "on_time", "late", "off", "waiting"];

  return (
    <Card className={cn("flex min-w-0 flex-col overflow-hidden", className)}>
      <CardHeader className="flex-wrap items-center gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
            <MapPin className="size-4" aria-hidden="true" />
          </span>
          <CardTitle>Live loads map</CardTitle>
          <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success-soft px-2 py-0.5 text-2xs font-semibold text-success">
            <span className="size-1.5 animate-pulse rounded-full bg-success motion-reduce:animate-none" aria-hidden="true" /> Live
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show on the map">
          {chips
            .filter((c) => c === "all" || count(c) > 0)
            .map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={filter === c}
                onClick={() => setFilter(c)}
                className={cn(
                  "h-7 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition-colors",
                  c === "all" ? (filter === c ? "border-navy bg-navy text-white" : "border-border text-foreground") : filter === c ? LOOK[c].chipOn : LOOK[c].chipOff
                )}
              >
                {c === "all" ? "All" : LOOK[c].label} {count(c)}
              </button>
            ))}
          <Link href="/loads/map" className="ml-1 inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-semibold text-navy no-underline hover:bg-primary-soft/60 dark:text-foreground">
            <Maximize2 className="size-3.5" aria-hidden="true" /> Full screen
          </Link>
        </div>
      </CardHeader>
      <div ref={box} className="relative h-[340px] bg-[#eef2f7] xl:h-auto xl:min-h-[420px] xl:flex-1 dark:bg-muted">
        {visible ? <GlanceMap rows={shown} /> : <div aria-hidden="true" className="absolute inset-0 animate-pulse bg-[linear-gradient(110deg,#eef2f7_30%,#e3e9f2_50%,#eef2f7_70%)]" />}
        {rows.length === 0 && (
          <div className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-muted-foreground">
            <p className="m-0 rounded-lg bg-white/90 px-4 py-3 shadow-card dark:bg-card">
              No active loads. <Link href="/loads/new">Create a load</Link> and it shows up here.
            </p>
          </div>
        )}
      </div>
      {shown.length > 0 && (
        <ul aria-label="Active loads" className="m-0 flex list-none gap-2 overflow-x-auto border-t border-border bg-canvas/60 p-2.5 [scrollbar-width:thin]">
          {shown.slice(0, 24).map(({ l, look }) => (
            <li key={l.id} className="shrink-0">
              <Link href={`/loads/${l.id}`} className="flex w-40 flex-col rounded-lg border border-border border-l-4 bg-card px-2.5 py-1.5 text-foreground no-underline shadow-sm transition-transform hover:-translate-y-0.5" style={{ borderLeftColor: LOOK[look].color }}>
                <span className="truncate text-xs font-semibold text-navy dark:text-foreground">{l.reference}</span>
                <span className="truncate text-2xs text-muted-foreground">
                  {shortPlace(l.pickup.name, l.pickup.address).split(",")[0]} → {shortPlace(l.delivery.name, l.delivery.address).split(",")[0]}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function GlanceMap({ rows }: { rows: { l: LoadSummaryDto; look: LoadLook }[] }) {
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const lib = useRef<{ Marker: typeof import("maplibre-gl").Marker; LngLatBounds: typeof import("maplibre-gl").LngLatBounds } | null>(null);
  const markers = useRef<Marker[]>([]);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    import("maplibre-gl")
      .then((mod) => {
        if (cancelled || !div.current) return;
        lib.current = { Marker: mod.default.Marker, LngLatBounds: mod.default.LngLatBounds };
        const m = new mod.default.Map({ container: div.current, style: preferredStyleUrl(), center: FALLBACK.center, zoom: FALLBACK.zoom, attributionControl: { compact: true }, cooperativeGestures: true });
        m.getCanvas().setAttribute("aria-label", "Small map of active loads. Open the loads map for the full list.");
        m.addControl(new mod.default.NavigationControl({ showCompass: false }), "top-right");
        m.on("error", () => !m.isStyleLoaded() && setFailed(true));
        m.on("load", () => setReady(true));
        map.current = m;
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      markers.current.forEach((x) => x.remove());
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    const ml = lib.current;
    if (!ready || !m || !ml) return;
    markers.current.forEach((x) => x.remove());
    const withPos = rows.filter((r) => r.l.lastPosition);
    markers.current = withPos.map(({ l, look }) => new ml.Marker({ element: markerEl(l, look), anchor: "bottom" }).setLngLat([l.lastPosition!.longitude, l.lastPosition!.latitude]).addTo(m));
    if (!fitted.current && withPos.length > 0) {
      fitted.current = true;
      const b = new ml.LngLatBounds();
      mainCluster(withPos.map(({ l }) => [l.lastPosition!.longitude, l.lastPosition!.latitude] as [number, number])).forEach((p) => b.extend(p));
      m.fitBounds(b, { padding: { top: 70, bottom: 30, left: 60, right: 60 }, maxZoom: 10, duration: 0 });
    }
  }, [rows, ready]);

  return (
    <>
      <div ref={div} className="h-full w-full" />
      {failed && (
        <div className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-muted-foreground">
          <p className="m-0">
            The map could not load right now. <Link href="/loads">See loads as a list</Link>.
          </p>
        </div>
      )}
    </>
  );
}
