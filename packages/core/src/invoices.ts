import { isDateOnly } from "./dates.js";
import { addDays, zoneOption } from "./timezones.js";

/**
 * Invoices a company sends its own customers (a carrier bills the broker or customer it hauled
 * for; a broker bills its shipper). First version: create, save, track. All the rules live here
 * so the website and the phone app agree: money maths (whole cents, never floats of dollars),
 * invoice numbers, due dates, what may change in which status, and the checks before saving.
 */

export const INVOICE_STATUSES = ["unpaid", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABEL: Readonly<Record<InvoiceStatus, string>> = { unpaid: "Unpaid", paid: "Paid", void: "Void" };

export const INVOICE_CURRENCIES = ["USD", "CAD"] as const;
export type InvoiceCurrency = (typeof INVOICE_CURRENCIES)[number];

export function isInvoiceStatus(v: unknown): v is InvoiceStatus {
  return typeof v === "string" && (INVOICE_STATUSES as readonly string[]).includes(v);
}
export function isInvoiceCurrency(v: unknown): v is InvoiceCurrency {
  return typeof v === "string" && (INVOICE_CURRENCIES as readonly string[]).includes(v);
}

/** Sizes the API and the forms both keep to. */
export const INVOICE_LIMITS = {
  lines: 40,
  description: 200,
  reference: 60,
  name: 120,
  address: 400,
  email: 200,
  phone: 40,
  notes: 1000,
  paymentInstructions: 1500,
  prefix: 8,
  taxLabel: 24,
  /** One line or a whole invoice: under 100 million dollars, far inside a safe integer of cents. */
  amountCents: 9_999_999_999,
  quantity: 100_000,
  /** 100% as thousandths of a percent. */
  taxRateMilli: 100_000,
  dueDays: 365,
  nextNumber: 99_999_999
} as const;

// ---------- money ----------

/** One row of the invoice table. `unitCents` is the price of one; `quantity` may have decimals (hours, miles). */
export interface InvoiceLine {
  description: string;
  /** Load or trip number shown in its own column. */
  reference: string | null;
  /** The service date, YYYY-MM-DD. */
  date: string | null;
  quantity: number;
  unitCents: number;
}

/** A stored row: the line with its amount worked out once, so an old invoice never changes. */
export interface InvoiceLineWithAmount extends InvoiceLine {
  amountCents: number;
}

/** Quantity × price in whole cents (half a cent rounds up). */
export function lineAmountCents(line: Pick<InvoiceLine, "quantity" | "unitCents">): number {
  return Math.round(line.quantity * line.unitCents);
}

export interface InvoiceTotals {
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

/**
 * Subtotal, tax and total. The tax rate is in thousandths of a percent (13% = 13000,
 * 9.975% = 9975), so common Canadian rates are exact; tax is rounded once, on the subtotal.
 */
export function invoiceTotals(lines: readonly Pick<InvoiceLine, "quantity" | "unitCents">[], taxRateMilli = 0): InvoiceTotals {
  const subtotalCents = lines.reduce((sum, l) => sum + lineAmountCents(l), 0);
  const taxCents = Math.round((subtotalCents * Math.max(0, taxRateMilli)) / 100_000);
  return { subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}

/** "13%" or "9.975%" from thousandths of a percent. */
export function formatTaxRate(taxRateMilli: number): string {
  return `${Number((taxRateMilli / 1000).toFixed(3))}%`;
}

/** Thousandths of a percent from what a person typed ("13", "9.975%"); null when it isn't a rate from 0 to 100. */
export function parseTaxRate(text: string): number | null {
  const s = text.trim().replace(/%$/, "").trim();
  if (s === "") return 0;
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(s)) return null;
  const milli = Math.round(Number(s) * 1000);
  return milli <= INVOICE_LIMITS.taxRateMilli ? milli : null;
}

/** "$8,000.00" (negative: "-$12.50"). The currency code is added by the caller where it matters. */
export function formatMoney(cents: number): string {
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0 ? "-" : ""}$${whole}.${String(abs % 100).padStart(2, "0")}`;
}

/** Whole cents from what a person typed ("8,000", "$1250.5", "0.99"); null when it isn't an amount. */
export function parseMoney(text: string): number | null {
  const s = text.trim().replace(/^\$/, "").replace(/,/g, "").trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return cents <= INVOICE_LIMITS.amountCents ? cents : null;
}

/** The currency a new company starts with: Canadian dollars for a Canadian time zone, else US dollars. */
export function defaultInvoiceCurrency(timeZone: string | null | undefined): InvoiceCurrency {
  return timeZone && zoneOption(timeZone)?.region === "Canada" ? "CAD" : "USD";
}

// ---------- numbers ----------

export const DEFAULT_INVOICE_PREFIX = "INV";
export const DEFAULT_INVOICE_DIGITS = 4;
export const INVOICE_DIGIT_CHOICES = [3, 4, 5, 6] as const;

/** The prefix as stored: capital letters and digits only ("nc-" → "NC"), at most 8; may be empty. */
export function cleanInvoicePrefix(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, INVOICE_LIMITS.prefix);
}

/** "INV-0007": the company's prefix and the running number, zero-padded (longer numbers are never cut). */
export function formatInvoiceNumber(prefix: string, running: number, digits: number = DEFAULT_INVOICE_DIGITS): string {
  const n = String(Math.max(1, Math.floor(running))).padStart(Math.min(Math.max(digits, 1), 10), "0");
  const p = cleanInvoicePrefix(prefix);
  return p ? `${p}-${n}` : n;
}

// ---------- dates ----------

/** Payment terms a company picks from: days after the invoice date. */
export const INVOICE_TERMS = [0, 7, 15, 30, 45, 60, 90] as const;
export const DEFAULT_INVOICE_DUE_DAYS = 30;

/** "Due on receipt" or "Net 30". */
export function invoiceTermsLabel(dueDays: number): string {
  return dueDays <= 0 ? "Due on receipt" : `Net ${dueDays}`;
}

/** The due date for an invoice date and terms; the same day when due on receipt. */
export function invoiceDueDate(issueDate: string, dueDays: number): string {
  return addDays(issueDate, Math.max(0, Math.floor(dueDays)));
}

/** Unpaid and past its due date (the due day itself is not late). `today` is the company's calendar day. */
export function isInvoiceOverdue(invoice: { status: InvoiceStatus; dueDate: string | null }, today: string): boolean {
  return invoice.status === "unpaid" && !!invoice.dueDate && invoice.dueDate < today;
}

/** "08/26/2026" for the printed invoice, from YYYY-MM-DD. */
export function invoiceDateText(day: string | null | undefined): string {
  if (!day || !isDateOnly(day)) return "";
  const [y, m, d] = day.split("-");
  return `${m}/${d}/${y}`;
}

// ---------- status ----------

export const INVOICE_ACTIONS = ["pay", "unpay", "void"] as const;
export type InvoiceAction = (typeof INVOICE_ACTIONS)[number];

/**
 * The status after an action, or null when it isn't allowed. Unpaid ↔ Paid; only an unpaid
 * invoice can be voided (mark a paid one unpaid first), and a void invoice stays void: its
 * number is never given to another invoice.
 */
export function invoiceStatusAfter(status: InvoiceStatus, action: InvoiceAction): InvoiceStatus | null {
  if (action === "pay") return status === "unpaid" ? "paid" : null;
  if (action === "unpay") return status === "paid" ? "unpaid" : null;
  return status === "unpaid" ? "void" : null;
}

/** Only an unpaid invoice can be edited; paid and void ones are records. */
export function canEditInvoice(status: InvoiceStatus): boolean {
  return status === "unpaid";
}

/** Why an action is refused, in plain words. */
export function invoiceActionRefusal(status: InvoiceStatus, action: InvoiceAction): string {
  if (status === "void") return "This invoice is void and can't be changed.";
  if (action === "pay") return "This invoice is already marked paid.";
  if (action === "unpay") return "This invoice isn't marked paid.";
  return "Mark this invoice unpaid before you void it.";
}

// ---------- from a load ----------

/** "Toronto, ON" from "100 Front Street West, Toronto, ON M5J 1E3, Canada"; "Mississauga" from "6300 Kennedy Rd, Mississauga"; other short addresses stay as typed. */
export function townOfAddress(address: string): string {
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean);
  // A country at the end says nothing about the town.
  if (parts.length > 1 && /^(canada|usa|u\.?s\.?a?\.?|united states( of america)?|mexico|méxico)$/i.test(parts[parts.length - 1]!)) parts.pop();
  if (parts.length >= 2) {
    // "…, Toronto, ON M5J 1E3": the state or province leads the last part, the town is before it.
    const region = parts[parts.length - 1]!.split(" ")[0]!;
    if (/^[A-Z]{2,3}$/.test(region)) return `${parts[parts.length - 2]}, ${region}`;
    // "6300 Kennedy Rd, Mississauga": a street and a town.
    if (parts.length === 2 && /^\d/.test(parts[0]!) && !/\d/.test(parts[1]!)) return parts[1]!;
    if (parts.length >= 3) return parts[parts.length - 2]!;
  }
  return address.trim();
}

export interface InvoiceLoadFacts {
  reference: string;
  pickupAddress: string;
  deliveryAddress: string;
  /** YYYY-MM-DD in the company's zone: delivered, else the delivery appointment, else the pickup appointment. */
  serviceDate: string | null;
  /** The agreed price when the load carries one (loads have no rate field yet). */
  rateCents?: number | null;
}

/** The first line of an invoice made from a load: "Freight: Hamilton, ON → Ottawa, ON", its load number and date. */
export function invoiceLineFromLoad(load: InvoiceLoadFacts): InvoiceLine {
  const from = townOfAddress(load.pickupAddress);
  const to = townOfAddress(load.deliveryAddress);
  return {
    description: `Freight: ${from} → ${to}`.slice(0, INVOICE_LIMITS.description),
    reference: load.reference.slice(0, INVOICE_LIMITS.reference),
    date: load.serviceDate && isDateOnly(load.serviceDate) ? load.serviceDate : null,
    quantity: 1,
    unitCents: load.rateCents && load.rateCents > 0 ? Math.round(load.rateCents) : 0
  };
}

// ---------- checks before saving ----------

export interface InvoiceDraft {
  billToName: string;
  billToEmail?: string | null;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  taxRateMilli: number;
  lines: readonly InvoiceLine[];
}

export type InvoiceProblemField = "billToName" | "billToEmail" | "issueDate" | "dueDate" | "currency" | "taxRate" | "lines";

/** What is wrong with an invoice, by field, in plain words; empty when it can be saved. */
export function invoiceProblems(d: InvoiceDraft): Partial<Record<InvoiceProblemField, string>> {
  const out: Partial<Record<InvoiceProblemField, string>> = {};
  if (!d.billToName.trim()) out.billToName = "Enter who the invoice is for";
  const email = d.billToEmail?.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out.billToEmail = "Enter an email like billing@company.com";
  if (!isDateOnly(d.issueDate)) out.issueDate = "Pick the invoice date";
  if (d.dueDate !== null && !isDateOnly(d.dueDate)) out.dueDate = "Pick the due date";
  else if (d.dueDate !== null && isDateOnly(d.issueDate) && d.dueDate < d.issueDate) out.dueDate = "The due date can't be before the invoice date";
  if (!isInvoiceCurrency(d.currency)) out.currency = "Choose US or Canadian dollars";
  if (!Number.isInteger(d.taxRateMilli) || d.taxRateMilli < 0 || d.taxRateMilli > INVOICE_LIMITS.taxRateMilli) out.taxRate = "Tax is a percent from 0 to 100";
  if (!d.lines.length) out.lines = "Add at least one line";
  else if (d.lines.length > INVOICE_LIMITS.lines) out.lines = `An invoice holds up to ${INVOICE_LIMITS.lines} lines`;
  else {
    for (const l of d.lines) {
      if (!l.description.trim()) out.lines = "Every line needs a description";
      else if (!Number.isFinite(l.quantity) || l.quantity <= 0 || l.quantity > INVOICE_LIMITS.quantity) out.lines = "Quantity must be more than 0";
      else if (!Number.isInteger(l.unitCents) || l.unitCents < 0 || l.unitCents > INVOICE_LIMITS.amountCents) out.lines = "Enter each amount in dollars and cents";
      else if (l.date !== null && !isDateOnly(l.date)) out.lines = "Use a real date on every line";
      if (out.lines) break;
    }
    if (!out.lines && invoiceTotals(d.lines, 0).subtotalCents > INVOICE_LIMITS.amountCents) out.lines = "That total is too large for one invoice";
  }
  return out;
}

// ---------- the list ----------

export interface InvoiceListFacts {
  status: InvoiceStatus;
  dueDate: string | null;
  totalCents: number;
  currency: InvoiceCurrency;
}

/** The numbers above the invoice list: what is still owed (per currency, never added together) and how many are late. */
export function invoiceListSummary(invoices: readonly InvoiceListFacts[], today: string): { unpaid: { currency: InvoiceCurrency; cents: number; count: number }[]; overdueCount: number; paidCount: number; unpaidCount: number } {
  const owed = new Map<InvoiceCurrency, { cents: number; count: number }>();
  let overdueCount = 0;
  let paidCount = 0;
  let unpaidCount = 0;
  for (const i of invoices) {
    if (i.status === "paid") paidCount++;
    if (i.status !== "unpaid") continue;
    unpaidCount++;
    const cur = owed.get(i.currency) ?? { cents: 0, count: 0 };
    owed.set(i.currency, { cents: cur.cents + i.totalCents, count: cur.count + 1 });
    if (isInvoiceOverdue(i, today)) overdueCount++;
  }
  return { unpaid: INVOICE_CURRENCIES.filter((c) => owed.has(c)).map((c) => ({ currency: c, ...owed.get(c)! })), overdueCount, paidCount, unpaidCount };
}
