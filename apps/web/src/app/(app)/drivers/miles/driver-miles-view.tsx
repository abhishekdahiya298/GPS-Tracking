"use client";
/**
 * Drivers → Miles (owner, 2026-12-17): loaded and empty miles per driver, from map distance
 * (packages/core driver-miles.ts). The server does the maths; this page picks the period, shows
 * the table and each driver's legs, and exports a spreadsheet or a PDF.
 */
import { milesValue } from "@rio-gps/core";
import { addDays, dateFormatter, startOfLocalDay } from "@rio-gps/core/timezones";
import { ChevronDown, ChevronRight, FileDown, FileSpreadsheet, Route } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { DateRangeButton } from "@/components/app/date-range-calendar";
import { SegmentedFilter } from "@/components/app/filter-bar";
import { PageHeader } from "@/components/app/page-header";
import { usePlan } from "@/components/app/plan/plan-ui";
import { ProgressBar } from "@/components/app/progress-bar";
import { EmptyState } from "@/components/app/states";
import { useTime } from "@/components/app/time-context";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { busyStart } from "@/lib/busy";
import { cn } from "@/lib/cn";
import type { DriverMilesReport, DriverMilesRow } from "@/lib/driver-miles";

type Preset = "month" | "last_month" | "30d" | "custom";

function presetDays(p: Exclude<Preset, "custom">, today: string): [string, string] {
  if (p === "month") return [`${today.slice(0, 8)}01`, today];
  if (p === "30d") return [addDays(today, -29), today];
  const firstThis = `${today.slice(0, 8)}01`;
  const lastPrev = addDays(firstThis, -1);
  return [`${lastPrev.slice(0, 8)}01`, lastPrev];
}

