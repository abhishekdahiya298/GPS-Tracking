/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed HTTP answers in a test harness */
/**
 * Edge-case suite helpers (tests/edge-cases): real-trucking edge cases played against a running
 * production build over HTTP, with time travel through the local database. Bugs are listed in
 * tests/edge-cases/bugs-edge.md; a known bug's test is `it.fails(..., "bugs-edge.md#E-xx")` so the
 * suite stays green and flips red when a fix lands (then remove the mark).
 *
 * Run (local only, never against production):
 *   1. a seeded local database: node seed-demo-plans.mjs && node e2e/matrix/seed-matrix-tz.mjs
 *   2. the server with outbound email/push/SMS captured (nothing leaves the machine):
 *        NODE_OPTIONS="--require ./tests/edge-cases/capture-outbound.cjs" RIO_CAPTURE_FILE=/tmp/tedge-outbound.jsonl \
 *        RIO_DEMO_DRIVER_CODES=1 RESEND_API_KEY=re_edgecasescapture00000 next start -p 3130
 *   3. EDGE_URL=http://localhost:3130 EDGE_DATABASE_URL=postgres://postgres@127.0.0.1:5432/rio_tedge \
 *        EDGE_CAPTURE=/tmp/tedge-outbound.jsonl EDGE_REDIS_DB=3 npx vitest run --config vitest.edge-cases.config.ts
 *
 * The suite changes demo data (time travel, trucks' current positions, plan usage). Re-seed after.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import postgres from "postgres";

export const BASE = process.env.EDGE_URL ?? "http://localhost:3130";
export const CAPTURE = process.env.EDGE_CAPTURE ?? "/tmp/tedge-outbound.jsonl";
const DB_URL = process.env.EDGE_DATABASE_URL ?? process.env.RIO_DATABASE_URL ?? "postgres://postgres@127.0.0.1:5432/rio_tedge";
if (!/localhost|127\.0\.0\.1/.test(BASE) || !/localhost|127\.0\.0\.1/.test(DB_URL)) throw new Error("Edge-case tests only run against a local server and database.");

export const PASSWORD = "Demo@2026";
export const H = 3_600_000;
export const sql = postgres(DB_URL, { max: 2, onnotice: () => {} });

/** The matrix seed (e2e/matrix/.seed.json): company in America/Los_Angeles, miles, trucks 701-703. */
export const SEED = JSON.parse(readFileSync(new URL("../../e2e/matrix/.seed.json", import.meta.url), "utf8")) as {
  orgId: string;
  users: Record<"admin" | "manager" | "dispatch" | "viewer", string>;
  drivers: Record<"carlos" | "aisha" | "ben" | "dana", { id: string; name: string; phone: string }>;
  vehicles: Record<"t701" | "t702" | "t703", { id: string; name: string }>;
  loads: Record<string, { id: string; ref: string }>;
};

const tokens = new Map<string, string>();

/** Sign-in limits are kept in the database (Better Auth) and Redis; clear them so the suite never waits. */
export async function clearRateLimits() {
  await sql`delete from rate_limits`;
  const db = process.env.EDGE_REDIS_DB ?? "3";
  try {
    const keys = execFileSync("redis-cli", ["-n", db, "--scan", "--pattern", "rl:*"], { encoding: "utf8" }).split("\n").filter(Boolean);
    if (keys.length) execFileSync("redis-cli", ["-n", db, "del", ...keys]);
  } catch {
    // no redis-cli: driver sign-ins may hit the text-code limit
  }
}

/** Owner sign-in as the app does it; the bearer token from set-auth-token (cached per email). */
export async function signIn(email: string, fresh = false): Promise<string> {
  if (!fresh && tokens.has(email)) return tokens.get(email)!;
  await clearRateLimits();
  const res = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ email, password: PASSWORD }) });
  const token = res.headers.get("set-auth-token");
  if (!token) throw new Error(`sign-in ${email}: ${res.status} ${await res.text()}`);
  tokens.set(email, token);
  return token;
}

