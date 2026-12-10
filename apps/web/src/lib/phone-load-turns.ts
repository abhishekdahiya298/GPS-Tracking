import { phoneLoadTurn, type LoadStatus, type PhoneQueueLoad } from "@rio-gps/core/loads";
import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { logger } from "./logger";

/**
 * Whose turn it is on each of these phones (core phoneLoadTurn): every open load naming the phone,
 * in any company, phone- or truck-tracked. `now` = loads the phone tracks now, `later` = loads the
 * driver has that wait their turn ("Starts later"; no position, no ETA, no alerts). Ids only: a
 * company never learns anything about another company's loads from this.
 */
export async function phoneLoadTurns(phones: readonly string[]): Promise<{ now: Set<string>; later: Set<string> }> {
  const out = { now: new Set<string>(), later: new Set<string>() };
  const list = [...new Set(phones.filter(Boolean))];
  if (!list.length) return out;
  const rows = await getDb().execute<{ id: string; phone: string; status: LoadStatus; tracking_mode: "phone" | "vehicle"; taken: boolean; pickup_appointment_at: Date | null; created_at: Date }>(sql`
    select l.id, l.driver_phone as phone, l.status, l.tracking_mode, l.pickup_appointment_at, l.created_at,
           (l.accepted_at is not null or exists (
             select 1 from drivers d where d.organization_id = l.organization_id and d.phone = l.driver_phone and d.status = 'active' and d.app_link = 'active'
           )) as taken
    from loads l join organizations o on o.id = l.organization_id and o.status = 'active'
    where l.driver_phone in (${sql.join(list.map((p) => sql`${p}`), sql`, `)})
      and l.status in ('invited', 'tracking', 'at_pickup', 'in_transit', 'at_delivery')`);
  const byPhone = new Map<string, PhoneQueueLoad[]>();
  for (const r of rows) {
    const q = byPhone.get(r.phone) ?? [];
    q.push({ id: r.id, status: r.status, trackingMode: r.tracking_mode, taken: Boolean(r.taken), pickupAppointmentAt: r.pickup_appointment_at, createdAt: r.created_at });
    byPhone.set(r.phone, q);
  }
  for (const q of byPhone.values()) {
    const t = phoneLoadTurn(q);
    for (const id of t.now) out.now.add(id);
    for (const id of t.later) out.later.add(id);
  }
  return out;
}

/** Phone loads among these rows that wait their turn (core phoneLoadTurn). Never fails the list. */
export async function laterPhoneLoads(rows: { trackingMode: string; status: string; driverPhone: string | null }[]): Promise<Set<string>> {
  const phones = rows.filter((r) => r.trackingMode === "phone" && r.driverPhone && (r.status === "invited" || r.status === "tracking")).map((r) => r.driverPhone as string);
  if (!phones.length) return new Set();
  return (await phoneLoadTurns(phones).catch((err) => {
    logger.error("loads.phone_turns_failed", {}, err);
    return { later: new Set<string>() };
  })).later;
}
