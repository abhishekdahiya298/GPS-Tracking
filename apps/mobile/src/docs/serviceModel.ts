/**
 * Service and repair records of a vehicle (N6 owner app, N7 driver app): what the app shows on
 * each row and what the add form checks before sending. Pure, unit-tested; the money and
 * who-may-remove rules are shared with the server (@rio-gps/core/vehicle-service).
 */
import { isDateOnly } from "@rio-gps/core/dates";
import { formatServiceCost, parseServiceCost, SERVICE_KIND_WORDS, type ServiceKind } from "@rio-gps/core/vehicle-service";

export interface ServiceRecord {
  id: string;
  kind: string;
  title: string;
  servicedOn: string;
  costCents: number | null;
  currency: string;
  vendor: string | null;
  odometerKm: number | null;
  note: string | null;
  hasFile: boolean;
  contentType: string | null;
  addedBy: { kind: "driver" | "team"; name: string | null };
  createdAt: string;
  /** Driver app: this driver can still remove it (their own, within a day). */
  canDelete?: boolean;
  /** Driver app: this driver added it (servers since 2026-12-16; older ones leave it out). */
  mine?: boolean;
}
export interface ServiceList {
  records: ServiceRecord[];
  totals: Record<string, number>;
}

export interface ServiceForm {
  kind: ServiceKind;
  title: string;
  servicedOn: string;
  cost: string;
  currency: "CAD" | "USD";
  vendor: string;
  odometer: string;
  note: string;
}

export const kindLabel = (kind: string): string => SERVICE_KIND_WORDS[kind as ServiceKind] ?? "Other";

/** "Thu, Dec 10, 2026" from a YYYY-MM-DD day (a calendar date: no time zone shifts it). */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

/** The second line of a row: "Repair · Thu, Dec 10, 2026 · 401 Truck Repair · added by Priya (driver)". */
export function serviceSub(r: Pick<ServiceRecord, "kind" | "servicedOn" | "vendor" | "addedBy">): string {
  const who = r.addedBy.kind === "driver" ? `added by ${r.addedBy.name ?? "the driver"} (driver)` : r.addedBy.name ? `added by ${r.addedBy.name}` : null;
  return [kindLabel(r.kind), dayLabel(r.servicedOn), r.vendor, who].filter(Boolean).join(" · ");
}

/** "$1,240.50" (with "USD" when the company keeps both); "No amount" when none was given. */
export function costLabel(r: Pick<ServiceRecord, "costCents" | "currency">, showCurrency = false): string {
  const c = formatServiceCost(r.costCents);
  return c ? (showCurrency ? `${c} ${r.currency}` : c) : "No amount";
}

/** "Total $1,620.50" or, with two currencies, "Total $1,620.50 CAD · $40.00 USD". Null with no amounts. */
export function totalsLabel(totals: Record<string, number>): string | null {
  const keys = Object.keys(totals).sort();
  if (!keys.length) return null;
  return `Total ${keys.map((k) => `${formatServiceCost(totals[k]!)}${keys.length > 1 ? ` ${k}` : ""}`).join(" · ")}`;
}

/** Plain words for what is wrong with the form; null = ready to send. */
export function checkServiceForm(f: ServiceForm, today: string): string | null {
  if (!f.title.trim()) return "Say what it is for, like \"Tire shop invoice\" or \"Brake chamber replaced\".";
  if (!isDateOnly(f.servicedOn)) return "Enter the date as YYYY-MM-DD, like 2026-12-10.";
  if (f.servicedOn > today) return "The date can't be in the future.";
  if (Number.isNaN(parseServiceCost(f.cost))) return "Enter the cost as an amount, like 1240.50.";
  if (f.odometer.trim() && !/^\d{1,7}$/.test(f.odometer.trim())) return "Enter the odometer as a whole number.";
  return null;
}

/** The text fields the server reads (empty ones left out). */
export function serviceFields(f: ServiceForm): Record<string, string> {
  const out: Record<string, string> = { kind: f.kind, title: f.title.trim(), servicedOn: f.servicedOn, currency: f.currency };
  if (f.cost.trim()) out.cost = f.cost.trim();
  if (f.vendor.trim()) out.vendor = f.vendor.trim();
  if (f.odometer.trim()) out.odometerKm = f.odometer.trim();
  if (f.note.trim()) out.note = f.note.trim();
  return out;
}