/** Driver sign-in by text code (demo numbers get the code back outside production). */
export async function driverSignIn(phone: string): Promise<string> {
  await clearRateLimits();
  const start = (await (await fetch(`${BASE}/api/driver-app/phone/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone }) })).json()) as { testCode?: string };
  if (!start.testCode) throw new Error(`no testCode for ${phone}`);
  const v = (await (
    await fetch(`${BASE}/api/driver-app/phone/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone, code: start.testCode, device: { platform: "ios", appVersion: "3.0.0", deviceModel: "edge-cases" } }) })
  ).json()) as { token?: string };
  if (!v.token) throw new Error(`driver verify ${phone}: ${JSON.stringify(v)}`);
  return v.token;
}

export interface Res<T = any> {
  status: number;
  body: T;
  text: string;
  headers: Headers;
}

/** A bearer-token request (no cookie, no Origin: how the phone app and API clients call). */
export async function api<T = any>(token: string | null, method: string, path: string, body?: unknown): Promise<Res<T>> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
  });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // not JSON (PDF, CSV)
  }
  return { status: res.status, body: parsed, text, headers: res.headers };
}

export async function apiBytes(token: string, path: string): Promise<{ status: number; bytes: Buffer; headers: Headers }> {
  const res = await fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()), headers: res.headers };
}

const SECRET = (() => {
  const fromEnv = process.env.TRACCAR_WEBHOOK_SECRET;
  if (fromEnv) return fromEnv;
  const envFile = new URL("../../../../.env", import.meta.url);
  if (existsSync(envFile)) return /^TRACCAR_WEBHOOK_SECRET=(.*)$/m.exec(readFileSync(envFile, "utf8"))?.[1]?.trim() ?? "";
  return "";
})();

/** One tracker position through Traccar's webhook (forward.type=json), at a chosen time. */
export async function trackerPing(uniqueId: string, latitude: number, longitude: number, at: number | Date, attributes: Record<string, unknown> = { ignition: true }) {
  const res = await fetch(`${BASE}/api/webhooks/traccar`, {
    method: "POST",
    headers: { authorization: `Bearer ${SECRET}`, "content-type": "application/json" },
    body: JSON.stringify({ position: { deviceId: 1, valid: true, latitude, longitude, speed: 0, course: 0, fixTime: new Date(at).toISOString(), attributes }, device: { id: 1, uniqueId } })
  });
  return { status: res.status, body: await res.text() };
}

/** A truck with no current position and no open loads, so time-travelled pings count. */
export async function freshTruck(uniqueId: string, vehicleId: string) {
  await sql`delete from current_locations where device_id = (select id from gps_devices where external_device_id = ${uniqueId})`;
  await sql`update loads set status = 'cancelled', ended_at = now() where vehicle_id = ${vehicleId} and status in ('invited','tracking','at_pickup','in_transit','at_delivery')`;
}

/** A driver phone with no open loads anywhere (so phoneLoadTurn picks the new one). */
export async function freePhone(phone: string) {
  await sql`update loads set status = 'cancelled', ended_at = now() where driver_phone = ${phone} and status in ('invited','tracking','at_pickup','in_transit','at_delivery')`;
}

export const stop = (o: Record<string, unknown> = {}) => ({ address: "100 Main St, Toronto, ON", latitude: 43.65, longitude: -79.38, ...o });
export const LA = { address: "Los Angeles, CA", latitude: 34.05, longitude: -118.25 };
export const NEWARK = { address: "Newark, NJ", latitude: 40.73, longitude: -74.17 };
export const BUFFALO = { address: "Buffalo, NY", latitude: 42.88, longitude: -78.87 };

export const uniq = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.toUpperCase();

export interface Captured {
  at: string;
  host: string;
  path: string;
  body: any;
}
export function captured(): Captured[] {
  if (!existsSync(CAPTURE)) return [];
  return readFileSync(CAPTURE, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Captured);
}
/** Outbound calls since `mark` (a captured().length taken earlier). */
export const capturedSince = (mark: number) => captured().slice(mark);

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until `fn` returns a truthy value (schedulers run once a minute). */
export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 90_000, everyMs = 2_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(everyMs);
  }
}

export async function orgOf(email: string): Promise<string> {
  const [r] = await sql<{ id: string }[]>`select m.organization_id as id from memberships m join users u on u.id = m.user_id where u.email = ${email}`;
  return r!.id;
}
