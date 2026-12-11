/**
 * Odd text from clients (bugs-edge E-02): Postgres can't store the NUL character (U+0000) in text,
 * so a pasted name with one used to fail deep in a query with a 500. Request bodies with a NUL are
 * refused up front with a plain 400 (readJson); search boxes just drop it (cleanQuery).
 */

/** The message shown when a field holds a NUL character. */
export const NUL_MESSAGE = "Some text has a hidden character that can't be saved. Retype it (don't paste it) and try again.";

/** True when any string (value or key) anywhere in a parsed JSON value holds a NUL character. */
export function hasNulChar(value: unknown, depth = 0): boolean {
  if (depth > 64) return false;
  if (typeof value === "string") return value.includes("\u0000");
  if (Array.isArray(value)) return value.some((v) => hasNulChar(v, depth + 1));
  if (value && typeof value === "object") return Object.entries(value as Record<string, unknown>).some(([k, v]) => k.includes("\u0000") || hasNulChar(v, depth + 1));
  return false;
}

/** A search box's text without NUL characters (null/undefined stay as they are). */
export function cleanQuery<T extends string | null | undefined>(q: T): T {
  return (typeof q === "string" ? q.split("\u0000").join("") : q) as T;
}

/**
 * Postgres error codes caused by what the client sent (not by the server): answered as a 400 with a
 * plain sentence instead of a 500, as a safety net behind each route's own checks (E-01, E-02, E-03).
 */
const CLIENT_PG_ERRORS: Record<string, string> = {
  "22021": NUL_MESSAGE, // character not in repertoire / invalid byte sequence (NUL)
  "22P02": "Something in the request isn't valid (an id or a number). Check it and try again.", // invalid text representation (bad uuid, bigint)
  "22003": "A number in the request is too large.", // numeric value out of range
  "22008": "A date in the request is out of range." // datetime field overflow
};

/** The client-facing message for a database error caused by bad input, or null. Walks `cause` (Drizzle wraps the driver's error). */
export function clientDbErrorMessage(err: unknown): string | null {
  let e: unknown = err;
  for (let i = 0; i < 5 && e && typeof e === "object"; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && CLIENT_PG_ERRORS[code]) return CLIENT_PG_ERRORS[code]!;
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}
