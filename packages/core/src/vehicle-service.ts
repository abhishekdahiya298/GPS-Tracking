/**
 * Vehicle paperwork and service history rules shared by the website and both apps.
 *
 * Two separate groups on every truck, on the website and in both apps:
 * - Company documents (registration, insurance, inspection, permits) are the company's: only the
 *   team adds or removes them, the vehicle's driver can open them.
 * - Receipts, invoices and repairs (VEHICLE_RECEIPTS_TITLE): service and repair records
 * (with what they cost and the invoice or receipt) can also be added by the vehicle's driver from
 * the road; the company can remove any of them, the driver only their own and only for a day,
 * so a wrong photo can be fixed but the company's history is not rewritten later.
 */
import { latinDigits } from "./digits.js";
/** The names of the two groups, the same words everywhere. */
export const VEHICLE_COMPANY_DOCS_TITLE = "Company documents";
export const VEHICLE_RECEIPTS_TITLE = "Receipts, invoices & repairs";

// "receipt" and "invoice" first: what a driver most often adds from the road.
export const SERVICE_KINDS = ["receipt", "invoice", "repair", "service", "tires", "inspection", "fuel", "tow", "other"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export const SERVICE_KIND_WORDS: Record<ServiceKind, string> = {
  receipt: "Receipt",
  invoice: "Invoice",
  repair: "Repair",
  service: "Service",
  tires: "Tires",
  inspection: "Inspection",
  fuel: "Fuel",
  tow: "Tow",
  other: "Other"
};

/** How long a driver can remove a record they added. */
export const DRIVER_SERVICE_DELETE_HOURS = 24;

export function driverCanDeleteServiceRecord(r: { driverId: string | null; createdAt: Date | string }, driverId: string, now = new Date()): boolean {
  if (!r.driverId || r.driverId !== driverId) return false;
  const made = typeof r.createdAt === "string" ? Date.parse(r.createdAt) : r.createdAt.getTime();
  return now.getTime() - made < DRIVER_SERVICE_DELETE_HOURS * 3_600_000;
}

/** "$1,240.50" from cents; null when no amount was given. Canada and the US both read "$". */
export function formatServiceCost(costCents: number | null | undefined): string | null {
  if (costCents == null) return null;
  const whole = Math.trunc(Math.abs(costCents) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = (Math.abs(costCents) % 100).toString().padStart(2, "0");
  return `${costCents < 0 ? "-" : ""}$${whole}.${cents}`;
}

/** Cents from what a person typed ("1,240.5", "$80", "80.00", "१२०"); null when empty; NaN when not an amount. */
export function parseServiceCost(text: string | null | undefined): number | null {
  const t = latinDigits(text ?? "").replace(/[$,\s]/g, "");
  if (!t) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

/** Total of the records that have an amount, per currency ("CAD" → cents). */
export function serviceTotals(records: readonly { costCents: number | null; currency: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of records) if (r.costCents != null) out[r.currency] = (out[r.currency] ?? 0) + r.costCents;
  return out;
}
