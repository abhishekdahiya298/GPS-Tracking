import { randomBytes } from "node:crypto";
import type { TenantContext } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, gt } from "drizzle-orm";
import { requireAuthenticatedUser, requireTenantContext, resolveTenantContext } from "./authz";
import { NotFoundError } from "./errors";
import { getReadyRedisPublisher } from "./redis";

/**
 * Opening a company's files from the phone app (owner app: driver, vehicle and load documents).
 *
 * The app signs in with "Authorization: Bearer …", but the in-app browser that shows a PDF or photo
 * can't send that header. So the app first asks for a ticket (POST on the file's own route, with the
 * bearer token and the same permission as reading it), then opens the file URL with ?ticket=… .
 * A ticket names one file, lives 90 seconds and is tied to the sign-in that asked for it: when that
 * session ends, or the person is no longer in the company, the ticket stops working.
 */
export type DocumentTicketScope = "driver-doc" | "vehicle-doc" | "vehicle-service" | "load-doc";
const TTL_SECONDS = 90;
const key = (ticket: string) => `owner-doc-view:${ticket}`;

interface Grant {
  scope: DocumentTicketScope;
  id: string;
  docId: string;
  sessionId: string;
  organizationId: string;
}

/** The caller's context, plus the session it came from (tickets are tied to it). */
export async function requireTenantContextWithSession(request: Request): Promise<{ ctx: TenantContext; sessionId: string }> {
  const user = await requireAuthenticatedUser(request);
  return { ctx: await resolveTenantContext(user), sessionId: user.sessionId };
}

export async function issueDocumentTicket(scope: DocumentTicketScope, id: string, docId: string, ctx: TenantContext, sessionId: string): Promise<string> {
  const ticket = randomBytes(32).toString("hex");
  const grant: Grant = { scope, id, docId, sessionId, organizationId: ctx.organizationId };
  const redis = await getReadyRedisPublisher();
  await redis.set(key(ticket), JSON.stringify(grant), "EX", TTL_SECONDS);
  return ticket;
}

/**
 * The context for a file GET: from ?ticket=… when the URL has one (in-app browser), else from the
 * normal session (website cookie or the app's bearer token). A ticket for another file, a stale or
 * unknown ticket, an ended session or a changed company all answer 404.
 */
export async function documentReadContext(request: Request, scope: DocumentTicketScope, id: string, docId: string): Promise<TenantContext> {
  const ticket = new URL(request.url).searchParams.get("ticket");
  if (ticket === null) return requireTenantContext(request);
  if (!/^[a-f0-9]{64}$/.test(ticket)) throw new NotFoundError("Document unavailable");
  const redis = await getReadyRedisPublisher();
  const grant = JSON.parse((await redis.get(key(ticket))) ?? "null") as Grant | null;
  if (!grant || grant.scope !== scope || grant.id !== id || grant.docId !== docId) throw new NotFoundError("Document unavailable");
  const s = schema.sessions;
  const u = schema.users;
  const [row] = await getDb()
    .select({ sessionId: s.id, activeOrganizationId: s.activeOrganizationId, userId: u.id, email: u.email, name: u.name, isSuperAdmin: u.isSuperAdmin })
    .from(s)
    .innerJoin(u, eq(s.userId, u.id))
    .where(and(eq(s.id, grant.sessionId), gt(s.expiresAt, new Date())));
  if (!row) throw new NotFoundError("Document unavailable");
  const ctx = await resolveTenantContext({ ...row, isSuperAdmin: row.isSuperAdmin === true }).catch(() => {
    throw new NotFoundError("Document unavailable");
  });
  if (ctx.organizationId !== grant.organizationId) throw new NotFoundError("Document unavailable");
  return ctx;
}
