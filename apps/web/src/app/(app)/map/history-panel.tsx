"use client";
/**
 * Trip history and replay for one vehicle: the last 24 hours by default, summary tiles,
 * one-shot replay of the whole window on a coloured timeline (driving / idling / stopped),
 * and a list of every trip and stop. Points are fetched in pages of 5,000. A window with more
 * than MAX_HISTORY_POINTS comes back as an overview track from the server (real points only,
 * keeping every ignition/motion change and reporting gap), with distance and top speed worked
 * out from all points, so a week or a month always shows from start to end.
 */
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import maplibregl from "maplibre-gl";
import { CalendarDays, ChevronLeft, ChevronRight, CircleStop, Clock, Gauge, History, Lock, Pause, Pencil, Play, Route, Timer, X } from "lucide-react";
import { usePlan } from "@/components/app/plan/plan-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDays, toWallTime, wallTimeToUtc } from "@rio-gps/core/timezones";
import { DateRangeCalendar, daySpan, shortDay, type DayRange } from "@/components/app/date-range-calendar";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { LocationPoint } from "@/lib/locations";
import { placeText, useAddressState } from "@/lib/use-address";
import { cn } from "@/lib/cn";
import { indexAtTime, quickRange, timeline, trackStats, type TimelineEvent } from "./fleet-model";

export const MAX_HISTORY_POINTS = 20_000;
type Range = "24h" | "today" | "yesterday" | "7d" | "day" | "custom";
const SPEEDS = [10, 60, 300] as const;
const KIND = {
  trip: { color: "#16a34a", label: "Driving", icon: Route },
  idle: { color: "#ea580c", label: "Idling", icon: Timer },
  stop: { color: "#dc2626", label: "Stopped", icon: CircleStop }
} as const;

