import type { TenantContext } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { writeAudit } from "./audit";
import { deleteDocument, getDocument, putDocument, sniffType } from "./document-store";
import { NotFoundError, ValidationError } from "./errors";
import { logoImageSize } from "./company-logo-model";

/**
 * The company's logo. A company admin uploads it in Settings → Company; everyone in that company
 * sees it in the top bar, and it is printed on the company's invoices. Kept in the private
 * document store (never a public URL) and read back only through /api/organization/logo with the
 * viewer's own sign-in, so one company can never load another's.
 *
 * PNG or JPG only, checked from the file's first bytes (not its name): those are the two kinds a
 * PDF can hold, and an SVG can carry scripts. The settings page turns a WebP into a PNG in the
 * browser before it is sent.
 */
export const LOGO_TYPES = ["image/png", "image/jpeg"];
export const MAX_LOGO_BYTES = 1024 * 1024;
export const MAX_LOGO_SIDE_PX = 4096;

type Meta = { ipAddress: string | null; userAgent: string | null };
const o = schema.organizations;

/** The address the logo is read from, with its version so browsers and the app can cache it; null when there is none. */
export function logoUrl(logoKey: string | null, updatedAt: Date | null): string | null {
  return logoKey ? `/api/organization/logo?v=${updatedAt?.getTime() ?? 0}` : null;
}

/** A logo file is removed only when neither the company nor one of its invoices still prints it. */
async function dropIfUnused(key: string | null) {
  if (!key) return;
  const [r] = await getDb().execute<{ n: number }>(sql`
    select (select count(*) from organizations where logo_key = ${key})::int + (select count(*) from company_invoices where logo_key = ${key})::int as n`);
  if (!r?.n) await deleteDocument(key).catch(() => undefined);
}

/** Checks a logo file by its content; throws a plain sentence when it can't be used. */
export function checkLogo(data: Buffer): { contentType: string; width: number; height: number } {
  if (data.length > MAX_LOGO_BYTES) throw new ValidationError("That logo is over 1 MB. Choose a smaller picture.");
  const contentType = sniffType(data);
  if (!contentType || !LOGO_TYPES.includes(contentType)) throw new ValidationError("Choose a PNG or JPG picture for the logo.");
  const size = logoImageSize(data);
  if (!size) throw new ValidationError("That picture can't be read. Save it again as PNG or JPG and try once more.");
  if (size.width > MAX_LOGO_SIDE_PX || size.height > MAX_LOGO_SIDE_PX) throw new ValidationError("That picture is too large. Use one up to 4,000 pixels on its longest side.");
  return { contentType, ...size };
}

/** Sets or replaces the caller's company logo. The company is always ctx.organizationId. */
export async function setCompanyLogo(ctx: TenantContext, data: Buffer, meta: Meta, now = new Date()): Promise<{ logoUrl: string }> {
  const { contentType, width, height } = checkLogo(data);
  const db = getDb();
  const [before] = await db.select({ logoKey: o.logoKey }).from(o).where(eq(o.id, ctx.organizationId));
  if (!before) throw new NotFoundError("Organization not found");
  const key = await putDocument(ctx.organizationId, ctx.organizationId, contentType, data);
  try {
    await db.update(o).set({ logoKey: key, logoUpdatedAt: now, updatedAt: now }).where(eq(o.id, ctx.organizationId));
  } catch (error) {
    await deleteDocument(key).catch(() => undefined);
    throw error;
  }
  await dropIfUnused(before.logoKey);
  await writeAudit({ action: "organization.logo_updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "organization", targetId: ctx.organizationId, metadata: { contentType, bytes: data.length, width, height, replaced: !!before.logoKey }, ...meta });
  return { logoUrl: logoUrl(key, now)! };
}

export async function removeCompanyLogo(ctx: TenantContext, meta: Meta, now = new Date()): Promise<void> {
  const db = getDb();
  const [before] = await db.select({ logoKey: o.logoKey }).from(o).where(eq(o.id, ctx.organizationId));
  if (!before) throw new NotFoundError("Organization not found");
  if (!before.logoKey) return;
  await db.update(o).set({ logoKey: null, logoUpdatedAt: now, updatedAt: now }).where(eq(o.id, ctx.organizationId));
  await dropIfUnused(before.logoKey);
  await writeAudit({ action: "organization.logo_removed", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "organization", targetId: ctx.organizationId, ...meta });
}

/** The logo file of one company (the caller's own); 404 when there is none. */
export async function companyLogoResponse(organizationId: string): Promise<Response> {
  const [row] = await getDb().select({ logoKey: o.logoKey }).from(o).where(eq(o.id, organizationId));
  if (!row?.logoKey) throw new NotFoundError("No logo");
  const data = await getDocument(row.logoKey).catch(() => {
    throw new NotFoundError("No logo");
  });
  // The URL carries the logo's version (?v=), so a private cache keeps it until an admin changes it.
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": sniffType(data) ?? "application/octet-stream", "Cache-Control": "private, max-age=86400", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" }
  });
}

/** A stored logo's bytes for a PDF (null when the file is gone or isn't a PNG / JPG). */
export async function logoForPdf(logoKey: string | null): Promise<{ contentType: "image/png" | "image/jpeg"; data: Uint8Array } | null> {
  if (!logoKey) return null;
  try {
    const data = await getDocument(logoKey);
    const type = sniffType(data);
    return type === "image/png" || type === "image/jpeg" ? { contentType: type, data: new Uint8Array(data) } : null;
  } catch {
    return null;
  }
}
