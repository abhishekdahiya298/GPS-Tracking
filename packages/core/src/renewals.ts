/**
 * Renewal reminders (registration, insurance, inspection…): state from calendar days only.
 * `today` and `dueDate` are local day keys ("YYYY-MM-DD") in the organization's time zone,
 * so a renewal due "Oct 31" is valid through the end of Oct 31 there.
 */
export const RENEWAL_TYPES = ["registration", "insurance", "inspection", "permit", "licence", "other"] as const;
export type RenewalType = (typeof RENEWAL_TYPES)[number];
export const RENEWAL_TYPE_LABEL: Record<RenewalType, string> = {
  registration: "Registration / plate",
  insurance: "Insurance",
  inspection: "Safety inspection",
  permit: "Permit",
  licence: "Driver's licence",
  other: "Other"
};

export type RenewalState = "ok" | "due_soon" | "overdue";
export interface RenewalStatus {
  state: RenewalState;
  /** Whole days until the due date; 0 = due today, negative = days overdue. */
  daysRemaining: number;
}

const dayNumber = (key: string) => Math.round(Date.parse(`${key}T12:00:00Z`) / 86_400_000);

export function renewalStatus(dueDate: string, remindDays: number, today: string): RenewalStatus {
  const daysRemaining = dayNumber(dueDate) - dayNumber(today);
  return { state: daysRemaining < 0 ? "overdue" : daysRemaining <= remindDays ? "due_soon" : "ok", daysRemaining };
}

/** "in 12 days", "today", "3 days ago". */
export function renewalDueText(daysRemaining: number): string {
  if (daysRemaining === 0) return "today";
  if (daysRemaining === 1) return "tomorrow";
  if (daysRemaining === -1) return "yesterday";
  return daysRemaining > 0 ? `in ${daysRemaining} days` : `${-daysRemaining} days ago`;
}

/** Kept documents (truck registration, driver's licence…): how an expiry date reads on a row. */
export type DocumentExpiryState = "valid" | "expiring" | "expired";
export interface DocumentExpiry {
  state: DocumentExpiryState;
  /** Whole days until the expiry date; 0 = expires today (still valid), negative = expired. */
  daysRemaining: number;
}

/** Days before the expiry date when a document turns amber ("Expires in 12 days"). */
export const DOCUMENT_EXPIRING_DAYS = 30;

/** `expiresOn` and `today` are local day keys ("YYYY-MM-DD") in the company's time zone. */
export function documentExpiry(expiresOn: string, today: string, soonDays = DOCUMENT_EXPIRING_DAYS): DocumentExpiry {
  const { state, daysRemaining } = renewalStatus(expiresOn, soonDays, today);
  return { state: state === "overdue" ? "expired" : state === "due_soon" ? "expiring" : "valid", daysRemaining };
}

/**
 * Plain words for the pill: "Valid until Dec 2027", "Expires in 12 days", "Expires today", "Expired".
 * `untilLabel` is the expiry month in the company's date format (e.g. "Dec 2027").
 */
export function documentExpiryText(expiry: DocumentExpiry, untilLabel: string): string {
  if (expiry.state === "expired") return "Expired";
  if (expiry.state === "expiring") return `Expires ${renewalDueText(expiry.daysRemaining)}`;
  return `Valid until ${untilLabel}`;
}
