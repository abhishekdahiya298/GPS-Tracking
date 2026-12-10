import { planMenuOf, type PlanMenu } from "@rio-gps/core";
import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { customerScope } from "./customer-scope";

/**
 * Plan-side numbers for the platform overview (C01): customers per plan, trials and new sign-ups,
 * a row per customer with what they use, and how many trackers reported each day.
 * "Hide demo accounts" leaves demo / test customers out, like the rest of the overview.
 */
export interface PlanSlice {
  planName: string;
  menu: PlanMenu;
  customers: number;
}
export interface TrialRow {
  id: string;
  name: string;
  planName: string;
  endsAt: string;
}
export interface CustomerRow {
  id: string;
  name: string;
  status: string;
  planName: string | null;
  menu: PlanMenu;
  onTrial: boolean;
  trackers: number;
  trackersOnline: number;
  drivers: number;
  members: number;
  lastActiveAt: string | null;
}
export interface PlatformPlanStats {
  byPlan: PlanSlice[];
  trials: TrialRow[];
  signups7d: number;
  onTrial: number;
  customers: CustomerRow[];
  /** Oldest first: trackers that moved or reported that day, last 14 days. */
  trackerDays: { day: string; reporting: number }[];
}

export async function getPlatformPlanStats(onlineThresholdSeconds: number, now = new Date(), hideDemo = false): Promise<PlatformPlanStats> {
  const db = getDb();
  const at = now.toISOString();
  const nd = customerScope(hideDemo);
  const [rows, [counts], days] = await Promise.all([
    db.execute<{
      id: string;
      name: string;
      status: string;
      plan_name: string | null;
      options: { menu?: unknown; loadsInMenu?: unknown } | null;
      trial_ends_at: Date | null;
      trackers: number;
      online: number;
      drivers: number;
      members: number;
      last_active: Date | null;
    }>(sql`
      select o.id, o.name, o.status, s.plan_name, p.options, s.trial_ends_at,
        (select count(*)::int from gps_devices d where d.organization_id = o.id and d.kind = 'tracker' and d.status = 'active') as trackers,
        (select count(*)::int from gps_devices d where d.organization_id = o.id and d.kind = 'tracker' and d.status = 'active'
           and d.last_seen_at > ${at}::timestamptz - make_interval(secs => ${onlineThresholdSeconds})) as online,
        (select count(*)::int from drivers dr where dr.organization_id = o.id and dr.status = 'active') as drivers,
        (select count(*)::int from memberships m join users u on u.id = m.user_id where m.organization_id = o.id and not u.is_super_admin) as members,
        (select max(se.created_at) from sessions se join memberships m on m.user_id = se.user_id join users u on u.id = m.user_id
           where m.organization_id = o.id and not u.is_super_admin) as last_active
      from organizations o
      left join subscriptions s on s.organization_id = o.id and s.ended_at is null
      left join plans p on p.id = s.plan_id
      where o.status <> 'archived' and ${nd}
      order by last_active desc nulls last, o.created_at desc`),
    db.execute<{ signups: number }>(sql`select count(*)::int as signups from organizations o where o.created_at > ${at}::timestamptz - interval '7 days' and o.status <> 'archived' and ${nd}`),
    db.execute<{ day: string; reporting: number }>(sql`
      select g.day::date::text as day, coalesce(count(distinct ds.device_id), 0)::int as reporting
      from generate_series((${at}::timestamptz - interval '13 days')::date, ${at}::timestamptz::date, interval '1 day') as g(day)
      left join device_daily_stats ds on ds.day = g.day::date and (ds.trips > 0 or ds.distance_m > 0)
        and exists (select 1 from organizations o where o.id = ds.organization_id and ${nd})
      group by g.day order by g.day`)
  ]);

  const customers: CustomerRow[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status,
    planName: r.plan_name,
    menu: planMenuOf(r.options),
    onTrial: !!r.trial_ends_at && new Date(r.trial_ends_at) > now,
    trackers: r.trackers,
    trackersOnline: r.online,
    drivers: r.drivers,
    members: r.members,
    lastActiveAt: r.last_active ? new Date(r.last_active).toISOString() : null
  }));
  const slices = new Map<string, PlanSlice>();
  for (const c of customers) {
    const key = c.planName ?? "No plan";
    const s = slices.get(key) ?? { planName: key, menu: c.menu, customers: 0 };
    s.customers += 1;
    slices.set(key, s);
  }
  const trials = rows
    .filter((r) => r.trial_ends_at && new Date(r.trial_ends_at) > now)
    .map((r) => ({ id: r.id, name: r.name, planName: r.plan_name ?? "", endsAt: new Date(r.trial_ends_at!).toISOString() }))
    .sort((a, b) => a.endsAt.localeCompare(b.endsAt));
  return {
    byPlan: [...slices.values()].sort((a, b) => b.customers - a.customers),
    trials,
    signups7d: counts?.signups ?? 0,
    onTrial: trials.length,
    customers,
    trackerDays: days.map((d) => ({ day: d.day, reporting: d.reporting }))
  };
}