function hm(ms: number) {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m} min`;
}

/** One row of the timeline: start time, coloured dot on the line, what happened and where. */
function EventRow({ e, last, active, onPick }: { e: TimelineEvent; last: boolean; active: boolean; onPick: () => void }) {
  const u = useUnits();
  const t = useTime();
  const a = useAddressState(e.lat, e.lon, false);
  const k = KIND[e.kind];
  const Icon = k.icon;
  const title = e.kind === "trip" ? `Trip ${e.n}` : e.kind === "idle" ? "Idling" : e.endMs - e.startMs >= 4 * 3_600_000 ? "Parked" : "Stopped";
  const place = placeText(a, e.lat, e.lon);
  return (
    <li className={cn("grid grid-cols-[60px_24px_minmax(0,1fr)] gap-2 rounded-xl px-1", active && "bg-primary-soft shadow-[inset_0_0_0_1.5px_var(--color-primary)]")}>
      <span className="pt-2 text-right text-[11.5px] leading-tight tabular-nums text-muted-foreground">
        {t.time(new Date(e.startMs).toISOString())}
        <span className="block text-[10px]">{t.date(new Date(e.startMs).toISOString()).replace(/, \d{4}$/, "")}</span>
      </span>
      <span className="flex flex-col items-center">
        <span className="mt-1.5 grid size-6 shrink-0 place-items-center rounded-full text-white" style={{ background: k.color }}>
          <Icon className="size-3" aria-hidden="true" />
        </span>
        {!last && <span className="w-0.5 flex-1 bg-border" />}
      </span>
      <button type="button" onClick={onPick} className="min-w-0 cursor-pointer border-0 bg-transparent py-1.5 pr-1 text-left">
        <span className="flex items-baseline justify-between gap-2">
          <b className="truncate text-[13px] text-foreground">{title}</b>
          <span className="shrink-0 text-xs font-bold" style={{ color: k.color }}>
            {hm(e.endMs - e.startMs)}
          </span>
        </span>
        <span className="block truncate text-xs text-foreground/75" title={a.address?.label ?? place}>
          {e.kind === "trip" ? `to ${place}` : place}
        </span>
        <span className="block text-[11px] tabular-nums text-muted-foreground">
          until {t.time(new Date(e.endMs).toISOString())}
          {e.kind === "trip" && ` · ${u.fmtDist(e.distanceM / 1000, 0)} · max ${u.fmtSpeed(e.maxSpeedKph)}`}
        </span>
      </button>
    </li>
  );
}

export function HistoryPanel({
  map,
  deviceId,
  deviceName,
  initial,
  onClose,
  variant = "panel",
  mapSlot,
  vehiclePicker,
  redrawKey = 0,
  driverId
}: {
  /** A12C: follow this driver across the trucks they drove (deviceId is then just a key). */
  driverId?: string;
  /** Page variant: changes when the map's track layers are (re)created; the track is redrawn. */
  redrawKey?: number;
  map: MlMap | null;
  deviceId: string;
  deviceName: string;
  /** Deep link (from reports, vehicle pages): load this window immediately. */
  initial?: { from: string; to: string } | null;
  onClose: () => void;
  /** panel: beside the live map. page: the Trip history page (A12), map in the middle. */
  variant?: "panel" | "page";
  /** Page variant: the map element, placed by this layout. */
  mapSlot?: React.ReactNode;
  /** Page variant: the vehicle chooser in the toolbar. */
  vehiclePicker?: React.ReactNode;
}) {
  const u = useUnits();
  const t = useTime();
  const tz = t.timeZone;
  // datetime-local inputs hold wall-clock time in the viewer's effective zone (not the device's).
  const localInput = (d: Date) => toWallTime(d, tz);
  const [range, setRange] = useState<Range>(initial ? "custom" : "24h");
  const [from, setFrom] = useState(() => localInput(initial ? new Date(initial.from) : quickRange("24h", tz).from));
  const [to, setTo] = useState(() => (initial ? localInput(new Date(initial.to)) : ""));
  const [track, setTrack] = useState<LocationPoint[]>([]);
  const [window_, setWindow] = useState<{ start: number; end: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(60);
  const times = useMemo(() => track.map((p) => Date.parse(p.recordedAt)), [track]);
  const stats = useMemo(() => trackStats(track), [track]);
  const [overview, setOverview] = useState<{ totalPoints: number; distanceKm: number; maxSpeedKph: number } | null>(null);
  // On an overview track, distance and top speed come from every point (server); the replay
  // counter is scaled to match so "x of y" ends exactly at the total.
  const km = overview ? overview.distanceKm : stats.km;
  const maxKph = overview ? Math.max(overview.maxSpeedKph, stats.maxKph) : stats.maxKph;
  const kmScale = overview && stats.km > 0 ? overview.distanceKm / stats.km : 1;
  const events = useMemo(() => timeline(track), [track]);
  const totals = useMemo(() => {
    const sum = (k: TimelineEvent["kind"]) => events.filter((e) => e.kind === k).reduce((a, e) => a + (e.endMs - e.startMs), 0);
    // Idling counts engine-on time standing still, inside trips too (the same rule as reports).
    const idle = events.reduce((a, e) => a + e.idleS * 1000, 0);
    return { driving: sum("trip") - events.filter((e) => e.kind === "trip").reduce((a, e) => a + e.idleS * 1000, 0), idle, stopped: sum("stop"), trips: events.filter((e) => e.kind === "trip").length };
  }, [events]);

  // The parent removes the map before this panel's cleanup runs (React unmounts parents
  // first), so every map call is gated on the map still existing.
  const alive = useRef(false);
  useEffect(() => {
    if (!map) return;
    alive.current = true;
    const onRemove = () => {
      alive.current = false;
    };
    map.on("remove", onRemove);
    return () => {
      map.off("remove", onRemove);
    };
  }, [map]);
  // A map whose style isn't there (still loading, or removed when the vehicle or driver changes)
  // throws on getSource ("reading 'getSource'"): such calls are skipped, never crash the page.
  const usable = useCallback(() => !!map && alive.current && !!(map as unknown as { style?: unknown }).style, [map]);
  const source = useCallback(
    (id: string) => {
      if (!usable()) return undefined;
      try {
        return map!.getSource(id) as GeoJSONSource | undefined;
      } catch {
        return undefined;
      }
    },
    [map, usable]
  );

  const draw = useCallback(
    (pts: LocationPoint[], evs: TimelineEvent[]) => {
      source("track")?.setData({
        type: "FeatureCollection",
        features: pts.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts.map((p) => [p.longitude, p.latitude]) } }] : []
      });
      source("track-done")?.setData({ type: "FeatureCollection", features: [] });
      source("track-stops")?.setData({
        type: "FeatureCollection",
        features: evs.filter((e) => e.kind !== "trip").map((e) => ({ type: "Feature", properties: { color: KIND[e.kind].color }, geometry: { type: "Point", coordinates: [e.lon, e.lat] } }))
      });
      if (map && usable() && pts.length > 0) {
        const b = new maplibregl.LngLatBounds();
        pts.forEach((p) => b.extend([p.longitude, p.latitude]));
        map.fitBounds(b, { padding: 60, maxZoom: 16, duration: 600 });
      }
    },
    [map, source, usable]
  );

  const drawCursor = useCallback(
    (p: LocationPoint | undefined) => {
      source("track-pos")?.setData({
        type: "FeatureCollection",
        features: p ? [{ type: "Feature", properties: { heading: p.headingDeg ?? 0 }, geometry: { type: "Point", coordinates: [p.longitude, p.latitude] } }] : []
      });
    },
    [source]
  );

  // The driven part of the track, redrawn at most 4 times a second during replay.
  const doneAt = useRef(0);
  const drawDone = useCallback(
    (i: number, force = false) => {
      const nowMs = performance.now();
      if (!force && nowMs - doneAt.current < 250) return;
      doneAt.current = nowMs;
      source("track-done")?.setData({
        type: "FeatureCollection",
        features: i > 0 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: track.slice(0, i + 1).map((p) => [p.longitude, p.latitude]) } }] : []
      });
    },
    [source, track]
  );

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    setPlaying(false);
    setOverview(null);
    try {
      const fromUtc = wallTimeToUtc(from, tz);
      const toUtc = to ? wallTimeToUtc(to, tz) : new Date();
      const pts: LocationPoint[] = [];
      let next: string | null = null;
      do {
        const qs = new URLSearchParams({ ...(driverId ? { driverId } : { deviceId }), from: fromUtc.toISOString(), limit: "5000", detail: "auto" });
        if (to) qs.set("to", toUtc.toISOString());
        if (next) qs.set("cursor", next);
        const r = await fetch(`/api/locations/history?${qs}`, { cache: "no-store" });
        if (r.status === 401) {
          window.location.assign("/login?next=/map");
          return;
        }
        const body = await r.json();
        if (!r.ok) throw new Error(body?.error?.message ?? `Request failed (${r.status})`);
        pts.push(...body.points);
        next = body.nextCursor;
        if (body.overview) setOverview(body.overview);
        setLimitedFrom(body.limitedFrom ?? null);
      } while (next && pts.length < MAX_HISTORY_POINTS);
      setTrack(pts);
      setWindow({ start: fromUtc.getTime(), end: toUtc.getTime() });
      setCursor(0);
      draw(pts, timeline(pts));
      drawCursor(pts[0]);
      if (!pts.length) setError("No GPS points in this time range.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load history");
    } finally {
      setBusy(false);
    }
  }, [deviceId, from, to, tz, draw, drawCursor]);

  const clear = useCallback(() => {
    setPlaying(false);
    setTrack([]);
    draw([], []);
    drawCursor(undefined);
  }, [draw, drawCursor]);

  // Clear the drawn track when the panel closes or the vehicle changes.
  useEffect(() => clear, [deviceId, clear]);

  // Opening (and every quick range): load right away, no extra click.
  const [loadKey, setLoadKey] = useState(0);
  useEffect(() => {
    if (map) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, loadKey]);

  // Playback clock: advances recorded time at `speed`× real time; skips the parked hours
  // between points so the whole window plays in one go.
  useEffect(() => {
    if (!playing || times.length < 2) return;
    let raf = 0;
    let last = performance.now();
    let sim = times[cursor] ?? times[0]!;
    const tick = (now: number) => {
      sim += (now - last) * speed;
      last = now;
      let i = indexAtTime(times, sim);
      // A long gap (parked) is jumped over rather than waited through.
      const nextT = times[i + 1];
      if (nextT !== undefined && nextT - sim > 10 * 60_000 * (speed / 60)) {
        sim = nextT;
        i += 1;
      }
      setCursor(i);
      if (i >= times.length - 1) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, times]);

  useEffect(() => {
    if (!redrawKey || !track.length) return;
    draw(track, events);
    drawCursor(track[cursor]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redrawKey]);

  useEffect(() => {
    if (!track.length) return;
    drawCursor(track[cursor]);
    drawDone(cursor, !playing);
  }, [cursor, track, drawCursor, drawDone, playing]);

  const [editing, setEditing] = useState(false);
  const [limitedFrom, setLimitedFrom] = useState<string | null>(null);
  const { plan, requestUpgrade } = usePlan();
  const todayKey = toWallTime(new Date(), tz).slice(0, 10);
  const pickRange = (r: Range) => {
    if (r === "custom") {
      setRange("custom");
      setEditing(true);
      return;
    }
    setEditing(false);
    setRange(r);
    const q = quickRange(r as "24h" | "today" | "yesterday" | "7d", tz);
    setFrom(localInput(q.from));
    setTo(q.to ? localInput(q.to) : "");
    setLoadKey((k) => k + 1);
  };
  /** One whole day (today runs until now). */
  const showDay = (day: string) => {
    if (day >= todayKey) return pickRange("today");
    if (day === addDays(todayKey, -1)) return pickRange("yesterday");
    setEditing(false);
    setRange("day");
    setFrom(`${day}T00:00`);
    setTo(`${addDays(day, 1)}T00:00`);
    setLoadKey((k) => k + 1);
  };
  const applyCustom = (r: DayRange) => {
    setEditing(false);
    setRange("custom");
    setFrom(`${r.startDay}T${r.startTime}`);
    const end = `${r.endDay}T${r.endTime === "23:59" ? "23:59" : r.endTime}`;
    // An end at or after now means "until now" (keeps following new points).
    setTo(wallTimeToUtc(end, tz).getTime() >= Date.now() ? "" : end);
    setLoadKey((k) => k + 1);
  };
  const shownDay = from.slice(0, 10);
  const steppable = range === "today" || range === "yesterday" || range === "day";
  const rangeTitle =
    range === "24h" ? "Last 24 hours" : range === "7d" ? "Last 7 days" : range === "today" ? `Today, ${shortDay(todayKey)}` : range === "yesterday" ? `Yesterday, ${shortDay(shownDay)}` : range === "day" ? t.day(shownDay) : window_ ? `${t.dateTime(new Date(window_.start).toISOString())} → ${to ? t.dateTime(new Date(window_.end).toISOString()) : "now"}` : "";
  const rangeSub =
    range === "yesterday" || range === "day"
      ? "Full day"
      : range === "today"
        ? `${t.time(wallTimeToUtc(from, tz).toISOString())} → now`
        : range === "custom"
          ? (() => {
              const n = daySpan(from.slice(0, 10), (to || toWallTime(new Date(), tz)).slice(0, 10));
              return `${n} day${n === 1 ? "" : "s"}${to ? "" : " · until now"}`;
            })()
          : window_
            ? `${t.dateTime(new Date(window_.start).toISOString())} → now`
            : "";
  const calendarValue: DayRange = {
    startDay: from.slice(0, 10),
    endDay: (to || toWallTime(new Date(), tz)).slice(0, 10),
    startTime: range === "custom" ? from.slice(11, 16) : "00:00",
    endTime: range === "custom" && to ? to.slice(11, 16) : "23:59"
  };

  const p = track[cursor];
  const span = window_ ? Math.max(1, window_.end - window_.start) : 1;
  const pct = (ms: number) => (window_ ? Math.min(100, Math.max(0, ((ms - window_.start) / span) * 100)) : 0);
  const ticks = window_ ? [0.25, 0.5, 0.75].map((f) => window_.start + f * span) : [];
  const activeEvent = events.findIndex((e) => cursor >= e.from && cursor <= e.to);

  if (variant === "page") {
    return (
      <TripHistoryPage
        {...{ u, t, range, pickRange, editing, setEditing, calendarValue, todayKey, busy, applyCustom, window_, rangeTitle, rangeSub, steppable, showDay, shownDay, limitedFrom, plan, requestUpgrade, overview, error, track, km, maxKph, totals, events, playing, setPlaying, cursor, setCursor, speed, setSpeed, pct, ticks, to, stats, kmScale, activeEvent, mapSlot, vehiclePicker, deviceName }}
        focusEvent={(e: TimelineEvent) => {
          setPlaying(false);
          setCursor(e.from);
          if (map && usable()) {
            const pts = track.slice(e.from, e.to + 1);
            if (pts.length > 1) {
              const b = new maplibregl.LngLatBounds();
              pts.forEach((x) => b.extend([x.longitude, x.latitude]));
              map.fitBounds(b, { padding: { top: 70, bottom: 110, left: 50, right: 360 }, maxZoom: 15, duration: 600 });
            } else map.easeTo({ center: [e.lon, e.lat], zoom: Math.max(map.getZoom(), 12), duration: 500 });
          }
        }}
        fitAll={() => {
          if (map && usable() && track.length > 0) {
            const b = new maplibregl.LngLatBounds();
            track.forEach((x) => b.extend([x.longitude, x.latitude]));
            map.fitBounds(b, { padding: 60, maxZoom: 16, duration: 600 });
          }
        }}
      />
    );
  }

  return (
    <section aria-label={`Trip history for ${deviceName}`} className="flex flex-col gap-3 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="m-0 flex items-center gap-1.5 text-sm font-bold text-primary">
            <History className="size-4" aria-hidden="true" /> Trip history
          </h2>
          <p className="m-0 truncate text-[13px] text-muted-foreground">{deviceName}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close trip history" onClick={onClose}>
          <X />
        </Button>
      </div>

      <div role="radiogroup" aria-label="Time range" className="grid grid-cols-5 gap-0.5 rounded-lg bg-muted p-0.5">
        {(
          [
            ["24h", "24 h"],
            ["today", "Today"],
            ["yesterday", "Yesterday"],
            ["7d", "7 days"],
            ["custom", "Custom"]
          ] as [Range, string][]
        ).map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={range === v}
            onClick={() => pickRange(v)}
            className={cn("h-7 cursor-pointer rounded-md border-0 px-0.5 text-xs font-semibold", range === v ? "bg-background text-primary shadow-card" : "bg-transparent text-muted-foreground hover:text-foreground")}
          >
            {l}
          </button>
        ))}
      </div>

      {editing ? (
        <DateRangeCalendar
          key={`${from}|${to}`}
          value={calendarValue}
          today={todayKey}
          busy={busy}
          onApply={applyCustom}
          onCancel={range === "custom" && window_ ? () => setEditing(false) : () => pickRange("24h")}
        />
      ) : (
        <div className="flex items-center gap-2 rounded-xl bg-muted/60 p-1.5 shadow-[inset_0_0_0_1px_var(--color-border)]">
          {steppable ? (
            <Button variant="secondary" size="icon-sm" className="bg-background" aria-label="Previous day" onClick={() => showDay(addDays(range === "today" ? todayKey : shownDay, -1))}>
              <ChevronLeft />
            </Button>
          ) : (
            <Button variant="secondary" size="icon-sm" className="bg-background" aria-label="Pick dates" onClick={() => pickRange("custom")}>
              <CalendarDays />
            </Button>
          )}
          <div className="min-w-0 flex-1 text-center">
            <div className="text-[13.5px] font-bold leading-tight tabular-nums text-foreground">{rangeTitle}</div>
            <div className="truncate text-[11.5px] tabular-nums text-muted-foreground">
              {rangeSub}
              {rangeSub ? " · " : ""}times in {t.abbr()}
            </div>
          </div>
          {steppable ? (
            <Button variant="secondary" size="icon-sm" className="bg-background" aria-label="Next day" disabled={range === "today"} onClick={() => showDay(addDays(shownDay, 1))}>
              <ChevronRight />
            </Button>
          ) : range === "custom" ? (
            <Button variant="secondary" size="sm" className="bg-background text-primary" onClick={() => setEditing(true)}>
              <Pencil /> Change
            </Button>
          ) : (
            <span className="w-8" />
          )}
        </div>
      )}
      {limitedFrom && (
        <div className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="flex-1">
            {plan?.planName ?? "Your plan"} shows {plan?.limits.historyDays && plan.limits.historyDays > 1 ? `the last ${plan.limits.historyDays} days` : "today only"}. Earlier trips come with a paid plan.
          </span>
          <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-bold text-primary" onClick={() => requestUpgrade(["trip_history"])}>
            Upgrade
          </button>
        </div>
      )}

      {overview && (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-primary/25 bg-primary-soft px-3 py-2 text-xs">
          <Route className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="flex-1">
            <b>Long range: simplified line.</b> Showing {track.length.toLocaleString("en-US")} of {overview.totalPoints.toLocaleString("en-US")} GPS points. Trips, stops, distance and top speed still use every point. Pick one day to see every point.
          </span>
        </div>
      )}

      {error && <Alert tone="warning">{error}</Alert>}

      {busy && !track.length ? (
        <div className="grid gap-2" aria-busy="true" aria-label="Loading trips">
          <Skeleton className="h-24" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        track.length > 1 && (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ["Distance", u.fmtDist(km, 0), Route, "#1d4ed8"],
                  ["Driving", hm(totals.driving), Clock, "#16a34a"],
                  ["Idling", hm(totals.idle), Timer, "#ea580c"],
                  ["Stopped", hm(totals.stopped), CircleStop, "#dc2626"],
                  ["Trips", String(totals.trips), History, "#6d28d9"],
                  ["Top speed", u.fmtSpeed(maxKph), Gauge, "#b91c1c"]
                ] as const
              ).map(([l, v, Icon, c]) => (
                <div key={l} className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5" style={{ background: `linear-gradient(120deg, var(--color-background) 40%, color-mix(in srgb, ${c} 13%, var(--color-background)))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${c} 24%, transparent)` }}>
                  <span className="grid size-6 shrink-0 place-items-center rounded-md text-white" style={{ background: c }}>
                    <Icon className="size-3" aria-hidden="true" />
                  </span>
                  <span className="grid min-w-0 leading-tight">
                    <b className="truncate text-[13px] tabular-nums">{v}</b>
                    <span className="text-[10.5px] text-muted-foreground">{l}</span>
                  </span>
                </div>
              ))}
            </div>

            {/* Player: one row, the whole window on a coloured bar. */}
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1 rounded-xl border border-border bg-background px-2.5 pb-2 pt-7 shadow-card">
              <button
                type="button"
                aria-label={playing ? "Pause replay" : "Play the whole window"}
                onClick={() => {
                  if (!playing && cursor >= track.length - 1) setCursor(0);
                  setPlaying((v) => !v);
                }}
                className="row-span-2 grid size-10 cursor-pointer place-items-center rounded-full border-0 bg-gradient-to-br from-[#1849c6] to-[#0a2463] text-white shadow-[0_6px_14px_-6px_#0a2463]"
              >
                {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="ml-0.5 size-4" aria-hidden="true" />}
              </button>
              <div className="relative h-3">
                <div className="absolute inset-0 overflow-hidden rounded-full bg-muted">
                  {events.map((e, i) => (
                    <i key={i} className="absolute inset-y-0" style={{ left: `${pct(e.startMs)}%`, width: `${Math.max(0.4, pct(e.endMs) - pct(e.startMs))}%`, background: KIND[e.kind].color, opacity: e.kind === "stop" ? 0.55 : 0.95 }} />
                  ))}
                </div>
                {p && (
                  <span className="pointer-events-none absolute top-1/2 z-[1] -translate-x-1/2 -translate-y-1/2" style={{ left: `${pct(Date.parse(p.recordedAt))}%` }}>
                    <span className="block size-4 rounded-full border-[3px] border-primary bg-background shadow" />
                    <span className="absolute bottom-[calc(100%+6px)] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-primary-foreground">
                      {t.time(p.recordedAt)} · {u.fmtSpeed(p.speedKph)}
                    </span>
                  </span>
                )}
                <input
                  type="range"
                  className="absolute inset-0 z-[2] h-full w-full cursor-pointer opacity-0"
                  min={0}
                  max={track.length - 1}
                  value={cursor}
                  onChange={(e) => {
                    setPlaying(false);
                    setCursor(Number(e.target.value));
                  }}
                  aria-label="Replay position"
                  aria-valuetext={p ? `${t.dateTimeSec(p.recordedAt)}, ${u.fmtSpeed(p.speedKph)}` : undefined}
                />
              </div>
              <div className="relative h-3.5 text-[10px] text-muted-foreground">
                {ticks.map((ms, i) => (
                  <span key={i} className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums" style={{ left: `${pct(ms)}%` }}>
                    {t.time(new Date(ms).toISOString())}
                  </span>
                ))}
                <span className="absolute right-0 font-bold text-foreground">{to ? t.time(new Date(window_!.end).toISOString()) : "Now"}</span>
              </div>
              <div className="col-span-2 mt-1 flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {u.fmtDist((stats.cumKm[cursor] ?? 0) * kmScale, 0)} of {u.fmtDist(km, 0)}
                </span>
                <div role="radiogroup" aria-label="Replay speed" className="ml-auto flex gap-0.5 rounded-md bg-muted p-0.5">
                  {SPEEDS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={speed === s}
                      onClick={() => setSpeed(s)}
                      className={cn("h-6 cursor-pointer rounded border-0 px-2 text-[11px] font-bold", speed === s ? "bg-background text-primary shadow-card" : "bg-transparent text-muted-foreground")}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Trips and stops */}
            <section aria-labelledby="trip-list">
              <h3 id="trip-list" className="m-0 mb-1 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                Trips and stops
                <span className="font-semibold normal-case tracking-normal">
                  {totals.trips} trip{totals.trips === 1 ? "" : "s"} · {events.length - totals.trips} stop{events.length - totals.trips === 1 ? "" : "s"}
                </span>
              </h3>
              <ol className="m-0 grid list-none p-0">
                {events.map((e, i) => (
                  <EventRow
                    key={`${e.kind}-${e.startMs}`}
                    e={e}
                    last={i === events.length - 1}
                    active={i === activeEvent}
                    onPick={() => {
                      setPlaying(false);
                      setCursor(e.from);
                      if (map && usable()) map.easeTo({ center: [e.lon, e.lat], zoom: Math.max(map.getZoom(), 12), duration: 500 });
                    }}
                  />
                ))}
              </ol>
              <p className="m-0 mt-1 text-[11px] text-muted-foreground">
                {track.length.toLocaleString("en-US")} GPS points
                {overview ? ` shown of ${overview.totalPoints.toLocaleString("en-US")}` : track.length >= MAX_HISTORY_POINTS ? " · pick a shorter range to see everything" : ""}
              </p>
            </section>
          </>
        )
      )}
    </section>
  );
}


// ---------- Trip history page (A12, A12B, A12C) ----------

/* eslint-disable @typescript-eslint/no-explicit-any */
type PageProps = Record<string, any> & { focusEvent: (e: TimelineEvent) => void; fitAll: () => void };

/** Long windows read better by day (A12B): one card per day with distance, trips and driving. */
function byDay(events: TimelineEvent[], dayOf: (ms: number) => string) {
  const days = new Map<string, { day: string; km: number; trips: number; drivingMs: number; stops: number; events: TimelineEvent[] }>();
  for (const e of events) {
    const k = dayOf(e.startMs);
    const d = days.get(k) ?? { day: k, km: 0, trips: 0, drivingMs: 0, stops: 0, events: [] };
    d.events.push(e);
    if (e.kind === "trip") {
      d.trips++;
      d.km += e.distanceM / 1000;
      d.drivingMs += e.endMs - e.startMs - e.idleS * 1000;
    } else d.stops++;
    days.set(k, d);
  }
  return [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
}

function TripHistoryPage(P: PageProps) {
  const { u, t } = P;
  const [openTrip, setOpenTrip] = useState<number | null>(null);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const events: TimelineEvent[] = P.events;
  const track: LocationPoint[] = P.track;
  const p = track[P.cursor];
  const multiDay = P.window_ && P.window_.end - P.window_.start > 36 * 3_600_000;
  const days = useMemo(() => (multiDay ? byDay(events, (ms) => toWallTime(new Date(ms), t.timeZone).slice(0, 10)) : []), [events, multiDay, t.timeZone]);
  const maxDayKm = Math.max(1, ...days.map((d) => d.km));
  const trip = openTrip !== null ? events[openTrip] : null;
  const tiles = [
    ["Distance", u.fmtDist(P.km, 0), Route, "#1d4ed8"],
    ["Driving", hm(P.totals.driving), Clock, "#16a34a"],
    ["Idling", hm(P.totals.idle), Timer, "#ea580c"],
    ["Stopped", hm(P.totals.stopped), CircleStop, "#dc2626"],
    ["Trips", String(P.totals.trips), History, "#6d28d9"],
    ["Top speed", u.fmtSpeed(P.maxKph), Gauge, "#b91c1c"]
  ] as const;
  const pick = (i: number) => {
    setOpenTrip(events[i]!.kind === "trip" ? i : null);
    P.focusEvent(events[i]!);
  };

  return (
    <div className="grid gap-3">
      {/* Toolbar: vehicle, range, the window in words. */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-background p-2.5 shadow-card">
        {P.vehiclePicker}
        <div role="radiogroup" aria-label="Time range" className="flex gap-0.5 rounded-lg bg-muted p-0.5">
          {(
            [
              ["24h", "Last 24 hours"],
              ["today", "Today"],
              ["yesterday", "Yesterday"],
              ["7d", "Last 7 days"],
              ["custom", "Custom"]
            ] as [Range, string][]
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={P.range === v || (v === "custom" && P.range === "day")}
              onClick={() => {
                setOpenTrip(null);
                setOpenDay(null);
                P.pickRange(v);
              }}
              className={cn("inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border-0 px-3 text-[13px] font-semibold", P.range === v || (v === "custom" && P.range === "day") ? "bg-background text-primary shadow-card" : "bg-transparent text-muted-foreground hover:text-foreground")}
            >
              {v === "custom" && <CalendarDays className="size-3.5" aria-hidden="true" />}
              {l}
            </button>
          ))}
        </div>
        {P.steppable && (
          <span className="flex items-center gap-1">
            <Button variant="secondary" size="icon-sm" aria-label="Previous day" onClick={() => P.showDay(addDays(P.range === "today" ? P.todayKey : P.shownDay, -1))}>
              <ChevronLeft />
            </Button>
            <Button variant="secondary" size="icon-sm" aria-label="Next day" disabled={P.range === "today"} onClick={() => P.showDay(addDays(P.shownDay, 1))}>
              <ChevronRight />
            </Button>
          </span>
        )}
        <span className="min-w-0 text-[13px] tabular-nums text-muted-foreground">
          <b className="text-foreground">{P.rangeTitle}</b>
          {P.rangeSub ? ` · ${P.rangeSub}` : ""}
        </span>
        <span className="ml-auto inline-flex h-7 items-center gap-1 rounded-full border border-border bg-muted/50 px-2.5 text-xs font-semibold text-muted-foreground">
          <Clock className="size-3.5" aria-hidden="true" /> Times in {t.abbr()}
        </span>
      </div>
      {P.editing && (
        <div className="max-w-md rounded-2xl border border-border bg-background p-3 shadow-pop">
          <DateRangeCalendar key={`${P.calendarValue.startDay}|${P.calendarValue.endDay}`} value={P.calendarValue} today={P.todayKey} busy={P.busy} onApply={P.applyCustom} onCancel={P.range === "custom" && P.window_ ? () => P.setEditing(false) : () => P.pickRange("24h")} />
        </div>
      )}
      {P.limitedFrom && (
        <div className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <Lock className="size-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">
            {P.plan?.planName ?? "Your plan"} shows {P.plan?.limits.historyDays && P.plan.limits.historyDays > 1 ? `the last ${P.plan.limits.historyDays} days` : "today only"}. Earlier trips come with a paid plan.
          </span>
          <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-bold text-primary" onClick={() => P.requestUpgrade(["trip_history"])}>
            Upgrade
          </button>
        </div>
      )}
      {P.error && <Alert tone="warning">{P.error}</Alert>}

      {/* Six tiles */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {tiles.map(([l, v, Icon, c]) => (
          <div key={l} className="flex min-w-0 items-center gap-2.5 rounded-xl px-3 py-1.5" style={{ background: `linear-gradient(120deg, var(--color-background) 40%, color-mix(in srgb, ${c} 12%, var(--color-background)))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${c} 22%, transparent)` }}>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg text-white" style={{ background: c }}>
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="grid min-w-0 leading-tight">
              <b className="truncate text-[17px] tabular-nums">{P.busy && !track.length ? "…" : v}</b>
              <span className="text-xs text-muted-foreground">{l}</span>
            </span>
          </div>
        ))}
      </div>

      {/* Map and list fill the rest of the screen, so the player never needs a scroll. */}
      <div className="grid gap-3 lg:h-[max(340px,calc(100dvh-380px))] lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Map card with legend and the player */}
        <div className="relative h-[460px] min-w-0 lg:h-full overflow-hidden rounded-2xl border border-border bg-[#eef2f7] shadow-card dark:bg-muted">
          <div className="absolute inset-0">{P.mapSlot}</div>
          <div className="pointer-events-none absolute left-3 top-3 z-[1] flex flex-wrap gap-1.5">
            {[
              ["Driven", "#16a34a", "line"],
              ["Still to play", "#2f5bea", "line"],
              ["Stops", "#dc2626", "dot"]
            ].map(([l, c, k]) => (
              <span key={l} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-background/95 px-2.5 text-xs font-semibold shadow-card">
                <i className={k === "line" ? "h-[3px] w-4 rounded" : "size-2.5 rounded-full"} style={{ background: c }} />
                {l}
              </span>
            ))}
            <button type="button" onClick={P.fitAll} className="pointer-events-auto inline-flex h-7 cursor-pointer items-center rounded-full border-0 bg-background/95 px-2.5 text-xs font-semibold text-primary shadow-card hover:bg-background">
              Fit all
            </button>
            {P.overview && <span className="inline-flex h-7 items-center rounded-full bg-primary-soft px-2.5 text-xs font-semibold text-primary shadow-card">Simplified line · {track.length.toLocaleString("en-US")} of {P.overview.totalPoints.toLocaleString("en-US")} points</span>}
          </div>

          {trip && (
            <div className="absolute right-3 top-14 z-[2] w-[320px] animate-in rounded-2xl border border-border bg-background shadow-pop slide-in-from-right-4">
              <div className="flex items-start gap-2.5 border-b border-border px-4 py-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#1d4ed8] text-xs font-bold text-white">{trip.n}</span>
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-[15px] font-bold text-[#0a2463] dark:text-foreground">
                    Trip {trip.n} · {t.time(new Date(trip.startMs).toISOString())}–{t.time(new Date(trip.endMs).toISOString())}
                  </p>
                  <TripPlaces track={track} e={trip} />
                </div>
                <button type="button" aria-label="Close trip" onClick={() => setOpenTrip(null)} className="grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent hover:bg-muted">
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 p-3">
                {[
                  ["Distance", u.fmtDist(trip.distanceM / 1000, 0)],
                  ["Driving", hm(trip.endMs - trip.startMs - trip.idleS * 1000)],
                  ["Top speed", u.fmtSpeed(trip.maxSpeedKph)]
                ].map(([l, v]) => (
                  <div key={l} className="rounded-lg border border-border px-2 py-1.5">
                    <p className="m-0 text-[11px] text-muted-foreground">{l}</p>
                    <p className="m-0 text-sm font-bold tabular-nums">{v}</p>
                  </div>
                ))}
              </div>
              {trip.idleS > 60 && <p className="m-0 px-4 pb-2 text-xs text-warning">Idled {hm(trip.idleS * 1000)} during this trip.</p>}
              <div className="flex gap-2 px-3 pb-3">
                <Button
                  className="flex-1"
                  onClick={() => {
                    P.setCursor(trip.from);
                    P.setPlaying(true);
                  }}
                >
                  <Play /> Replay trip
                </Button>
              </div>
            </div>
          )}
          {track.length > 1 && (
            <div className="absolute inset-x-3 bottom-3 z-[1] grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-border bg-background/95 px-3 pb-2 pt-7 shadow-pop backdrop-blur">
              <button
                type="button"
                aria-label={P.playing ? "Pause replay" : "Play the whole window"}
                onClick={() => {
                  if (!P.playing && P.cursor >= track.length - 1) P.setCursor(0);
                  P.setPlaying((v: boolean) => !v);
                }}
                className="row-span-2 grid size-11 cursor-pointer place-items-center rounded-full border-0 bg-gradient-to-br from-[#1849c6] to-[#0a2463] text-white shadow-[0_6px_14px_-6px_#0a2463]"
              >
                {P.playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="ml-0.5 size-4" aria-hidden="true" />}
              </button>
              <div className="relative h-3">
                <div className="absolute inset-0 overflow-hidden rounded-full bg-muted">
                  {events.map((e, i) => (
                    <i key={i} className="absolute inset-y-0" style={{ left: `${P.pct(e.startMs)}%`, width: `${Math.max(0.4, P.pct(e.endMs) - P.pct(e.startMs))}%`, background: KIND[e.kind].color, opacity: e.kind === "stop" ? 0.55 : 0.95 }} />
                  ))}
                </div>
                {p && (
                  <span className="pointer-events-none absolute top-1/2 z-[1] -translate-x-1/2 -translate-y-1/2" style={{ left: `${P.pct(Date.parse(p.recordedAt))}%` }}>
                    <span className="block size-4 rounded-full border-[3px] border-primary bg-background shadow" />
                    <span className="absolute bottom-[calc(100%+6px)] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-[#0a2463] px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white">
                      {t.time(p.recordedAt)} · {u.fmtSpeed(p.speedKph)}
                    </span>
                  </span>
                )}
                <input
                  type="range"
                  className="absolute inset-0 z-[2] h-full w-full cursor-pointer opacity-0"
                  min={0}
                  max={track.length - 1}
                  value={P.cursor}
                  onChange={(e) => {
                    P.setPlaying(false);
                    P.setCursor(Number(e.target.value));
                  }}
                  aria-label="Replay position"
                  aria-valuetext={p ? `${t.dateTimeSec(p.recordedAt)}, ${u.fmtSpeed(p.speedKph)}` : undefined}
                />
              </div>
              <div role="radiogroup" aria-label="Replay speed" className="row-span-2 flex gap-0.5 rounded-lg bg-muted p-0.5">
                {SPEEDS.map((sp) => (
                  <button key={sp} type="button" role="radio" aria-checked={P.speed === sp} onClick={() => P.setSpeed(sp)} className={cn("h-7 cursor-pointer rounded-md border-0 px-2.5 text-xs font-bold", P.speed === sp ? "bg-background text-primary shadow-card" : "bg-transparent text-muted-foreground")}>
                    {sp}×
                  </button>
                ))}
              </div>
              <div className="relative h-3.5 text-[10.5px] text-muted-foreground">
                {P.ticks.map((ms: number, i: number) => (
                  <span key={i} className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums" style={{ left: `${P.pct(ms)}%` }}>
                    {multiDay ? t.date(new Date(ms).toISOString()).replace(/, \d{4}$/, "") : t.time(new Date(ms).toISOString())}
                  </span>
                ))}
                <span className="absolute right-0 font-bold text-foreground">{P.to ? t.time(new Date(P.window_!.end).toISOString()) : "Now"}</span>
              </div>
            </div>
          )}
          {P.busy && !track.length && <div className="absolute inset-0 z-[1] grid place-items-center bg-background/40 text-sm font-semibold text-muted-foreground">Loading trips…</div>}
        </div>

        {/* Right column: trips and stops, or days for long windows. */}
        <section aria-labelledby="trips-title" className="flex h-[460px] min-w-0 flex-col overflow-hidden lg:h-full rounded-2xl border border-border bg-background shadow-card">
          <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
            <span className="grid size-8 place-items-center rounded-lg bg-[#ede5fd] text-[#5a1fc0] dark:bg-white/10 dark:text-foreground">
              <Route className="size-4" aria-hidden="true" />
            </span>
            <h2 id="trips-title" className="m-0 text-base font-semibold">
              {multiDay ? "By day" : "Trips and stops"}
            </h2>
            <span className="ml-auto text-xs text-muted-foreground">
              {P.totals.trips} trip{P.totals.trips === 1 ? "" : "s"} · {events.length - P.totals.trips} stop{events.length - P.totals.trips === 1 ? "" : "s"}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {P.busy && !track.length ? (
              <div className="grid gap-2 p-1" aria-busy="true">
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
              </div>
            ) : multiDay ? (
              <ul className="m-0 grid list-none gap-2 p-0">
                {days.map((d) => {
                  const open = openDay === d.day;
                  const wd = new Date(`${d.day}T12:00:00Z`);
                  return (
                    <li key={d.day} className={cn("overflow-hidden rounded-xl border", open ? "border-primary shadow-[0_0_0_2px_color-mix(in_srgb,var(--color-primary)_20%,transparent)]" : "border-border")}>
                      <button type="button" onClick={() => setOpenDay(open ? null : d.day)} className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent p-2.5 text-left">
                        <span className={cn("grid w-11 shrink-0 justify-items-center rounded-lg py-1 leading-tight", open ? "bg-[#0a2463] text-white" : "bg-muted")}>
                          <b className="text-base tabular-nums">{d.day.slice(8)}</b>
                          <span className="text-[10px] font-bold uppercase">{wd.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px]">
                            <b className="text-sm">{u.fmtDist(d.km, 0)}</b> <span className="text-muted-foreground">{d.trips} trips · {hm(d.drivingMs)} driving · {d.stops} stops</span>
                          </span>
                          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted">
                            <span className="block h-full rounded-full bg-[linear-gradient(90deg,#16a34a,#1d4ed8)]" style={{ width: `${(d.km / maxDayKm) * 100}%` }} />
                          </span>
                        </span>
                        <span className="shrink-0 text-xs font-semibold text-primary">{open ? "Showing" : "Open"}</span>
                      </button>
                      {open && (
                        <ol className="m-0 grid list-none border-t border-border p-0">
                          {d.events
                            .filter((e) => e.kind === "trip")
                            .map((e) => (
                              <li key={e.startMs}>
                                <button type="button" onClick={() => pick(events.indexOf(e))} className="flex w-full cursor-pointer items-center gap-2.5 border-0 border-b border-border/60 bg-transparent px-3 py-2 text-left last:border-b-0 hover:bg-primary-soft/40">
                                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#16a34a] text-[11px] font-bold text-white">{e.n}</span>
                                  <span className="min-w-0 flex-1 text-xs">
                                    <TripPlaces track={track} e={e} bold />
                                    <span className="text-muted-foreground">
                                      {t.time(new Date(e.startMs).toISOString())} – {t.time(new Date(e.endMs).toISOString())} · max {u.fmtSpeed(e.maxSpeedKph)}
                                    </span>
                                  </span>
                                  <span className="shrink-0 text-right text-xs">
                                    <b className="block tabular-nums">{u.fmtDist(e.distanceM / 1000, 0)}</b>
                                    <span className="text-muted-foreground">{hm(e.endMs - e.startMs)}</span>
                                  </span>
                                </button>
                              </li>
                            ))}
                          <li className="px-3 py-2">
                            <button type="button" onClick={() => P.showDay(d.day)} className="cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-primary hover:underline">
                              See every point for this day →
                            </button>
                          </li>
                        </ol>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : events.length === 0 ? (
              <p className="m-0 p-4 text-center text-sm text-muted-foreground">No trips in this time range.</p>
            ) : (
              <ol className="m-0 grid list-none p-0">
                {events.map((e, i) => (
                  <EventRow key={`${e.kind}-${e.startMs}`} e={e} last={i === events.length - 1} active={i === (!P.playing && openTrip !== null ? openTrip : P.activeEvent)} onPick={() => pick(i)} />
                ))}
              </ol>
            )}
          </div>
          <p className="m-0 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
            {track.length.toLocaleString("en-US")} GPS points{P.overview ? ` shown of ${P.overview.totalPoints.toLocaleString("en-US")}` : ""}
          </p>
        </section>
      </div>
    </div>
  );
}

/** "Brampton Yard → Grimsby, ON" for a trip, from the addresses of its first and last points. */
function TripPlaces({ track, e, bold }: { track: LocationPoint[]; e: TimelineEvent; bold?: boolean }) {
  const a = track[e.from];
  const b = track[e.to];
  const from = useAddressState(a?.latitude ?? null, a?.longitude ?? null, false);
  const to = useAddressState(b?.latitude ?? null, b?.longitude ?? null, false);
  const short = (s: string) => s.split(",").slice(0, 2).join(",");
  const text = `${a ? short(placeText(from, a.latitude, a.longitude)) : "—"} → ${b ? short(placeText(to, b.latitude, b.longitude)) : "—"}`;
  return <span className={cn("block truncate", bold ? "font-semibold text-foreground" : "text-xs text-muted-foreground")} title={text}>{text}</span>;
}
