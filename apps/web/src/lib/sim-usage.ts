import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { fetchHologramDailyUsage, fetchHologramSessions, isHologramConfigured } from "./hologram";
import type { SimEvidence } from "./tracker-diagnostics-model";
import { logger } from "./logger";
import { summarise, type Pricing, type SimUsage } from "./sim-usage-model";

export { formatBytes, MB, type SimUsage } from "./sim-usage-model";

/**
 * SIM data usage and what it costs, per SIM, from each SIM provider's own usage report.
 *
 * Provider-neutral: every provider is an adapter that returns bytes per SIM (ICCID) per day.
 * Hologram is the only one today; adding another carrier (Simbase, 1NCE, …) means adding an
 * adapter to PROVIDERS with its prices. SIMs are matched to trackers by ICCID through sim_cards,
 * so a tracker keeps its usage history label whichever carrier its SIM comes from.
 *
 * Read live from the providers and cached for 30 minutes (no copy kept in RIO's database).
 */

interface Provider {
  id: string;
  name: string;
  configured(): boolean;
  pricing(): Pricing;
  dailyUsage(from: Date, to: Date): Promise<{ iccid: string; date: string; bytes: number }[]>;
  /** What the provider saw from one SIM since an instant (null: SIM not found there). */
  sessionsSince?(iccid: string, since: Date): Promise<SimEvidence | null>;
}

const centsFromEnv = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 && process.env[name] !== "" && process.env[name] !== undefined ? v : fallback;
};

/** Hologram Global G3 Standard Flat Rate: $1 per SIM per month + $0.03 per MB (override by env). */
const PROVIDERS: Provider[] = [
  {
    id: "hologram",
    name: "Hologram",
    configured: isHologramConfigured,
    pricing: () => ({ perSimMonthCents: centsFromEnv("HOLOGRAM_PRICE_PER_SIM_CENTS", 100), perMbCents: centsFromEnv("HOLOGRAM_PRICE_PER_MB_CENTS", 3), plan: "Global G3 Standard Flat Rate" }),
    dailyUsage: fetchHologramDailyUsage,
    sessionsSince: fetchHologramSessions
  }
];

export function providerPricing(provider: string | null): Pricing | null {
  return PROVIDERS.find((p) => p.id === provider)?.pricing() ?? null;
}

const DAY = 86_400_000;
const CACHE_MS = 30 * 60_000;
let cache: { at: number; data: Map<string, SimUsage>; errors: string[] } | null = null;
let inflight: Promise<{ data: Map<string, SimUsage>; errors: string[] }> | null = null;

/** Tests reset the cache. */
export function clearSimUsageCacheForTests() {
  cache = null;
  inflight = null;
  evidenceCache.clear();
}

const EVIDENCE_CACHE_MS = 5 * 60_000;
const evidenceCache = new Map<string, { at: number; since: number; data: SimEvidence | null }>();

/**
 * What the SIM provider has seen from a SIM since its tracker went silent (data sessions and
 * bytes), for the tracker diagnostics. Cached 5 minutes per SIM; null when the provider has no
 * such lookup, isn't connected, or can't be reached (diagnostics then work without it).
 */
export async function getSimEvidence(iccid: string, provider: string | null, since: Date, now = new Date()): Promise<SimEvidence | null> {
  const p = PROVIDERS.find((x) => x.id === (provider ?? "hologram"));
  if (!p?.sessionsSince || !p.configured()) return null;
  const hit = evidenceCache.get(iccid);
  if (hit && now.getTime() - hit.at < EVIDENCE_CACHE_MS && hit.since === since.getTime()) return hit.data;
  try {
    const data = await p.sessionsSince(iccid, since);
    evidenceCache.set(iccid, { at: now.getTime(), since: since.getTime(), data });
    return data;
  } catch (err) {
    logger.warn("sim_evidence.failed", { provider: p.id }, err);
    return null;
  }
}

