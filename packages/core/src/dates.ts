/**
 * Calendar dates typed by people ("2027-05-31"): licence expiry, document expiry, renewals.
 * A regex alone lets "2027-02-30" and "2027-13-45" through, and Postgres then fails with a 500.
 * Pure and shared, so web forms, the API and the phone app agree.
 */

export const DATE_ONLY_MESSAGE = "Use a date like 2027-05-31";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD (years 1900–2999, leap years respected). */
export function isDateOnly(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = DATE_RE.exec(v);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2999 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Trims; "" and null/undefined become null; a real date stays; anything else is undefined (invalid). */
export function parseDateOnly(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (s === "") return null;
  return isDateOnly(s) ? s : undefined;
}
