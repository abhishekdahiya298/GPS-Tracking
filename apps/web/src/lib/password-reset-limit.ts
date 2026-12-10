import { createHash } from "node:crypto";
import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";

/**
 * "Forgot password" limits. Per IP is generous (an office behind one NAT, a typo and a retry);
 * per email stops one inbox from being flooded. The IP rule is Better Auth's own rate limiter
 * (customRules in lib/auth.ts); the email rule is counted here in the same rate_limits table.
 */
export const PASSWORD_RESET_LIMITS = {
  perIp: { window: 60 * 60, max: 20 },
  perEmail: { window: 15 * 60, max: 5 }
} as const;

export function passwordResetEmailKey(email: string): string {
  return `pwreset-email:${createHash("sha256").update(email.trim().toLowerCase()).digest("hex")}`;
}

/** Counts one request for this email; true while it is within the limit. Fixed window, one row per email. */
export async function allowPasswordResetFor(email: string, now = Date.now()): Promise<boolean> {
  const { window, max } = PASSWORD_RESET_LIMITS.perEmail;
  const key = passwordResetEmailKey(email);
  const windowStart = now - window * 1000;
  const rows = await getDb().execute<{ count: number }>(sql`
    insert into rate_limits (key, count, last_request) values (${key}, 1, ${now})
    on conflict (key) do update set
      count = case when rate_limits.last_request < ${windowStart} then 1 else rate_limits.count + 1 end,
      last_request = case when rate_limits.last_request < ${windowStart} then ${now} else rate_limits.last_request end
    returning count`);
  const count = Number((rows as unknown as Array<{ count: number }>)[0]?.count ?? 1);
  return count <= max;
}
