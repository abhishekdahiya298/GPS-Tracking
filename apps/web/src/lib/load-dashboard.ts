import { localDay } from "@rio-gps/core";
import { addDays } from "@rio-gps/core/timezones";
import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { isLoadLate, needsAttention } from "./load-meta";
import { listLoads, type LoadSummaryDto } from "./loads";

/** Arrived up to this long after the appointment still counts as on time. */
const ON_TIME_GRACE_MIN = 15;

export type LoadAttentionReason = "late" | "no_signal" | "paused";

export interface LoadDashboard {
  active: number;
  /** The active loads themselves (same list as the Loads page), for maps and lists. */
  loads: LoadSummaryDto[];
  counts: { waiting: number; toPickup: number; inTransit: number; atDelivery: number; attention: number };
  /** Late, silent or paused loads, worst first (late by most, then silent, then paused). */
  attention: { load: LoadSummaryDto; reason: LoadAttentionReason }[];
  /** Pickups and deliveries with an appointment today (organization's day), soonest first. */
  today: { middleIndex?: number; load: LoadSummaryDto; stop: "pickup" | "delivery"; at: string }[];
  /** Deliveries per local day, oldest first, zero-filled. */
  delivered: { day: string; count: number }[];
  month: { delivered: number; withAppointment: number; onTime: number };
}

/**
 * Everything the Loads dashboard shows, in one pass: the active loads (already loaded for the
 * Loads list, so the same rules decide "late" and "no signal") plus two small aggregate queries.
 */
export async function getLoadDashboard(organizationId: string, timeZone: string, now = new Date(), days = 14): Promise<LoadDashboard> {
  const today = localDay(now.getTime(), timeZone);
  const firstDay = addDays(today, -(days - 1));
  const monthStart = `${today.slice(0, 7)}-01`;
  const db = getDb();
  const [active, perDay, [month]] = await Promise.all([
    listLoads(organizationId, { filter: "active" }, now),
    db.execute<{ day: string; n: number }>(sql`
      select (ended_at at time zone ${timeZone})::date::text as day, count(*)::int as n
      from loads
      where organization_id = ${organizationId} and status = 'delivered'
        and ended_at >= (${firstDay}::date)::timestamp at time zone ${timeZone}
      group by 1`),
    db.execute<{ delivered: number; with_appt: number; on_time: number }>(sql`
      select count(*)::int as delivered,
        count(*) filter (where l.delivery_appointment_at is not null)::int as with_appt,
        count(*) filter (where l.delivery_appointment_at is not null and arr.at <= l.delivery_appointment_at + make_interval(mins => ${ON_TIME_GRACE_MIN}))::int as on_time
      from loads l
      left join lateral (
        select min(e.at) as at from load_events e where e.load_id = l.id and e.type = 'arrived_delivery' and (jsonb_array_length(l.intermediate_stops) = 0 or (e.detail->>'stopIndex')::int = jsonb_array_length(l.intermediate_stops) + 1)
      ) arr on true
      where l.organization_id = ${organizationId} and l.status = 'delivered'
        and l.ended_at >= (${monthStart}::date)::timestamp at time zone ${timeZone}`)
  ]);

  const reason = (l: LoadSummaryDto): LoadAttentionReason | null => (isLoadLate(l) ? "late" : l.stale ? "no_signal" : l.sharingStopped ? "paused" : null);
  const attention = active
    .filter((l) => needsAttention(l))
    .map((l) => ({ load: l, reason: reason(l)! }))
    .sort((a, b) => {
      const order = { late: 0, no_signal: 1, paused: 2 } as const;
      return order[a.reason] - order[b.reason] || (b.load.eta?.lateByMinutes ?? 0) - (a.load.eta?.lateByMinutes ?? 0);
    });

  const stops: LoadDashboard["today"] = [];
  for (const l of active) {
    l.intermediateStops.forEach((s, i) => {
      if (i + 1 >= l.stopIndex && s.appointmentAt && localDay(Date.parse(s.appointmentAt), timeZone) === today)
        stops.push({ load: l, middleIndex: i, stop: s.kind, at: s.appointmentAt });
    });
    const pickupPending = !l.stopIndex && (l.status === "invited" || l.status === "tracking" || l.status === "at_pickup");
    if (pickupPending && l.pickup.appointmentAt && localDay(Date.parse(l.pickup.appointmentAt), timeZone) === today) stops.push({ load: l, stop: "pickup", at: l.pickup.appointmentAt });
    if (l.delivery.appointmentAt && localDay(Date.parse(l.delivery.appointmentAt), timeZone) === today) stops.push({ load: l, stop: "delivery", at: l.delivery.appointmentAt });
  }
  stops.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const byDay = new Map(perDay.map((r) => [r.day, r.n]));
  const delivered = Array.from({ length: days }, (_, i) => {
    const day = addDays(firstDay, i);
    return { day, count: byDay.get(day) ?? 0 };
  });

  return {
    active: active.length,
    loads: active,
    counts: {
      waiting: active.filter((l) => l.status === "invited").length,
      toPickup: active.filter((l) => l.status === "tracking" || l.status === "at_pickup").length,
      inTransit: active.filter((l) => l.status === "in_transit").length,
      atDelivery: active.filter((l) => l.status === "at_delivery").length,
      attention: attention.length
    },
    attention,
    today: stops,
    delivered,
    month: { delivered: month?.delivered ?? 0, withAppointment: month?.with_appt ?? 0, onTime: month?.on_time ?? 0 }
  };
}

