import { getAuth } from "./auth";

/** Shape check only (same as the page used before): base64url, 16–200 characters. */
export function looksLikePasswordToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{16,200}$/.test(token);
}

/**
 * True while a set-password / reset link (invite, admin reset, forgot password) can still be used:
 * the token exists in Better Auth's verification store and has not expired. Once it has been used
 * Better Auth deletes it, so a second visit gets "already used or expired" instead of the form.
 * Read-only: never consumes the token.
 */
export async function isPasswordLinkUsable(token: unknown, now = new Date()): Promise<boolean> {
  if (!looksLikePasswordToken(token)) return false;
  const ctx = await getAuth().$context;
  const row = await ctx.internalAdapter.findVerificationValue(`reset-password:${token}`);
  return !!row && new Date(row.expiresAt) > now;
}
