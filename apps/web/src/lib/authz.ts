import { contextHasFeature, contextHasModule, contextHasPermission, featureOf, moduleOf, ORG_ROLES, roleHasPermission, type OrgRole, type Permission, type TenantContext } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, asc, eq } from "drizzle-orm";
import { getAuth } from "./auth";
import { ForbiddenError, OrganizationUnavailableError, PlatformOnlyError, UnauthenticatedError } from "./errors";
import { FeatureLockedError } from "./entitlements";
import { organizationPlanAccess } from "./plans";
import { assertAppVersionAllowed } from "./app-releases";

/**
 * The single authorization choke point. Every tenant-scoped route calls
 * requireTenantContext() and then requirePermission(). organizationId, userId
 * and role are derived here from the server-side session + memberships table —
 * never from the request body, query string or client headers.
 */
export interface AuthenticatedUser {
  userId: string;
  email: string;
  name: string;
  isSuperAdmin: boolean;
  sessionId: string;
  activeOrganizationId: string | null;
}

export async function requireAuthenticatedUser(request: Request): Promise<AuthenticatedUser> {
  // A mobile app older than the required version gets 426 and shows its "Update required" screen.
  await assertAppVersionAllowed(request.headers);
  return requireAuthenticatedUserFromHeaders(request.headers);
}

/** Same as requireAuthenticatedUser, for Server Components (next/headers). */
export async function requireAuthenticatedUserFromHeaders(headers: Headers): Promise<AuthenticatedUser> {
  const result = await getAuth().api.getSession({ headers });
  if (!result) {
    throw new UnauthenticatedError();
  }
  const { user, session } = result;
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    isSuperAdmin: (user as { isSuperAdmin?: boolean }).isSuperAdmin === true,
    sessionId: session.id,
    activeOrganizationId: (session as { activeOrganizationId?: string | null }).activeOrganizationId ?? null
  };
}

function isOrgRole(value: string): value is OrgRole {
  return (ORG_ROLES as readonly string[]).includes(value);
}

/**
 * Resolves which organization this request acts in, strictly from memberships.
 *
 * Platform admins (users.is_super_admin) are never organization members: they act in a customer
 * only after choosing it with "View as customer" (session.activeOrganizationId, audited), with
 * full access (role null). With no customer chosen they get PlatformOnlyError, which the pages
 * turn into the platform console. Any membership rows a platform admin still has are ignored.
 *
 * Everyone else can only act in an active organization they belong to; suspended and archived
 * organizations are skipped, and if nothing is left the request is refused.
 *
 * The context carries the modules of the organization's plan, so every permission check
 * (pages, APIs, menu) also enforces what the customer bought.
 */
export async function resolveTenantContext(user: AuthenticatedUser): Promise<TenantContext> {
  const db = getDb();
  if (user.isSuperAdmin) {
    if (user.activeOrganizationId) {
      const [org] = await db
        .select({ id: schema.organizations.id })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, user.activeOrganizationId))
        .limit(1);
      if (org) return { userId: user.userId, organizationId: org.id, role: null, isSuperAdmin: true, ...planContext(await organizationPlanAccess(org.id)) };
    }
    throw new PlatformOnlyError();
  }

  const rows = await db
    .select({ organizationId: schema.memberships.organizationId, role: schema.memberships.role, status: schema.organizations.status })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(eq(schema.memberships.userId, user.userId))
    .orderBy(asc(schema.memberships.createdAt));
  const usable = rows.filter((m) => m.status === "active");

  const membership = (user.activeOrganizationId ? usable.find((m) => m.organizationId === user.activeOrganizationId) : undefined) ?? usable[0];
  if (membership && isOrgRole(membership.role)) {
    return { userId: user.userId, organizationId: membership.organizationId, role: membership.role, isSuperAdmin: false, ...planContext(await organizationPlanAccess(membership.organizationId)) };
  }
  if (rows.length > 0) throw new OrganizationUnavailableError(rows.some((r) => r.status === "suspended") ? "suspended" : "archived");
  throw new ForbiddenError("Your account is not a member of any organization");
}

function planContext(access: Awaited<ReturnType<typeof organizationPlanAccess>>): Pick<TenantContext, "modules" | "lockedFeatures"> {
  return access ? { modules: access.modules, lockedFeatures: access.lockedFeatures } : { modules: undefined };
}

export async function requireTenantContext(request: Request): Promise<TenantContext> {
  return resolveTenantContext(await requireAuthenticatedUser(request));
}

export function requirePermission(ctx: TenantContext, permission: Permission): void {
  if (contextHasPermission(ctx, permission)) return;
  // The role may do this, but the company's plan doesn't include it (a locked feature, or a whole
  // module such as GPS on RIO Broker): say so (FEATURE_LOCKED, "This isn't in your plan…"), so
  // screens show the upgrade dialog instead of "You do not have access" (bugs-matrix R-1).
  const roleAllows = ctx.isSuperAdmin || (ctx.role !== null && roleHasPermission(ctx.role, permission));
  if (roleAllows) {
    const needs = moduleOf(permission);
    if (needs && !contextHasModule(ctx, needs)) throw new FeatureLockedError(needs);
    const feature = featureOf(permission);
    if (feature && !contextHasFeature(ctx, feature)) throw new FeatureLockedError(feature);
  }
  throw new ForbiddenError();
}

/** Convenience for membership checks that must not reveal whether the org exists. */
export async function hasMembership(userId: string, organizationId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.organizationId, organizationId)))
    .limit(1);
  return Boolean(row);
}
