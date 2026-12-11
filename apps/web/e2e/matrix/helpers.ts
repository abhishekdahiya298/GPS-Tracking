import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, request as pwRequest, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { BASE_URL, e2eDir } from "../base-url";

/**
 * Shared helpers for the test matrix (forms-*, consistency-*, roles-*, visual-* specs).
 *
 * Run against a production build with seeded demo data plus e2e/matrix/seed-matrix-tz.mjs:
 *   E2E_BASE_URL=http://localhost:3080 pnpm exec playwright test e2e/forms-*.spec.ts ...
 * Sign-in is rate limited (5/min per IP): logins are cached per email and, on a LOCAL database
 * only, the rate-limit rows are cleared before a retry.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const requireHere = createRequire(import.meta.url);

export const PASSWORD = process.env.E2E_PASSWORD ?? "Demo@2026";
export const demo = (plan: string, role: "admin" | "manager" | "dispatch" | "viewer") => `demo-plan-${plan}-${role}@example.com`;
export const matrix = (role: "admin" | "manager" | "dispatch" | "viewer") => `matrix-tz-${role}@example.com`;
export const ORIGIN_HEADERS = { Origin: BASE_URL };

export type MatrixLoadKey = "L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7" | "L8";

export interface MatrixSeed {
  seededAt: string;
  companyZone: string;
  orgId: string;
  drivers: Record<"carlos" | "aisha" | "ben" | "dana", { id: string; name: string; phone: string }>;
  vehicles: Record<"t701" | "t702" | "t703", { id: string; name: string }>;
  loads: Record<MatrixLoadKey, { id: string; ref: string }>;
  appts: Record<MatrixLoadKey, { pickup: string; delivery: string; extra: string[] }>;
}

export function matrixSeed(): MatrixSeed | null {
  const f = path.join(HERE, ".seed.json");
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as MatrixSeed) : null;
}

/** Bug list links for test.fail annotations (bugs-matrix.md ids). */
export const BUG = (id: string) => `bugs-matrix.md#${id}`;

async function clearLocalRateLimits(): Promise<void> {
  const url = process.env.RIO_DATABASE_URL;
  if (!url || !/localhost|127\.0\.0\.1/.test(url)) return;
  const postgres = requireHere("postgres") as typeof import("postgres");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql`delete from rate_limits`;
  } catch {
    /* table name differs: ignore */
  } finally {
    await sql.end();
  }
  // The app's own limits (driver app sign-in, codes) are counters in Redis: rl:<name>:...
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl && /localhost|127\.0\.0\.1/.test(redisUrl)) {
    const Redis = requireHere("ioredis") as typeof import("ioredis").default;
    const r = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
    try {
      await r.connect();
      const keys = await r.keys("rl:*");
      if (keys.length) await r.del(...keys);
    } catch {
      /* no Redis: nothing to clear */
    } finally {
      r.disconnect();
    }
  }
}

/**
 * A driver app bearer token for a driver of the signed-in company (personal invite link, no SMS),
 * cached per run so the sign-in limit isn't hit.
 */
export async function driverToken(api: APIRequestContext, driverId: string): Promise<string> {
  const file = path.join(e2eDir("matrix-auth"), `driver-${driverId}.txt`);
  if (existsSync(file)) {
    const t = readFileSync(file, "utf8").trim();
    const me = await api.get("/api/driver-app/me", { headers: { Authorization: `Bearer ${t}` } });
    if (me.ok()) return t;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const inv = await api.post(`/api/drivers/${driverId}/app-invite`, { data: {} });
    const t = new URL((await inv.json()).invite.url).searchParams.get("t");
    const s = await api.post("/api/driver-app/invite", { data: { token: t, device: { platform: "android", appVersion: "3.0.1" } } });
    if (s.status() === 429) {
      await clearLocalRateLimits();
      continue;
    }
    const token = (await s.json()).token as string;
    writeFileSync(file, token);
    return token;
  }
  throw new Error(`No driver app sign-in for ${driverId}`);
}

/**
 * The seeded company's positions are "now" when seeded; tests run later. Bring every tracker,
 * phone and load position of the matrix company to `minutesAgo` (LOCAL database only).
 */
export async function freshenMatrixPositions(minutesAgo = 1): Promise<void> {
  const url = process.env.RIO_DATABASE_URL;
  const s = matrixSeed();
  if (!url || !/localhost|127\.0\.0\.1/.test(url) || !s) return;
  const postgres = requireHere("postgres") as typeof import("postgres");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const at = new Date(Date.now() - minutesAgo * 60_000);
    await sql`update current_locations set recorded_at = ${at} where organization_id = ${s.orgId}`;
    await sql`update gps_devices set last_seen_at = ${at} where organization_id = ${s.orgId}`;
    await sql`update driver_app_status set last_report_at = ${at}, last_fix_at = ${at} where organization_id = ${s.orgId}`;
    await sql`update loads set last_position_at = ${at} where organization_id = ${s.orgId} and status in ('tracking','at_pickup','in_transit','at_delivery')`;
  } finally {
    await sql.end();
  }
}

/** A storage state file for this login (signs in through the API once per run per email). */
export async function stateFor(email: string): Promise<string> {
  const file = path.join(e2eDir("matrix-auth"), `${email}.json`);
  if (existsSync(file)) {
    const ctx = await pwRequest.newContext({ baseURL: BASE_URL, storageState: file });
    const ok = (await ctx.get("/api/account/preferences").catch(() => null))?.ok() ?? false;
    await ctx.dispose();
    if (ok) return file;
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    const ctx = await pwRequest.newContext({ baseURL: BASE_URL });
    const r = await ctx.post("/api/auth/sign-in/email", { headers: ORIGIN_HEADERS, data: { email, password: PASSWORD } });
    if (r.ok()) {
      await ctx.storageState({ path: file });
      await ctx.dispose();
      return file;
    }
    const status = r.status();
    await ctx.dispose();
    if (status === 429) {
      await clearLocalRateLimits();
      await new Promise((res) => setTimeout(res, attempt < 2 ? 500 : 61_000));
      continue;
    }
    throw new Error(`Sign-in failed for ${email}: HTTP ${status}`);
  }
  throw new Error(`Sign-in kept failing for ${email}`);
}

