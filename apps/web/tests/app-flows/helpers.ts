/**
 * App-flow suite helpers: the phone app's own API client (apps/mobile/src/api/client.ts, pure TS)
 * pointed at a running server, so every call goes out exactly as the app sends it (bearer token,
 * /api/v1/* prefix, X-RIO-App-Version, no cookies).
 *
 * Run (local only, never against production):
 *   1. a seeded local database: node seed-demo-plans.mjs && node e2e/matrix/seed-matrix-tz.mjs
 *      (the multi-time-zone seed is on branch test/full-matrix: git show origin/test/full-matrix:apps/web/e2e/matrix/seed-matrix-tz.mjs)
 *   2. the server on :3110 with outbound email/push/SMS captured:
 *        NODE_OPTIONS="--require ./tests/app-flows/capture-outbound.cjs" RIO_CAPTURE_FILE=/tmp/x.jsonl \
 *        RIO_DEMO_DRIVER_CODES=1 RESEND_API_KEY=re_appflowscapture0000 next start -p 3110
 *   3. APP_FLOWS_URL=http://localhost:3110 APP_FLOWS_CAPTURE=/tmp/x.jsonl APP_FLOWS_REDIS_DB=14 \
 *        npx vitest run --config vitest.app-flows.config.ts
 */
import { execFileSync } from "node:child_process";
import { request as httpRequest } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createApiClient, ApiError, type TokenStore } from "../../../mobile/src/api/client";

export const BASE = process.env.APP_FLOWS_URL ?? "http://localhost:3110";
export const CAPTURE = process.env.APP_FLOWS_CAPTURE ?? "/tmp/tapp-outbound.jsonl";
export const PASSWORD = "Demo@2026";
const APP_VERSION = JSON.parse(readFileSync(new URL("../../../mobile/app.json", import.meta.url), "utf8")).expo.version as string;

if (!/localhost|127\.0\.0\.1/.test(BASE)) throw new Error("App-flow tests only run against a local server.");

export { ApiError };

export function memoryTokens(initial: string | null = null): TokenStore & { value: string | null } {
  const t = {
    value: initial,
    get: async () => t.value,
    set: async (v: string) => void (t.value = v),
    clear: async () => void (t.value = null)
  };
  return t;
}

/**
 * fetch as a phone sends it. Node's fetch adds browser headers (Sec-Fetch-Mode: cors) that React
 * Native never sends, and the sign-in library then asks for an Origin. This sends only the
 * headers given (multipart bodies are encoded by Response, like the phone's FormData).
 */