export interface CarrierStat {
  carrier: string;
  loads: number;
  delivered: number;
  /** Delivered loads with a delivery appointment, and those that arrived on time. */
  withAppointment: number;
  onTime: number;
  /** Loads tracked by a vehicle tracker rather than the driver's phone. */
  byTracker: number;
  /** Delivered loads that have a signed BOL / POD. */
  pods: number;
}

/** Loads created in the last `days` days, grouped by carrier, busiest first. */
export async function getCarrierStats(organizationId: string, now = new Date(), days = 30, limit = 6): Promise<CarrierStat[]> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const rows = await getDb().execute<{ carrier: string; loads: number; delivered: number; with_appt: number; on_time: number; by_tracker: number; pods: number }>(sql`
    select coalesce(nullif(trim(l.carrier_name), ''), 'No carrier') as carrier,
      count(*)::int as loads,
      count(*) filter (where l.status = 'delivered')::int as delivered,
      count(*) filter (where l.status = 'delivered' and l.delivery_appointment_at is not null)::int as with_appt,
      count(*) filter (where l.status = 'delivered' and l.delivery_appointment_at is not null and arr.at <= l.delivery_appointment_at + make_interval(mins => ${ON_TIME_GRACE_MIN}))::int as on_time,
      count(*) filter (where l.vehicle_id is not null)::int as by_tracker,
      count(*) filter (where l.status = 'delivered' and exists (
        select 1 from load_documents d where d.load_id = l.id and d.organization_id = ${organizationId} and d.item_key = 'delivery_pod'))::int as pods
    from loads l
    left join lateral (
      select min(e.at) as at from load_events e where e.load_id = l.id and e.type = 'arrived_delivery' and (jsonb_array_length(l.intermediate_stops) = 0 or (e.detail->>'stopIndex')::int = jsonb_array_length(l.intermediate_stops) + 1)
    ) arr on true
    where l.organization_id = ${organizationId} and l.created_at >= ${since}::timestamptz and l.status <> 'cancelled'
    group by 1
    order by 2 desc, 1
    limit ${limit}`);
  return rows.map((r) => ({ carrier: r.carrier, loads: r.loads, delivered: r.delivered, withAppointment: r.with_appt, onTime: r.on_time, byTracker: r.by_tracker, pods: r.pods }));
}

export interface LoadActivity {
  id: number;
  loadId: string;
  reference: string;
  type: string;
  at: string;
  actorName: string | null;
  driverName: string | null;
  carrierName: string | null;
}

/** The newest things that happened on this organization's loads (A45 "Latest activity"). */
export async function getLoadActivity(organizationId: string, limit = 6): Promise<LoadActivity[]> {
  const rows = await getDb().execute<{ id: number; load_id: string; reference: string; type: string; at: Date | string; actor: string | null; driver_name: string | null; carrier_name: string | null }>(sql`
    select e.id, e.load_id, l.reference, e.type, e.at, u.name as actor, l.driver_name, l.carrier_name
    from load_events e
    join loads l on l.id = e.load_id and l.organization_id = ${organizationId}
    left join users u on u.id = e.actor_user_id
    where e.organization_id = ${organizationId} and e.type <> 'updated'
    order by e.at desc, e.id desc
    limit ${limit}`);
  return rows.map((r) => ({ id: Number(r.id), loadId: r.load_id, reference: r.reference, type: r.type, at: new Date(r.at).toISOString(), actorName: r.actor, driverName: r.driver_name, carrierName: r.carrier_name }));
}
