/** SIM usage figures (pure; shared by server and pages). See sim-usage.ts. */

export interface UsageDay {
  date: string;
  bytes: number;
}

export interface SimUsage {
  iccid: string;
  provider: string;
  /** Calendar month so far (UTC). */
  monthBytes: number;
  last7Bytes: number;
  todayBytes: number;
  /** Last 30 days, oldest first, every day present (0 when nothing was used). */
  days: UsageDay[];
  /** This month's charges so far: line fee + data. */
  monthCostCents: number;
  /** The month at today's pace. */
  projectedMonthCostCents: number;
  /** Average per day over the last 7 days. */
  avgDayBytes: number;
}

export interface Pricing {
  /** Line fee per SIM per month. */
  perSimMonthCents: number;
  /** Price of one MB (1,000,000 bytes, as carriers bill). */
  perMbCents: number;
  /** Plan the prices come from, shown next to the figures. */
  plan: string;
}

export const MB = 1_000_000;
const DAY = 86_400_000;
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Turns raw daily rows into per-SIM figures (pure; tested). */
export function summarise(rows: { iccid: string; date: string; bytes: number }[], provider: string, pricing: Pricing, now: Date, lineFeeCents?: (iccid: string) => number | null): Map<string, SimUsage> {
  const today = dayKey(now.getTime());
  const monthStart = today.slice(0, 8) + "01";
  const dates = Array.from({ length: 30 }, (_, i) => dayKey(now.getTime() - (29 - i) * DAY));
  const week = new Set(dates.slice(-7));
  const byIccid = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const m = byIccid.get(r.iccid) ?? new Map<string, number>();
    m.set(r.date, (m.get(r.date) ?? 0) + r.bytes);
    byIccid.set(r.iccid, m);
  }
  const y = now.getUTCFullYear();
  const mo = now.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  const dayOfMonth = now.getUTCDate();
  const out = new Map<string, SimUsage>();
  for (const [iccid, m] of byIccid) {
    let monthBytes = 0;
    let last7Bytes = 0;
    for (const [d, b] of m) {
      if (d >= monthStart && d <= today) monthBytes += b;
      if (week.has(d)) last7Bytes += b;
    }
    const fee = lineFeeCents?.(iccid) ?? pricing.perSimMonthCents;
    const dataCents = (bytes: number) => (bytes / MB) * pricing.perMbCents;
    out.set(iccid, {
      iccid,
      provider,
      monthBytes,
      last7Bytes,
      todayBytes: m.get(today) ?? 0,
      days: dates.map((date) => ({ date, bytes: m.get(date) ?? 0 })),
      monthCostCents: Math.round(fee + dataCents(monthBytes)),
      projectedMonthCostCents: Math.round(fee + dataCents((monthBytes / dayOfMonth) * daysInMonth)),
      avgDayBytes: Math.round(last7Bytes / 7)
    });
  }
  return out;
}

/** "1.24 MB", "830 KB", "2.1 GB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(bytes >= 100 * MB ? 0 : 2)} MB`;
  if (bytes >= 1000) return `${Math.round(bytes / 1000)} KB`;
  return `${bytes} B`;
}