export async function contextFor(browser: Browser, email: string, opts: { viewport?: { width: number; height: number }; dark?: boolean; timezoneId?: string } = {}): Promise<BrowserContext> {
  const storageState = await stateFor(email);
  const ctx = await browser.newContext({
    baseURL: BASE_URL,
    storageState,
    viewport: opts.viewport ?? { width: 1366, height: 768 },
    colorScheme: opts.dark ? "dark" : "light",
    timezoneId: opts.timezoneId
  });
  if (opts.dark) await ctx.addCookies([{ name: "rio-theme", value: "dark", url: BASE_URL }]);
  return ctx;
}

/** API client signed in as `email` (same cookies as the web app; /api/v1/* is the mobile path). */
export async function apiFor(email: string) {
  return pwRequest.newContext({ baseURL: BASE_URL, storageState: await stateFor(email), extraHTTPHeaders: ORIGIN_HEADERS });
}

/* ---------- watching the browser ---------- */
export function watch(page: Page, info: TestInfo) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/openfreemap|tiles|ERR_FAILED|ERR_TUNNEL|ERR_NAME|net::/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500 && r.url().startsWith(BASE_URL)) errors.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(BASE_URL, "")}`);
  });
  return {
    errors,
    flush() {
      for (const e of [...new Set(errors)]) info.annotations.push({ type: "browser-error", description: e });
    }
  };
}

/* ---------- blank-paint detection ---------- */
const req = createRequire(requireHere.resolve("@playwright/test"));
// playwright-core ships pngjs for its own screenshot comparisons.
const { PNG } = req("playwright-core/lib/utilsBundle") as { PNG: { sync: { read(b: Buffer): { width: number; height: number; data: Buffer } } } };

export interface PaintStats {
  stddev: number;
  dominantShare: number;
  colors: number;
}

/** Luma spread and how much of the screen is one colour (a blank page: ~0 spread, ~100% one colour). */
export function paintStats(png: Buffer): PaintStats {
  const img = PNG.sync.read(png);
  const n = img.width * img.height;
  let sum = 0;
  let sum2 = 0;
  const buckets = new Map<number, number>();
  const step = Math.max(1, Math.floor(n / 60_000));
  let count = 0;
  for (let i = 0; i < n; i += step) {
    const o = i * 4;
    const r = img.data[o]!;
    const g = img.data[o + 1]!;
    const b = img.data[o + 2]!;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    sum += y;
    sum2 += y * y;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
    count++;
  }
  const mean = sum / count;
  const stddev = Math.sqrt(Math.max(0, sum2 / count - mean * mean));
  const dominant = Math.max(...buckets.values());
  return { stddev, dominantShare: dominant / count, colors: buckets.size };
}

export const looksBlank = (s: PaintStats) => s.stddev < 4 || s.dominantShare > 0.97 || s.colors < 6;

/**
 * After a click that adds a row/section: within 1 s, and then every 500 ms for 5 s, the page must
 * not paint blank and the point at the middle of `container` must belong to it (nothing covers it).
 */
export async function assertPaintsAfter(page: Page, container: Locator, label: string, info: TestInfo) {
  const samples: string[] = [];
  const deadline = Date.now() + 5_000;
  let first = true;
  while (first || Date.now() < deadline) {
    await page.waitForTimeout(first ? 1_000 : 500);
    first = false;
    const shot = await page.screenshot({ animations: "allow" });
    const s = paintStats(shot);
    const box = await container.boundingBox();
    const inside = box
      ? await container.evaluate((el, p) => {
          const hit = document.elementFromPoint(p.x, p.y);
          return !!hit && (el === hit || el.contains(hit));
        }, { x: Math.min(box.x + box.width / 2, page.viewportSize()!.width - 2), y: Math.min(box.y + Math.min(box.height, page.viewportSize()!.height) / 2, page.viewportSize()!.height - 2) })
      : false;
    samples.push(`std=${s.stddev.toFixed(1)} dom=${(s.dominantShare * 100).toFixed(0)}% colors=${s.colors} inside=${inside}`);
    if (looksBlank(s) || !inside) {
      await info.attach(`${label}-blank.png`, { body: shot, contentType: "image/png" });
      throw new Error(`${label}: page painted blank or covered (${samples.at(-1)}); samples: ${samples.join(" | ")}`);
    }
  }
  info.annotations.push({ type: "paint", description: `${label}: ${samples.at(-1)}` });
}

/** A short random tag so tests can create data without clashing. */
export const RUN = Date.now().toString(36).toUpperCase().slice(-5);

/** Record a finding (written to e2e/.results/matrix-findings.jsonl for the bug list). */
export function finding(info: TestInfo, f: { area: string; severity: "S1" | "S2" | "S3" | "S4"; title: string; detail: string }) {
  info.annotations.push({ type: `finding-${f.severity}`, description: `${f.area}: ${f.title} — ${f.detail}` });
  try {
    writeFileSync(path.join(e2eDir("matrix"), "findings.jsonl"), JSON.stringify({ test: info.title, ...f }) + "\n", { flag: "a" });
  } catch {
    /* best effort */
  }
}

export async function expectNoHorizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

export { expect };
