"use client";
import { addDays, dateFormatter, NORTH_AMERICA_ZONES, wallTimeToUtc, zoneAbbr, zoneFamily, zoneOffset } from "@rio-gps/core/timezones";
import { CalendarDays, ChevronLeft, ChevronRight, Globe, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as D from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import { DialogOverlay } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";

/**
 * One date and time, picked on a calendar with tap-to-pick time chips (DatePicker design) instead
 * of the browser's small date-time box. Values are wall time "YYYY-MM-DDTHH:mm" in the viewer's
 * zone, the same as an <input type="datetime-local">; the caller converts to UTC.
 */
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SLOTS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

export function fmtClock(hhmm: string, h24: boolean): string {
  const [h, m] = hhmm.split(":").map(Number);
  if (h24) return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const hr = (h ?? 0) % 12 || 12;
  return `${hr}:${String(m).padStart(2, "0")} ${(h ?? 0) < 12 ? "AM" : "PM"}`;
}

function weekday(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}

/** "Tue, Dec 1 · 8:00 AM" (or "Today · 8:00 AM"). */
export function fmtWhen(v: string, today: string, h24: boolean): string {
  const [day, time] = v.split("T");
  if (!day || !time) return "";
  const [, m, d] = day.split("-").map(Number);
  const name = day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : `${SHORT_DAYS[weekday(day)]}, ${SHORT_MONTHS[(m ?? 1) - 1]} ${d}`;
  return `${name} · ${fmtClock(time, h24)}`;
}

function monthDays(year: number, month: number): (string | null)[] {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const out: (string | null)[] = Array.from({ length: first }, () => null);
  for (let d = 1; d <= count; d++) out.push(`${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  return out;
}

export function DateTimePanel({
  title,
  value,
  today,
  zone,
  h24,
  minDay,
  defaultTime = "08:00",
  onApply,
  onCancel,
  zonePick
}: {
  /** The stop's time zone: automatic from the address, or one the dispatcher picks (US / Canada). */
  zonePick?: { auto: string; chosen: string | null; viewer: string; onChange: (tz: string | null) => void };
  title: string;
  value: string;
  /** Today's "YYYY-MM-DD" in the viewer's zone. */
  today: string;
  /** "EST": shown under the summary. */
  zone: string;
  h24: boolean;
  /** Days before this are greyed (still pickable when editing an old load). */
  minDay?: string;
  defaultTime?: string;
  onApply: (v: string) => void;
  onCancel: () => void;
}) {
  const [day, setDay] = useState(value.split("T")[0] || minDay || today);
  const [time, setTime] = useState(value.split("T")[1]?.slice(0, 5) || defaultTime);
  const [view, setView] = useState(() => {
    const [y, m] = day.split("-").map(Number);
    return { y: y!, m: m! - 1 };
  });
  const cells = useMemo(() => monthDays(view.y, view.m), [view]);
  const slotsBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = slotsBox.current?.querySelector<HTMLElement>("[data-on='true']");
    if (el && slotsBox.current) slotsBox.current.scrollTop = el.offsetTop - slotsBox.current.offsetTop - 34;
    // Only when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [onCancel]);
  const go = (n: number) => setView((v) => ({ y: v.y + Math.floor((v.m + n) / 12), m: (((v.m + n) % 12) + 12) % 12 }));
  const choose = (d: string) => {
    setDay(d);
    const [y, m] = d.split("-").map(Number);
    setView({ y: y!, m: m! - 1 });
  };
  const floor = minDay ?? "";
  const quick = [
    { label: "Today", day: today },
    { label: "Tomorrow", day: addDays(today, 1) },
    { label: SHORT_DAYS[weekday(addDays(today, 2))]!, day: addDays(today, 2) },
    { label: SHORT_DAYS[weekday(addDays(today, 3))]!, day: addDays(today, 3) }
  ];
  const isSlot = SLOTS.includes(time);

  return (
    <div role="dialog" aria-label={title} className="grid w-[360px] max-w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] gap-2.5 overflow-clip rounded-2xl border border-border bg-background p-3 shadow-pop">
      <div className="flex items-center gap-2">
        <CalendarDays className="size-4 text-primary" aria-hidden="true" />
        <b className="flex-1 text-sm text-navy dark:text-foreground">{title}</b>
        <button type="button" aria-label="Close" onClick={onCancel} className="grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      {zonePick && <ZoneSelect pick={zonePick} />}
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Quick day">
        {quick.map((q) => (
          <button key={q.day} type="button" aria-pressed={day === q.day} onClick={() => choose(q.day)} className={cn("h-7 cursor-pointer rounded-lg border-0 text-ui font-semibold", day === q.day ? "bg-background text-primary shadow-sm" : "bg-transparent text-muted-foreground hover:text-foreground")}>
            {q.label}
          </button>
        ))}
      </div>
      <div className="grid gap-1 rounded-xl bg-canvas/60 p-2 ring-1 ring-inset ring-border">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Previous month" onClick={() => go(-1)} className="grid size-7 cursor-pointer place-items-center rounded-lg border-0 bg-background text-navy ring-1 ring-inset ring-border hover:bg-muted dark:text-foreground">
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <b className="flex-1 text-center text-ui">
            {MONTHS[view.m]} {view.y}
          </b>
          <button type="button" aria-label="Next month" onClick={() => go(1)} className="grid size-7 cursor-pointer place-items-center rounded-lg border-0 bg-background text-navy ring-1 ring-inset ring-border hover:bg-muted dark:text-foreground">
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-px" role="grid" aria-label={`${MONTHS[view.m]} ${view.y}`}>
          {WEEKDAYS.map((w) => (
            <span key={w} className="text-center text-2xs font-bold text-muted-foreground">
              {w}
            </span>
          ))}
          {cells.map((c, i) =>
            c ? (
              <button
                key={c}
                type="button"
                aria-pressed={c === day}
                aria-label={c}
                onClick={() => choose(c)}
                className={cn(
                  "h-7 cursor-pointer rounded-lg border-0 text-ui font-semibold tabular-nums",
                  c === day ? "rounded-full bg-primary font-extrabold text-white" : c === today ? "bg-transparent text-foreground ring-[1.5px] ring-inset ring-primary" : c < floor ? "bg-transparent text-muted-foreground/60 hover:bg-muted dark:text-muted-foreground/75" : "bg-transparent text-foreground hover:bg-primary-soft"
                )}
              >
                {Number(c.slice(8))}
              </button>
            ) : (
              <span key={`b${i}`} />
            )
          )}
        </div>
      </div>
      <div className="grid gap-1">
        <div className="flex items-center gap-2">
          <span className="text-2xs font-bold uppercase tracking-wide text-muted-foreground">Time</span>
          <span className="flex-1" />
          <label className="flex items-center gap-1 text-2xs text-muted-foreground">
            Exact
            <input type="time" value={time} onChange={(e) => e.target.value && setTime(e.target.value)} aria-label="Exact time" className="h-7 rounded-md border border-input bg-background px-1.5 text-[12px] text-foreground" />
          </label>
        </div>
        <div ref={slotsBox} className="grid max-h-[102px] grid-cols-4 gap-1 overflow-y-auto pr-0.5" role="group" aria-label="Times">
          {SLOTS.map((s) => (
            <button key={s} type="button" data-on={s === time} aria-pressed={s === time} onClick={() => setTime(s)} className={cn("h-7 cursor-pointer whitespace-nowrap rounded-lg border-0 px-1 text-[12px] font-semibold tabular-nums", s === time ? "bg-primary text-white" : "bg-muted/70 text-foreground hover:bg-primary-soft")}>
              {fmtClock(s, h24)}
            </button>
          ))}
        </div>
        {!isSlot && <p className="m-0 text-2xs text-muted-foreground">Exact time: {fmtClock(time, h24)}</p>}
      </div>
      {/* Done stays in view on short screens (a laptop at 505 px tall hid it under the time list). */}
      <div className="sticky bottom-0 z-10 -mx-3 -mb-3 flex items-center gap-2 border-t border-border bg-background px-3 pb-3 pt-2.5">
        <span className="min-w-0 flex-1 text-[12px] leading-tight">
          <b className="block truncate">{fmtWhen(`${day}T${time}`, today, h24)}</b>
          <span className="text-muted-foreground">{zone} time{zonePick && <YourTime wall={`${day}T${time}`} zone={zonePick.chosen ?? zonePick.auto} viewer={zonePick.viewer} h24={h24} />}</span>
        </span>
        {value && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onApply("")}>
            Clear
          </Button>
        )}
        <Button type="button" size="sm" onClick={() => onApply(`${day}T${time}`)}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** The button that shows a picked date-time (or "Add time") and opens the panel. */
export function DateTimeButton({ id, value, today, h24, placeholder = "Add time", onOpen, onClear, className }: { id?: string; value: string; today: string; h24: boolean; placeholder?: string; onOpen: () => void; onClear?: () => void; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <button
        id={id}
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        className={cn("flex h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-left text-ui font-semibold tabular-nums hover:border-primary/50", !value && "font-medium text-muted-foreground")}
      >
        <CalendarDays className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{value ? fmtWhen(value, today, h24) : placeholder}</span>
      </button>
      {value && onClear && (
        <button type="button" aria-label="Clear time" onClick={onClear} className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 cursor-pointer place-items-center rounded-md border-0 bg-muted text-muted-foreground hover:text-foreground">
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Time zone for a stop: "Automatic (from the address)" or one of the US / Canada zones. Times are
 * typed in the stop's own local time, so the driver, carrier and shipper read the same clock.
 */
function ZoneSelect({ pick }: { pick: NonNullable<Parameters<typeof DateTimePanel>[0]["zonePick"]> }) {
  const now = Date.now();
  const tz = pick.chosen ?? pick.auto;
  const groups = (["Canada", "United States"] as const).map((region) => ({ region, zones: NORTH_AMERICA_ZONES.filter((z) => z.region === region) }));
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 rounded-xl bg-primary-soft/50 px-2.5 py-2">
      <Globe className="size-4 text-primary" aria-hidden="true" />
      <select
        aria-label="Time zone for this stop"
        value={pick.chosen ?? ""}
        onChange={(e) => pick.onChange(e.target.value || null)}
        className="h-8 w-full min-w-0 cursor-pointer truncate rounded-lg border border-input bg-background px-2 text-ui font-semibold text-foreground"
      >
        <option value="">Automatic · {zoneFamily(pick.auto)} ({zoneAbbr(pick.auto, now)})</option>
        {groups.map((g) => (
          <optgroup key={g.region} label={g.region}>
            {g.zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.label} ({zoneAbbr(z.id, now)})
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <span className="col-start-2 text-2xs leading-tight text-muted-foreground">
        {pick.chosen ? `Times below are in ${zoneFamily(tz)} time, chosen for this stop.` : "Times below are the stop's local time, from its address."}
      </span>
    </div>
  );
}

/** " · 10:30 AM EDT your time" when the viewer's clock differs from the stop's. */
function YourTime({ wall, zone, viewer, h24 }: { wall: string; zone: string; viewer: string; h24: boolean }) {
  const at = wallTimeToUtc(wall, zone);
  if (!Number.isFinite(at.getTime()) || zoneOffset(zone, at) === zoneOffset(viewer, at)) return null;
  return (
    <>
      {" · "}
      <b className="font-semibold text-foreground">{dateFormatter(viewer, h24 ? "24h" : "12h").time(at)} {zoneAbbr(viewer, at)}</b> your time
    </>
  );
}

/**
 * The date-time panel as its own popup, centred on the screen. It is never drawn inside the
 * form's box (a short form would cut its top and its Apply button off); on small screens it
 * scrolls inside itself.
 */
export function DateTimePopup({ onCancel, ...panel }: Parameters<typeof DateTimePanel>[0]) {
  return (
    <D.Root open onOpenChange={(o) => !o && onCancel()}>
      <D.Portal>
        <DialogOverlay />
        <D.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl shadow-pop focus:outline-none data-[state=open]:animate-in">
          <D.Title className="sr-only">{panel.title}</D.Title>
          <DateTimePanel {...panel} onCancel={onCancel} />
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
