import { estimateMonthCost, isMapItem, isMapProvider, shareOfCost, type CostLine, type MapItem, type MapProvider, type UsageTotal } from "@rio-gps/core/map-usage";
import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { logger } from "./logger";
import { getReadyRedisPublisher } from "./redis";

/**
 * Counts map and address lookups that cost money or use a limited allowance, per company, person
 * and driver, so RIO can see its map bill coming and charge add-ons later (Console → Map usage).
 *
 * meter() is fire-and-forget and never slows or fails the lookup: one Redis HINCRBY. Every few
 * minutes flushMapUsage() moves the counts into map_usage (one row per day, company, person,
 * driver, provider and item). Without Redis the count goes straight to Postgres.
 * Only real calls to a provider are counted; answers from our own cache are free and not counted.
 */
export interface UsageOwner {
  organizationId: string | null;
  userId?: string | null;
  driverId?: string | null;
}

const NONE = "-";
const keyFor = (day: string) => `mapuse:${day}`;
const today = (now = new Date()) => now.toISOString().slice(0, 10);

/** Counts `n` uses. Never throws, never awaited by callers that are answering a person. */
export function meter(owner: UsageOwner | null | undefined, provider: MapProvider, item: MapItem, n = 1, now = new Date()): void {
  void meterNow(owner ?? null, provider, item, n, now).catch((err: unknown) => logger.warn("map_usage.meter_failed", { provider, item }, err));
}

/** The same, awaitable (tests, and code that has nothing else to do). */
export async function meterNow(owner: UsageOwner | null, provider: MapProvider, item: MapItem, n = 1, now = new Date()): Promise<void> {
  if (n <= 0) return;
  const field = [owner?.organizationId ?? NONE, owner?.userId ?? NONE, owner?.driverId ?? NONE, provider, item].join("|");
  const day = today(now);
  try {
    const redis = await getReadyRedisPublisher(500);
    const key = keyFor(day);
    await redis.multi().hincrby(key, field, n).expire(key, 8 * 86_400).exec();
    return;
  } catch {
    // No Redis: count straight into the table.
  }
  await addCounts(day, [[field, n]]);
}

const uuidOrNull = (v: string) => (v === NONE || !/^[0-9a-f-]{36}$/i.test(v) ? null : v);

async function addCounts(day: string, rows: [string, number][]): Promise<number> {
  let added = 0;
  for (const [field, n] of rows) {
    const [org, user, driver, provider, item] = field.split("|");
    if (!isMapProvider(provider) || !isMapItem(item) || !Number.isFinite(n) || n <= 0) continue;
    await getDb().execute(sql`
      insert into map_usage (day, organization_id, user_id, driver_id, provider, item, count)
      select ${day}::date, o.id, ${uuidOrNull(user ?? NONE)}::uuid, ${uuidOrNull(driver ?? NONE)}::uuid, ${provider}, ${item}, ${n}
        from (select ${uuidOrNull(org ?? NONE)}::uuid as wanted) w
        left join organizations o on o.id = w.wanted
      on conflict (day, coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(driver_id, '00000000-0000-0000-0000-000000000000'::uuid), provider, item)
      do update set count = map_usage.count + excluded.count
    `);
    added += n;
  }
  return added;
}

/**
 * Moves Redis counts into map_usage. Each day's hash is renamed first (atomic), so counts made
 * while flushing go to a fresh hash and nothing is counted twice. Returns the number of uses moved.
 */