/** Usage for every SIM of every configured provider (cached 30 min). Errors are reported, not thrown. */
export async function getSimUsage(now = new Date()): Promise<{ data: Map<string, SimUsage>; errors: string[]; at: string | null }> {
  if (cache && now.getTime() - cache.at < CACHE_MS) return { data: cache.data, errors: cache.errors, at: new Date(cache.at).toISOString() };
  inflight ??= (async () => {
    const data = new Map<string, SimUsage>();
    const errors: string[] = [];
    // From the 1st of the month or 30 days back, whichever is earlier.
    const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const from = new Date(Math.min(monthStart, now.getTime() - 30 * DAY));
    for (const p of PROVIDERS) {
      if (!p.configured()) continue;
      try {
        const rows = await p.dailyUsage(from, now);
        for (const [k, v] of summarise(rows, p.id, p.pricing(), now)) data.set(k, v);
      } catch (err) {
        errors.push(`${p.name}: ${err instanceof Error ? err.message : "usage not available"}`);
        logger.warn("sim_usage.failed", { provider: p.id }, err);
      }
    }
    cache = { at: now.getTime(), data, errors };
    return { data, errors };
  })().finally(() => {
    inflight = null;
  });
  const r = await inflight;
  return { ...r, at: now.toISOString() };
}


export interface UsageOverview {
  /** Per ICCID, for the rows on the page. */
  byIccid: Record<string, SimUsage>;
  totals: { sims: number; monthBytes: number; monthCostCents: number; projectedMonthCostCents: number; last7Bytes: number };
  /** Biggest users this month, with the tracker and vehicle they are in. */
  top: { iccid: string; label: string; customer: string | null; monthBytes: number; avgDayBytes: number; monthCostCents: number; deviceId: string | null }[];
  errors: string[];
  at: string | null;
}

/** Everything the SIM cards page shows about data usage. */
export async function usageOverview(now = new Date()): Promise<UsageOverview> {
  const { data, errors, at } = await getSimUsage(now);
  const all = [...data.values()];
  const totals = {
    sims: all.length,
    monthBytes: all.reduce((a, u) => a + u.monthBytes, 0),
    monthCostCents: all.reduce((a, u) => a + u.monthCostCents, 0),
    projectedMonthCostCents: all.reduce((a, u) => a + u.projectedMonthCostCents, 0),
    last7Bytes: all.reduce((a, u) => a + u.last7Bytes, 0)
  };
  const biggest = all.sort((a, b) => b.monthBytes - a.monthBytes).slice(0, 8);
  const labels = new Map<string, { label: string; customer: string | null; deviceId: string | null }>();
  if (biggest.length) {
    const rows = await getDb().execute<{ iccid: string; device_id: string | null; imei: string | null; model: string | null; vehicle: string | null; vtype: string | null; customer: string | null; pname: string | null }>(sql`
      select s.iccid, d.id as device_id, d.imei, d.model, v.name as vehicle, v.type as vtype, o.name as customer, s.provider_name as pname
      from sim_cards s
      left join gps_devices d on d.id = s.device_id
      left join device_assignments da on da.device_id = d.id and da.unassigned_at is null
      left join vehicles v on v.id = da.vehicle_id
      left join organizations o on o.id = d.organization_id
      where s.iccid in (${sql.join(biggest.map((b) => sql`${b.iccid}`), sql`, `)})`);
    for (const r of rows) {
      const what = r.vehicle ? `${r.vtype === "trailer" ? "Trailer" : "Vehicle"} ${r.vehicle}` : r.imei ? `Tracker …${r.imei.slice(-4)}` : (r.pname ?? `SIM …${r.iccid.slice(-6)}`);
      labels.set(r.iccid, { label: r.model && r.vehicle ? `${what} · ${r.model}` : what, customer: r.customer, deviceId: r.device_id });
    }
  }
  return {
    byIccid: Object.fromEntries(data),
    totals,
    top: biggest.map((u) => ({ iccid: u.iccid, label: labels.get(u.iccid)?.label ?? `SIM …${u.iccid.slice(-6)}`, customer: labels.get(u.iccid)?.customer ?? null, deviceId: labels.get(u.iccid)?.deviceId ?? null, monthBytes: u.monthBytes, avgDayBytes: u.avgDayBytes, monthCostCents: u.monthCostCents })),
    errors,
    at
  };
}
