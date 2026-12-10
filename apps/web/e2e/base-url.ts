import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** The app under test. One place, so E2E_BASE_URL=http://localhost:3040 works for every spec. */
export const BASE_URL = (process.env.E2E_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

/**
 * Scratch folder for cached sign-ins, logs and screenshots, one per server (host and port), so a
 * run against :3040 never reuses a session saved by a run against :3000 (another database).
 */
export const E2E_TMP = path.join(tmpdir(), `rio-e2e-${new URL(BASE_URL).host.replace(/[^\w]+/g, "_")}`);
export const e2eDir = (name: string) => {
  const dir = path.join(E2E_TMP, name);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** The session auth.setup.ts saves (E2E_EMAIL, default the internal-testing admin). */
export const ADMIN_STATE = "e2e/.auth/user.json";