export function DriverMilesView({ initial, initialDays }: { initial: DriverMilesReport; initialDays: [string, string] }) {
  const time = useTime();
  const tz = time.timeZone;
  const today = dateFormatter(tz).dayKey(Date.now());
  const { plan, requestUpgrade } = usePlan();
  const exportLocked = !!plan?.lockedFeatures.includes("csv_export");
  const [preset, setPreset] = useState<Preset>("month");
  const [[fromDay, toDay], setDays] = useState<[string, string]>(initialDays);
  const [report, setReport] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const first = useRef(true);

  const qs = useMemo(
    () => new URLSearchParams({ from: startOfLocalDay(fromDay, tz).toISOString(), to: startOfLocalDay(addDays(toDay, 1), tz).toISOString() }).toString(),
    [fromDay, toDay, tz]
  );

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let gone = false;
    const done = busyStart();
    setBusy(true);
    setError(null);
    fetch(`/api/reports/driver-miles?${qs}`, { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body?.error?.message ?? "Miles could not be loaded. Try again.");
        if (!gone) setReport(body as DriverMilesReport);
      })
      .catch((e) => !gone && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        done();
        if (!gone) setBusy(false);
      });
    return () => {
      gone = true;
      done();
    };
  }, [qs]);

  const sys = report.unitSystem;
  const unit = sys === "imperial" ? "mi" : "km";
  const n = (m: number) => milesValue(m, sys).toLocaleString("en-US");
  const t = report.totals;
  const anyEstimate = report.drivers.some((d) => d.estimated);
  const periodText = `${time.date(startOfLocalDay(fromDay, tz).toISOString())} – ${time.date(startOfLocalDay(toDay, tz).toISOString())}`;

  const download = (format: "csv" | "pdf") => {
    if (exportLocked) return requestUpgrade([]);
    window.location.assign(`/api/reports/driver-miles?${qs}&format=${format}`);
  };

  return (
    <div className="grid gap-4">
      <PageHeader
        icon={Route}
        title="Driver miles"
        description="Loaded miles on each load, and empty miles from one delivery to the driver's next pickup. Map distance, not GPS."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => download("csv")} disabled={busy}>
              <FileSpreadsheet aria-hidden="true" /> Excel
            </Button>
            <Button variant="secondary" onClick={() => download("pdf")} disabled={busy}>
              <FileDown aria-hidden="true" /> PDF
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SegmentedFilter<Preset>
          label="Period"
          value={preset}
          onChange={(p) => {
            setPreset(p);
            if (p !== "custom") setDays(presetDays(p, today));
          }}
          options={[
            { value: "month", label: "This month" },
            { value: "last_month", label: "Last month" },
            { value: "30d", label: "Last 30 days" },
            { value: "custom", label: "Pick dates" }
          ]}
        />
        {preset === "custom" && (
          <DateRangeButton
            fromDay={fromDay}
            toDay={toDay}
            today={today}
            maxDays={366}
            onChange={(f, to) => setDays([f, to])}
          />
        )}
        <span className="text-sm text-muted-foreground">{periodText}</span>
      </div>

      {error && <Alert tone="warning">{error}</Alert>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Total" value={`${n(t.totalM)} ${unit}`} tone="navy" />
        <Tile label="Loaded" value={`${n(t.loadedM)} ${unit}`} tone="green" />
        <Tile label="Empty" value={`${n(t.emptyM)} ${unit}`} sub={`${t.emptyPct}% of all miles`} tone="amber" />
        <Tile label="Loads" value={t.loads.toLocaleString("en-US")} tone="blue" />
      </div>

      <Card className="relative min-w-0 overflow-hidden">
        {busy && <ProgressBar label="Loading miles" className="absolute inset-x-0 top-0 z-[2] h-[3px]" />}
        {report.drivers.length === 0 ? (
          <EmptyState icon={Route} title="No drivers yet" description="Add drivers and give them loads; their miles show here." />
        ) : (
          <div className={cn("overflow-x-auto transition-opacity", busy && "opacity-50")}>
            <table className="w-full border-collapse text-sm">
              <thead className="bg-primary-soft/70">
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-primary">
                  <th className="h-10 pl-4">Driver</th>
                  <th className="h-10 px-3 text-right">Loads</th>
                  <th className="hidden h-10 px-3 text-right sm:table-cell">Loaded {unit}</th>
                  <th className="hidden h-10 px-3 text-right sm:table-cell">Empty {unit}</th>
                  <th className="h-10 px-3 text-right">Total {unit}</th>
                  <th className="hidden h-10 w-[200px] px-3 pr-4 md:table-cell">Loaded · empty</th>
                </tr>
              </thead>
              <tbody>
                {report.drivers.map((d) => (
                  <Fragment key={d.driverId}>
                    <tr
                      className="cursor-pointer border-t border-border hover:bg-muted/50"
                      onClick={() => setOpen(open === d.driverId ? null : d.driverId)}
                      aria-expanded={open === d.driverId}
                    >
                      <td className="py-2.5 pl-4">
                        <span className="flex min-w-0 items-center gap-2">
                          {open === d.driverId ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                          <span className="grid min-w-0">
                            <span className="line-clamp-2 break-words font-semibold">{d.name}</span>
                            <span className="text-xs text-muted-foreground">{d.status === "inactive" ? "Archived" : d.vehicleName ?? "No truck now"}</span>
                          </span>
                        </span>
                      </td>
                      <td className="px-3 text-right tabular-nums">{d.loads}</td>
                      <td className="hidden px-3 text-right tabular-nums sm:table-cell">{n(d.loadedM)}</td>
                      <td className="hidden px-3 text-right tabular-nums sm:table-cell">{n(d.emptyM)}</td>
                      <td className="px-3 text-right font-semibold tabular-nums">{n(d.totalM)}</td>
                      <td className="hidden px-3 pr-4 md:table-cell">
                        <SplitBar row={d} />
                      </td>
                    </tr>
                    {open === d.driverId && (
                      <tr className="bg-muted/30">
                        <td colSpan={6} className="px-4 py-3">
                          <Legs row={d} unit={unit} n={n} date={(iso) => time.date(iso)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="m-0 text-xs text-muted-foreground">
        Loads that were cancelled, declined or never accepted count no miles. Team drivers each get the full miles of a team load.
        {anyEstimate && " Distances marked \"about\" are estimates where no road route was available."}
      </p>
    </div>
  );
}

const TONES = {
  navy: "bg-[linear-gradient(135deg,#12357f,#0a2463)] text-white",
  green: "bg-success-soft text-foreground",
  amber: "bg-warning-soft text-foreground",
  blue: "bg-primary-soft text-foreground"
} as const;

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone: keyof typeof TONES }) {
  return (
    <div className={cn("grid gap-0.5 rounded-2xl border border-border px-4 py-3 shadow-card", TONES[tone], tone === "navy" && "border-transparent")}>
      <span className={cn("text-xs font-semibold uppercase tracking-wide", tone === "navy" ? "text-white/70" : "text-muted-foreground")}>{label}</span>
      <span className="text-2xl font-bold tabular-nums">{value}</span>
      {sub && <span className={cn("text-xs", tone === "navy" ? "text-white/70" : "text-muted-foreground")}>{sub}</span>}
    </div>
  );
}

/** Loaded (green) and empty (amber) share of a driver's miles. */
function SplitBar({ row }: { row: DriverMilesRow }) {
  if (row.totalM === 0) return <span className="text-xs text-muted-foreground">No miles</span>;
  const loadedPct = 100 - row.emptyPct;
  return (
    <span className="grid gap-1" title={`${loadedPct}% loaded · ${row.emptyPct}% empty`}>
      <span className="flex h-2 overflow-hidden rounded-full bg-muted">
        <span className="bg-success" style={{ width: `${loadedPct}%` }} />
        <span className="bg-warning" style={{ width: `${row.emptyPct}%` }} />
      </span>
      <span className="text-2xs text-muted-foreground">{row.emptyPct}% empty</span>
    </span>
  );
}

/** One driver's legs in order: empty from the last delivery, then the load itself. */
function Legs({ row, unit, n, date }: { row: DriverMilesRow; unit: string; n: (m: number) => string; date: (iso: string) => string }) {
  if (row.legs.length === 0) return <p className="m-0 text-sm text-muted-foreground">No loads in this period.</p>;
  return (
    <ol className="m-0 grid list-none gap-1.5 p-0">
      {row.legs.map((l, i) => (
        <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
          <span className={cn("inline-flex h-5 w-16 shrink-0 items-center justify-center rounded-full text-2xs font-bold", l.kind === "loaded" ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>{l.kind === "loaded" ? "Loaded" : "Empty"}</span>
          <span className="w-24 shrink-0 text-muted-foreground tabular-nums">{date(l.at)}</span>
          <span className="min-w-0 flex-1">{l.kind === "loaded" ? `Load ${l.reference}` : `${l.fromReference} delivery → ${l.reference} pickup`}</span>
          <span className="shrink-0 font-semibold tabular-nums">
            {l.estimated ? "about " : ""}
            {n(l.meters)} {unit}
          </span>
        </li>
      ))}
    </ol>
  );
}
