/** Team driver (a second, equal driver on a load): what the form holds and what it sends. Pure, unit-tested. */
import { checkPhone } from "@rio-gps/core/phone";

export interface TeamValue {
  name: string | null;
  /** As typed (brokers) or E.164 (a picked driver); empty = no second driver. */
  phone: string;
}
export const NO_TEAM: TeamValue = { name: null, phone: "" };

/** What to send: both null with no second driver, else the E.164 number; "bad" when the number isn't one. */
export function teamPayload(v: TeamValue): { coDriverName: string | null; coDriverPhone: string | null } | "bad" {
  if (!v.phone.trim()) return { coDriverName: null, coDriverPhone: null };
  const c = checkPhone(v.phone);
  if (!c.ok) return "bad";
  return { coDriverName: v.name?.trim() || null, coDriverPhone: c.e164 };
}
