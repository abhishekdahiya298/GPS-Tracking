"use client";
import { toWallTime } from "@rio-gps/core/timezones";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { DateTimeButton, DateTimePopup } from "./date-time-panel";
import { useTime } from "./time-context";

/**
 * The app's date fields, instead of the browser's small date boxes (which look different in
 * every browser):
 * - DateField: one day ("YYYY-MM-DD"), picked on a calendar. Works like <input type="date">:
 *   `name` for plain forms, `value`/`onChange` (event-shaped) or `defaultValue`, `min`, `max`, `required`.
 *   `yearFirst` (expiry and due dates): the calendar opens on the year, then the month, then the
 *   day, so a 2027 expiry isn't saved as 2026 by mistake.
 * - DateTimeField: a day and time ("YYYY-MM-DDTHH:mm"), same panel as the load dialogs.
 */
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type ChangeLike = { target: { value: string } };

function monthDays(year: number, month: number): (string | null)[] {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const out: (string | null)[] = Array.from({ length: first }, () => null);
  for (let d = 1; d <= count; d++) out.push(`${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  return out;
}

/** "Dec 9, 2026". */
export function fmtDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return y && m && d ? `${SHORT[m - 1]} ${d}, ${y}` : "";
}

export function DateField({
  id,
  name,
  value,
  defaultValue,
  onChange,
  min,
  max,
  required,
  placeholder = "Pick a date",
  title = "Pick a date",
  className,
  "aria-invalid": invalid,
  "aria-describedby": describedBy,
  yearFirst = false
}: {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (e: ChangeLike) => void;
  min?: string;
  max?: string;
  required?: boolean;
  placeholder?: string;
  /** Heading of the calendar, e.g. "Licence expiry". */
  title?: string;
  className?: string;
  "aria-invalid"?: boolean | "true" | "false";
  "aria-describedby"?: string;
  /** Open on a year picker, then months, then days (for expiry and due dates). */
  yearFirst?: boolean;
}) {
  const t = useTime();
  const today = toWallTime(Date.now(), t.timeZone).slice(0, 10);
  const [inner, setInner] = useState(defaultValue ?? "");
  const day = value !== undefined ? value : inner;
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<"year" | "month" | "day">("day");
  const start = day || (min && min > today ? min : max && max < today ? max : today);
  const [view, setView] = useState({ y: Number(start.slice(0, 4)), m: Number(start.slice(5, 7)) - 1 });
  const set = (v: string) => {
    if (value === undefined) setInner(v);
    onChange?.({ target: { value: v } });
    setOpen(false);
  };
  const blocked = (d: string) => (!!min && d < min) || (!!max && d > max);
  const step = (n: number) => setView((v) => ({ y: v.y + Math.floor((v.m + n) / 12), m: (((v.m + n) % 12) + 12) % 12 }));
  const thisYear = Number(today.slice(0, 4));
  const yearFrom = Math.min(min ? Number(min.slice(0, 4)) : thisYear - 15, view.y);
  const yearTo = Math.max(max ? Number(max.slice(0, 4)) : thisYear + 15, view.y);
  // Year-first grid: last year to ten years ahead (inside min/max), plus the picked year.
  const gridFrom = Math.min(Math.max(min ? Number(min.slice(0, 4)) : thisYear - 1, thisYear - 1), view.y);
  const gridTo = Math.max(Math.min(max ? Number(max.slice(0, 4)) : thisYear + 10, thisYear + 10), view.y, gridFrom);
  const monthBlocked = (y: number, m: number) => {
    const first = `${y}-${String(m + 1).padStart(2, "0")}-01`;
    const last = `${y}-${String(m + 1).padStart(2, "0")}-${String(new Date(Date.UTC(y, m + 1, 0)).getUTCDate()).padStart(2, "0")}`;
    return (!!min && last < min) || (!!max && first > max);
  };
  const tile = "grid h-11 cursor-pointer place-items-center rounded-lg border border-border bg-background text-sm font-semibold tabular-nums transition-colors hover:border-primary hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-30";
  return (
    <div className={cn("relative", className)}>
      <button
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onClick={() => {
          const s = day || start;
          setView({ y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)) - 1 });
          setPick(yearFirst ? "year" : "day");
          setOpen(true);
        }}
        className={cn(
          "flex h-9 w-full cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-2.5 text-left text-sm tabular-nums shadow-xs transition-colors hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-[invalid=true]:border-danger",
          !day && "text-muted-foreground"
        )}
      >
        <CalendarDays className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{day ? fmtDay(day) : placeholder}</span>
      </button>
      {day && !required && (
        <button type="button" aria-label="Clear date" onClick={() => set("")} className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 cursor-pointer place-items-center rounded-md border-0 bg-muted text-muted-foreground hover:text-foreground">
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
      {/* Carries the value in plain forms and lets the browser enforce "required". */}
      {name && <input name={name} value={day} required={required} onChange={() => undefined} tabIndex={-1} aria-hidden="true" className="pointer-events-none absolute bottom-0 left-4 size-px opacity-0" />}
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <DialogContent title={title} className="max-w-[340px]">
            {pick === "year" && (
              <div className="p-4">
                <p className="m-0 mb-2 text-sm font-semibold">
                  <span className="text-primary">1.</span> Pick the year
                </p>
                <div className="grid grid-cols-3 gap-2" role="group" aria-label="Year">
                  {Array.from({ length: gridTo - gridFrom + 1 }, (_, i) => gridFrom + i).map((y) => (
                    <button
                      key={y}
                      type="button"
                      aria-pressed={!!day && Number(day.slice(0, 4)) === y}
                      onClick={() => {
                        setView((v) => ({ ...v, y }));
                        setPick("month");
                      }}
                      className={cn(tile, y === thisYear && "text-primary", !!day && Number(day.slice(0, 4)) === y && "border-primary bg-primary text-primary-foreground hover:bg-primary")}
                    >
                      {y}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {pick === "month" && (
              <div className="p-4">
                <div className="mb-2 flex items-center gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setPick("year")} aria-label={`Change year (${view.y})`}>
                    <ChevronLeft aria-hidden="true" /> {view.y}
                  </Button>
                  <p className="m-0 text-sm font-semibold">
                    <span className="text-primary">2.</span> Pick the month
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2" role="group" aria-label={`Month in ${view.y}`}>
                  {SHORT.map((mn, i) => {
                    const picked = !!day && day.slice(0, 7) === `${view.y}-${String(i + 1).padStart(2, "0")}`;
                    return (
                      <button
                        key={mn}
                        type="button"
                        aria-label={`${MONTHS[i]} ${view.y}`}
                        aria-pressed={picked}
                        disabled={monthBlocked(view.y, i)}
                        onClick={() => {
                          setView((v) => ({ ...v, m: i }));
                          setPick("day");
                        }}
                        className={cn(tile, picked && "border-primary bg-primary text-primary-foreground hover:bg-primary")}
                      >
                        {mn}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {pick === "day" && (
            <div className="p-4">
              {yearFirst && (
                <p className="m-0 mb-2 text-sm font-semibold">
                  <span className="text-primary">3.</span> Pick the day
                </p>
              )}
              <div className="mb-2 flex items-center gap-1.5">
                <Button type="button" variant="secondary" size="icon-sm" aria-label="Previous month" onClick={() => step(-1)}>
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <Select aria-label="Month" value={view.m} onChange={(e) => setView((v) => ({ ...v, m: Number(e.target.value) }))} className="h-8 min-w-0 flex-1">
                  {MONTHS.map((mn, i) => (
                    <option key={mn} value={i}>
                      {mn}
                    </option>
                  ))}
                </Select>
                <Select aria-label="Year" value={view.y} onChange={(e) => setView((v) => ({ ...v, y: Number(e.target.value) }))} className="h-8 w-[88px]">
                  {Array.from({ length: yearTo - yearFrom + 1 }, (_, i) => yearFrom + i).map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </Select>
                <Button type="button" variant="secondary" size="icon-sm" aria-label="Next month" onClick={() => step(1)}>
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
              <div className="grid grid-cols-7 gap-0.5 text-center" role="grid" aria-label={`${MONTHS[view.m]} ${view.y}`}>
                {WEEKDAYS.map((w) => (
                  <span key={w} className="py-1 text-2xs font-semibold uppercase text-muted-foreground">
                    {w}
                  </span>
                ))}
                {monthDays(view.y, view.m).map((d, i) =>
                  d ? (
                    <button
                      key={d}
                      type="button"
                      disabled={blocked(d)}
                      aria-pressed={d === day}
                      aria-label={fmtDay(d)}
                      onClick={() => set(d)}
                      className={cn(
                        "grid h-9 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ui tabular-nums transition-colors hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent",
                        d === today && "font-bold text-primary ring-1 ring-inset ring-primary/40",
                        d === day && "bg-primary font-bold text-primary-foreground hover:bg-primary"
                      )}
                    >
                      {Number(d.slice(8))}
                    </button>
                  ) : (
                    <span key={`e${i}`} />
                  )
                )}
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <Button type="button" variant="ghost" size="sm" disabled={blocked(today)} onClick={() => set(today)}>
                  Today
                </Button>
                {!required && day && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => set("")}>
                    Clear
                  </Button>
                )}
              </div>
            </div>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

/** A day and time, picked on the same calendar-and-time panel as the load dialogs. */
export function DateTimeField({ id, value, onChange, title = "Pick a date and time", zone, placeholder = "Add time", className }: { id?: string; value: string; onChange: (e: ChangeLike) => void; title?: string; /** Zone letters shown in the panel, e.g. "EST". */ zone?: string; placeholder?: string; className?: string }) {
  const t = useTime();
  const today = toWallTime(Date.now(), t.timeZone).slice(0, 10);
  const h24 = t.timeFormat === "24h";
  const [open, setOpen] = useState(false);
  return (
    <>
      <DateTimeButton id={id} value={value} today={today} h24={h24} placeholder={placeholder} onOpen={() => setOpen(true)} onClear={() => onChange({ target: { value: "" } })} className={className} />
      {open && (
        <DateTimePopup
          title={title}
          value={value}
          today={today}
          zone={zone ?? ""}
          h24={h24}
          onApply={(v) => {
            onChange({ target: { value: v } });
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
        />
      )}
    </>
  );
}
