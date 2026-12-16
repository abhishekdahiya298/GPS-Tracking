/**
 * Date maths for the app's one calendar (MonthCalendar, DateField, the appointment TimeField):
 * month grids, moving between months, limits and the words shown. Pure: days are calendar keys
 * ("2026-12-16") and months are "2026-12", so no time zone can shift them. "Today" is worked out
 * by the caller in the company's or the stop's time zone and passed in.
 */
import { daysInMonth, isDateOnly } from "@rio-gps/core/dates";
import { addDays } from "@rio-gps/core/timezones";

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The earliest and latest day a field accepts (both included); either may be open. */
export interface DayLimits {
  min?: string | null;
  max?: string | null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const parts = (month: string) => ({ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) });

/** "2026-12" from "2026-12-16". */
export const monthOf = (day: string): string => day.slice(0, 7);

/** shiftMonth("2026-12", 1) → "2027-01"; by -12 → a year back. */
export function shiftMonth(month: string, by: number): string {
  const p = parts(month);
  const n = p.year * 12 + (p.month - 1) + by;
  return `${Math.floor(n / 12)}-${pad((n % 12 + 12) % 12 + 1)}`;
}

/** "December 2026". */
export function monthTitle(month: string): string {
  const p = parts(month);
  return `${MONTHS[p.month - 1] ?? ""} ${p.year}`;
}

/** 0 (Sunday) to 6 (Saturday). */
export function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}

/**
 * The month as six weeks of seven cells, Sunday first; null where the week belongs to another
 * month. Always six rows, so the sheet never changes height between months.
 */
export function monthGrid(month: string): (string | null)[][] {
  const p = parts(month);
  const lead = weekdayOf(`${month}-01`);
  const count = daysInMonth(p.year, p.month);
  const weeks: (string | null)[][] = [];
  for (let w = 0; w < 6; w++) {
    const week: (string | null)[] = [];
    for (let c = 0; c < 7; c++) {
      const n = w * 7 + c - lead + 1;
      week.push(n >= 1 && n <= count ? `${month}-${pad(n)}` : null);
    }
    weeks.push(week);
  }
  return weeks;
}

/** A day inside the limits can be picked. */
export function dayAllowed(day: string, { min, max }: DayLimits = {}): boolean {
  return (!min || day >= min) && (!max || day <= max);
}

/** The nearest day inside the limits. */
export function clampDay(day: string, { min, max }: DayLimits = {}): string {
  if (min && day < min) return min;
  if (max && day > max) return max;
  return day;
}

/** A month is offered when at least one of its days can be picked (and the year is one the server takes). */
export function monthAllowed(month: string, { min, max }: DayLimits = {}): boolean {
  const y = parts(month).year;
  if (y < 1900 || y > 2999) return false;
  return (!min || month >= monthOf(min)) && (!max || month <= monthOf(max));
}

/**
 * Where the arrows lead from a month: the month before and after, and a year either way.
 * A year jump that would pass the limit stops at the limit's month; null when there is nowhere to go.
 */
export function monthMoves(month: string, limits: DayLimits = {}): { prev: string | null; next: string | null; prevYear: string | null; nextYear: string | null } {
  const step = (by: number) => {
    const to = shiftMonth(month, by);
    return monthAllowed(to, limits) ? to : null;
  };
  const jump = (by: number) => {
    const to = shiftMonth(month, by);
    if (monthAllowed(to, limits)) return to;
    const edge = by < 0 ? limits.min : limits.max;
    return edge && monthOf(edge) !== month && monthAllowed(monthOf(edge), limits) ? monthOf(edge) : null;
  };
  return { prev: step(-1), next: step(1), prevYear: jump(-12), nextYear: jump(12) };
}

/** The month the calendar opens on: the chosen day's, else today's (pulled inside the limits). */
export function openingMonth(value: string | null | undefined, today: string, limits: DayLimits = {}): string {
  return monthOf(clampDay(value && isDateOnly(value) ? value : today, limits));
}

/** "Thu, Dec 10, 2026" for a field's value; the raw text when it is not a real date. */
export function dayText(day: string): string {
  if (!isDateOnly(day)) return day;
  const p = parts(day);
  return `${WEEKDAYS[weekdayOf(day)]}, ${MONTHS[p.month - 1]!.slice(0, 3)} ${Number(day.slice(8, 10))}, ${p.year}`;
}

/** "Today", "Tomorrow", "Yesterday", else "Thu, Dec 10, 2026": the chosen day in a picker's heading. */
export function relativeDayText(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  return dayText(day);
}

/** What a screen reader says for a day cell: "Thursday, December 10, 2026". */
export function daySpoken(day: string): string {
  const p = parts(day);
  return `${DAY_NAMES[weekdayOf(day)]}, ${MONTHS[p.month - 1]} ${Number(day.slice(8, 10))}, ${p.year}`;
}

/**
 * Which half-hour to show first in a day's list of times: the chosen time, else the next one
 * from now when the day is today, else 8:00 AM. `slots` are the day's instants in order.
 */
export function firstSlotIndex(slots: readonly number[], chosen: number | null, now: number, isToday: boolean): number {
  if (chosen != null) {
    const i = slots.indexOf(chosen);
    if (i >= 0) return i;
  }
  if (isToday) {
    const i = slots.findIndex((t) => t > now);
    return i >= 0 ? i : Math.max(0, slots.length - 1);
  }
  return Math.min(16, Math.max(0, slots.length - 1));
}