export async function flushMapUsage(now = new Date()): Promise<number> {
  let redis;
  try {
    redis = await getReadyRedisPublisher();
  } catch {
    return 0;
  }
  let moved = 0;
  // Today and the last few days (a flush that failed earlier is picked up later).
  for (let d = 0; d < 7; d++) {
    const day = today(new Date(now.getTime() - d * 86_400_000));
    const key = keyFor(day);
    const work = `${key}:flush:${now.getTime()}`;
    try {
      if (!(await redis.exists(key))) continue;
      await redis.rename(key, work);
    } catch {
      continue;
    }
    const all = await redis.hgetall(work);
    try {
      moved += await addCounts(day, Object.entries(all).map(([f, v]) => [f, Number(v)]));
      await redis.del(work);
    } catch (err) {
      // Put the counts back so the next flush tries again.
      for (const [f, v] of Object.entries(all)) await redis.hincrby(key, f, Number(v));
      await redis.del(work);
      logger.warn("map_usage.flush_failed", { day }, err);
    }
  }
  return moved;
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Every 5 minutes: counts from Redis into Postgres. */
export function startMapUsageScheduler(intervalMs = 5 * 60_000) {
  if (timer) return;
  timer = setInterval(() => void flushMapUsage().catch((err) => logger.warn("map_usage.flush_run_failed", {}, err)), intervalMs);
  timer.unref?.();
}

// ---------- reading (console) ----------

/** First and last day (UTC) of a "YYYY-MM" month. */
export function monthRange(period: string): { from: string; to: string } {
  const [y, m] = period.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, "0")}` };
}

/** Platform-wide totals for a month by provider and item. */
export async function monthTotals(period: string): Promise<UsageTotal[]> {
  const { from, to } = monthRange(period);
  const rows = await getDb().execute<{ provider: string; item: string; count: number }>(
    sql`select provider, item, sum(count)::int as count from map_usage where day between ${from}::date and ${to}::date group by provider, item order by provider, item`
  );
  return [...rows].filter((r) => isMapProvider(r.provider) && isMapItem(r.item)).map((r) => ({ provider: r.provider as MapProvider, item: r.item as MapItem, count: r.count }));
}

export interface OrgUsage {
  organizationId: string | null;
  name: string;
  totals: UsageTotal[];
  uses: number;
  /** This company's share of RIO's estimated provider bill (cents). */
  costCents: number;
}

/** Each company's month: totals and its share of the estimated provider bill. */
export async function usageByOrganization(period: string): Promise<{ lines: CostLine[]; orgs: OrgUsage[] }> {
  const { from, to } = monthRange(period);
  const lines = estimateMonthCost(await monthTotals(period));
  const rows = await getDb().execute<{ organization_id: string | null; name: string | null; provider: string; item: string; count: number }>(sql`
    select u.organization_id, o.name, u.provider, u.item, sum(u.count)::int as count
      from map_usage u left join organizations o on o.id = u.organization_id
     where u.day between ${from}::date and ${to}::date
     group by u.organization_id, o.name, u.provider, u.item
  `);
  const byOrg = new Map<string, OrgUsage>();
  for (const r of rows) {
    if (!isMapProvider(r.provider) || !isMapItem(r.item)) continue;
    const k = r.organization_id ?? NONE;
    const o = byOrg.get(k) ?? { organizationId: r.organization_id, name: r.name ?? "Platform (no customer)", totals: [], uses: 0, costCents: 0 };
    o.totals.push({ provider: r.provider, item: r.item, count: r.count });
    o.uses += r.count;
    byOrg.set(k, o);
  }
  const orgs = [...byOrg.values()].map((o) => ({ ...o, costCents: shareOfCost(o.totals, lines) })).sort((a, b) => b.costCents - a.costCents || b.uses - a.uses);
  return { lines, orgs };
}

export interface PersonUsage {
  userId: string | null;
  driverId: string | null;
  name: string;
  totals: UsageTotal[];
  uses: number;
}

/** One company's month by person and driver. */
export async function usageByPerson(organizationId: string, period: string): Promise<PersonUsage[]> {
  const { from, to } = monthRange(period);
  const rows = await getDb().execute<{ user_id: string | null; driver_id: string | null; user_name: string | null; email: string | null; driver_name: string | null; provider: string; item: string; count: number }>(sql`
    select u.user_id, u.driver_id, us.name as user_name, us.email, d.name as driver_name, u.provider, u.item, sum(u.count)::int as count
      from map_usage u
      left join users us on us.id = u.user_id
      left join drivers d on d.id = u.driver_id and d.organization_id = u.organization_id
     where u.organization_id = ${organizationId} and u.day between ${from}::date and ${to}::date
     group by u.user_id, u.driver_id, us.name, us.email, d.name, u.provider, u.item
  `);
  const out = new Map<string, PersonUsage>();
  for (const r of rows) {
    if (!isMapProvider(r.provider) || !isMapItem(r.item)) continue;
    const k = `${r.user_id ?? NONE}|${r.driver_id ?? NONE}`;
    const name = r.driver_name ? `${r.driver_name} (driver)` : (r.user_name ?? r.email ?? (r.user_id ? "Removed user" : "Automatic (no person)"));
    const p = out.get(k) ?? { userId: r.user_id, driverId: r.driver_id, name, totals: [], uses: 0 };
    p.totals.push({ provider: r.provider, item: r.item, count: r.count });
    p.uses += r.count;
    out.set(k, p);
  }
  return [...out.values()].sort((a, b) => b.uses - a.uses);
}

/** One company's month by provider and item. */
export async function orgMonthTotals(organizationId: string, period: string): Promise<UsageTotal[]> {
  const { from, to } = monthRange(period);
  const rows = await getDb().execute<{ provider: string; item: string; count: number }>(
    sql`select provider, item, sum(count)::int as count from map_usage where organization_id = ${organizationId} and day between ${from}::date and ${to}::date group by provider, item order by provider, item`
  );
  return [...rows].filter((r) => isMapProvider(r.provider) && isMapItem(r.item)).map((r) => ({ provider: r.provider as MapProvider, item: r.item as MapItem, count: r.count }));
}

/** One company's count of an item this month (for caps). */
export async function orgMonthCount(organizationId: string, provider: MapProvider, item: MapItem, now = new Date()): Promise<number> {
  const { from, to } = monthRange(now.toISOString().slice(0, 7));
  const [r] = await getDb().execute<{ n: number }>(
    sql`select coalesce(sum(count), 0)::int as n from map_usage where organization_id = ${organizationId} and provider = ${provider} and item = ${item} and day between ${from}::date and ${to}::date`
  );
  // Plus what's still waiting in Redis for today.
  let pending = 0;
  try {
    const redis = await getReadyRedisPublisher(500);
    const all = await redis.hgetall(keyFor(today(now)));
    for (const [f, v] of Object.entries(all)) {
      const [org, , , p, i] = f.split("|");
      if (org === organizationId && p === provider && i === item) pending += Number(v);
    }
  } catch {
    // no Redis: nothing pending
  }
  return (r?.n ?? 0) + pending;
}