export const phoneFetch: typeof fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => (headers[k] = v));
  let body: Buffer | undefined;
  if (init.body instanceof FormData) {
    const enc = new Response(init.body);
    headers["content-type"] = enc.headers.get("content-type")!;
    body = Buffer.from(await enc.arrayBuffer());
  } else if (typeof init.body === "string") body = Buffer.from(init.body);
  if (body) headers["content-length"] = String(body.length);
  return new Promise<Response>((resolve, reject) => {
    const req = httpRequest(url, { method: init.method ?? "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) for (const x of Array.isArray(v) ? v : v ? [v] : []) h.append(k, x);
        const status = res.statusCode ?? 0;
        resolve(new Response(status === 204 || status === 304 ? null : Buffer.concat(chunks), { status, headers: h }));
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    init.signal?.addEventListener("abort", () => req.destroy(new Error("aborted")));
    req.end(body);
  });
};

/** The app's client (same file the phone ships), with an in-memory token store. */
export function appClient(token: string | null = null) {
  const tokens = memoryTokens(token);
  const api = createApiClient({ baseUrl: BASE, tokens, fetchImpl: phoneFetch, appInfo: { version: APP_VERSION, platform: "ios" }, timeoutMs: 60_000 });
  return { api, tokens };
}
export type AppClient = ReturnType<typeof appClient>;

/**
 * Frees a demo driver for a flow. One phone tracks one load at a time (core phoneLoadTurn, #193
 * W-7): a new load for a driver with another load under way (the demo seed gives every driver one,
 * often a truck load naming the phone) waits its turn as "Starts later", and the flow's positions
 * never reach it. So the flow first finishes that load, as the owner would ("Mark as delivered";
 * a load not started yet is cancelled). Local database only. Returns the references finished.
 */
export async function freeDriver(owner: AppClient, phone: string): Promise<string[]> {
  const { loads } = await owner.api.get<{ loads: { id: string; reference: string; status: string; driverPhone: string | null }[] }>("loads", { filter: "active" });
  const done: string[] = [];
  for (const l of loads.filter((x) => x.driverPhone === phone)) {
    await owner.api.post(`loads/${l.id}/status`, { action: l.status === "invited" ? "cancel" : "delivered" });
    done.push(l.reference);
  }
  return done;
}

/** Clears the sign-in / phone-code rate limits in the test Redis db (local only). */
export function clearRateLimits() {
  const db = process.env.APP_FLOWS_REDIS_DB ?? "14";
  try {
    const keys = execFileSync("redis-cli", ["-n", db, "--scan", "--pattern", "rl:*"], { encoding: "utf8" }).split("\n").filter(Boolean);
    if (keys.length) execFileSync("redis-cli", ["-n", db, "del", ...keys]);
  } catch {
    // no redis-cli: the tests just run slower into the limits
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Owner / broker sign-in as the app does it (POST /api/auth/sign-in/email, token in set-auth-token). Retries 429. */
export async function ownerSignIn(email: string): Promise<AppClient> {
  const c = appClient();
  for (let i = 0; ; i++) {
    try {
      const { headers } = await c.api.send<unknown>("sign-in/email", { method: "POST", area: "auth", anonymous: true, body: { email, password: PASSWORD } });
      const token = headers.get("set-auth-token");
      if (!token) throw new Error("no set-auth-token");
      await c.tokens.set(token);
      return c;
    } catch (e) {
      if (e instanceof ApiError && e.status === 429 && i < 8) {
        await sleep(11_000);
        continue;
      }
      throw e;
    }
  }
}

/** A website session for comparing the web's own pages with the app: the same signed token as a cookie. */
export function webSession(token: string): { get: (path: string) => Promise<{ status: number; text: string }> } {
  const cookie = `__Secure-rio.session_token=${encodeURIComponent(token)}`;
  return {
    get: async (path: string) => {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
      return { status: res.status, text: await res.text() };
    }
  };
}

export const DEVICE = { platform: "ios" as const, appVersion: APP_VERSION, deviceModel: "iPhone 15 (app-flows)" };

/** Driver sign-in by text code (demo numbers get the code back outside production). */
export async function driverCodeSignIn(phone: string, extra: { name?: string; email?: string; password?: string; intent?: "signin" | "signup" | "reset" } = {}) {
  clearRateLimits();
  const c = appClient();
  const start = (await c.api.send<{ testCode?: string; channel?: string; newDriver?: boolean }>("driver-app/phone/start", { method: "POST", anonymous: true, body: { phone, intent: extra.intent } })).data;
  if (!start.testCode) throw new Error(`no testCode for ${phone}: ${JSON.stringify(start)}`);
  const v = (
    await c.api.send<{ token: string; driver: { id: string; name: string; phone: string | null }; company: { id: string; name: string }; created?: boolean }>("driver-app/phone/verify", {
      method: "POST",
      anonymous: true,
      body: { phone, code: start.testCode, name: extra.name, email: extra.email, password: extra.password, device: DEVICE }
    })
  ).data;
  await c.tokens.set(v.token);
  return { ...c, start, session: v };
}

/** Raw request with the app's headers, for status codes on refusals (the app client throws ApiError). */
export async function expectApiError(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error("expected the server to refuse, it answered OK");
}

// ---------- fixtures ----------

/** A valid 1×1 PNG. */
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** A small valid one-page PDF. */
export function pdf(text = "RIO GPS app-flows"): Buffer {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${`BT /F1 12 Tf 20 100 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 12 Tf 20 100 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ];
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export function fileForm(fields: Record<string, string>, file?: { data: Buffer; name: string; type: string }): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  if (file) f.append("file", new Blob([file.data], { type: file.type }), file.name);
  return f;
}

// ---------- outbound capture (emails, push, SMS) ----------

export interface Captured {
  at: string;
  host: string;
  path: string;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
export function captured(since = 0): Captured[] {
  if (!existsSync(CAPTURE)) return [];
  return readFileSync(CAPTURE, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Captured)
    .filter((c) => Date.parse(c.at) >= since);
}
export async function waitForCaptured(pred: (c: Captured) => boolean, since: number, ms = 15_000): Promise<Captured[]> {
  const end = Date.now() + ms;
  for (;;) {
    const hits = captured(since).filter(pred);
    if (hits.length || Date.now() > end) return hits;
    await sleep(500);
  }
}

// ---------- positions ----------

let lastAt = 0;
/** A phone fix now (strictly increasing recordedAt across the run). */
export function fix(lat: number, lon: number, o: { speedKph?: number; accuracyM?: number; at?: Date } = {}) {
  const t = o.at ? o.at.getTime() : Math.max(Date.now(), lastAt + 1_000);
  if (!o.at) lastAt = t;
  return { latitude: lat, longitude: lon, accuracyM: o.accuracyM ?? 8, speedKph: o.speedKph ?? 40, headingDeg: 90, altitudeM: 100, recordedAt: new Date(t).toISOString() };
}

/** A point ~`km` kilometres north of a place. */
export const northOf = (p: { latitude: number; longitude: number }, km: number) => ({ latitude: p.latitude + km / 111, longitude: p.longitude });

export const hasZoneAbbr = (s: string) => /\b(?:[A-Z]{2,5}|GMT[+-]\d{1,2}(?::\d{2})?)\b$/.test(s.trim());
