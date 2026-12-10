import { cookies, headers } from "next/headers";
import { THEME_COOKIE, readTheme } from "@/lib/theme";
import { redirect } from "next/navigation";
import { requireAuthenticatedUserFromHeaders } from "@/lib/authz";
import { AppError } from "@/lib/errors";
import { getOrgSettings, getUserPrefs } from "@/lib/organization";
import { getDb, schema } from "@rio-gps/db";
import { eq } from "drizzle-orm";
import { getRequestContext } from "@/lib/request-context";
import { AccountForm } from "./account-form";
import { isViewingAsCustomer } from "@/components/app/nav-config";
import { ViewAsAccountNote } from "./view-as-note";

export const dynamic = "force-dynamic";
export const metadata = { title: "My account · RIO GPS" };

export default async function AccountPage() {
  let user;
  try {
    user = await requireAuthenticatedUserFromHeaders(await headers());
  } catch (err) {
    if (err instanceof AppError && err.status === 401) redirect("/login?next=/settings/account");
    throw err;
  }
  const rc = await getRequestContext();
  // A platform admin viewing a customer: this page would be the admin's own sign-in, not the
  // customer's. Say so instead of showing it (2026-12-10: it offered "Delete account" there).
  if (rc.status === "ok" && isViewingAsCustomer(rc.ctx)) return <ViewAsAccountNote />;
  const [prefs, org, [me]] = await Promise.all([
    getUserPrefs(user.userId),
    rc.status === "ok" ? getOrgSettings(rc.ctx.organizationId) : Promise.resolve(null),
    getDb().select({ twoStep: schema.users.twoFactorEnabled }).from(schema.users).where(eq(schema.users.id, user.userId)).limit(1)
  ]);
  const theme = readTheme((await cookies()).get(THEME_COOKIE)?.value);
  return <AccountForm platformAdmin={user.isSuperAdmin} theme={theme} twoStep={me?.twoStep ?? false} name={user.name} email={user.email} prefs={prefs} orgDefaults={org ? { timeZone: org.timeZone, timeFormat: org.timeFormat } : { timeZone: "UTC", timeFormat: "12h" }} />;
}
