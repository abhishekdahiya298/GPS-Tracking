import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteOwnAccount } from "@/lib/account-delete";
import { ForbiddenError } from "@/lib/errors";

/**
 * A platform admin in "View as customer" saw their own My account with "Delete account"
 * (2026-12-10). The page no longer offers it; the server never deletes a platform admin either.
 */
let adminId = "";
beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const [u] = await db.insert(schema.users).values({ email: "root@platform-admin.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  adminId = u!.id;
});
afterAll(async () => {
  await closeDb();
});

describe("platform admin account", () => {
  it("cannot be deleted from My account (customer view or not)", async () => {
    await expect(deleteOwnAccount(adminId, { password: "anything", confirm: "DELETE" }, { ipAddress: null, userAgent: null })).rejects.toBeInstanceOf(ForbiddenError);
    const [still] = await getDb().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, adminId));
    expect(still?.id).toBe(adminId);
  });
});
