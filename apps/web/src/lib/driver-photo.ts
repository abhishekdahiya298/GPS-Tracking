import { getDb, schema } from "@rio-gps/db";
import { and, eq, sql } from "drizzle-orm";
import type { DriverAuth } from "./driver-app";
import { deleteDocument, getDocument, putDocument, sniffType } from "./document-store";
import { NotFoundError, ValidationError } from "./errors";

/**
 * The driver's picture. The driver sets it in the driver app; the companies the driver works
 * for see it next to the driver's name (lists, map, load). It is the driver's own: one picture
 * for the person, shown to every company they are linked with, and removed by the driver.
 * Kept in the document store (never public); read through the API with the viewer's sign-in.
 */
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

const d = schema.drivers;

/** Every row of this person (one per company), found by their phone; alone when they have no phone. */
async function personRows(driverId: string) {
  const db = getDb();
  const [me] = await db.select({ id: d.id, phone: d.phone, organizationId: d.organizationId, photoKey: d.photoKey }).from(d).where(eq(d.id, driverId));
  if (!me) throw new NotFoundError("Driver not found");
  const rows = me.phone ? await db.select({ id: d.id, photoKey: d.photoKey }).from(d).where(eq(d.phone, me.phone)) : [{ id: me.id, photoKey: me.photoKey }];
  return { me, rows };
}

async function dropUnused(keys: (string | null)[]) {
  for (const key of new Set(keys.filter((k): k is string => !!k))) {
    const [{ n } = { n: 0 }] = await getDb().select({ n: sql<number>`count(*)::int` }).from(d).where(eq(d.photoKey, key));
    if (!n) await deleteDocument(key).catch(() => undefined);
  }
}

/** The driver sets or replaces their picture (driver app). Returns its version for the cache-busting URL. */
export async function setOwnPhoto(auth: DriverAuth, data: Buffer, now = new Date()): Promise<number> {
  if (data.length > MAX_PHOTO_BYTES) throw new ValidationError("That photo is over 8 MB. Choose a smaller one.");
  const contentType = sniffType(data);
  if (!contentType || !PHOTO_TYPES.includes(contentType)) throw new ValidationError("Choose a photo (JPG, PNG, WebP or HEIC).");
  const { me, rows } = await personRows(auth.driverId);
  const key = await putDocument(me.organizationId, me.id, contentType, data);
  try {
    for (const r of rows) await getDb().update(d).set({ photoKey: key, photoUpdatedAt: now }).where(eq(d.id, r.id));
  } catch (error) {
    await deleteDocument(key).catch(() => undefined);
    throw error;
  }
  await dropUnused(rows.map((r) => r.photoKey));
  return now.getTime();
}

/** The driver removes their picture everywhere. */
export async function removeOwnPhoto(auth: DriverAuth, now = new Date()): Promise<void> {
  const { rows } = await personRows(auth.driverId);
  for (const r of rows) if (r.photoKey) await getDb().update(d).set({ photoKey: null, photoUpdatedAt: now }).where(eq(d.id, r.id));
  await dropUnused(rows.map((r) => r.photoKey));
}

const TYPE_BY_EXT: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif" };

async function photoResponse(key: string | null): Promise<Response> {
  if (!key) throw new NotFoundError("No photo");
  const data = await getDocument(key);
  const type = sniffType(data) ?? TYPE_BY_EXT[key.split(".").pop() ?? ""] ?? "application/octet-stream";
  // The URL carries the photo's version (?v=), so a private cache can keep it until the driver changes it.
  return new Response(new Uint8Array(data), { headers: { "Content-Type": type, "Cache-Control": "private, max-age=86400", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } });
}

/** A company reads the picture of one of its own drivers; another company's driver is a 404. */
export async function driverPhotoForCompany(organizationId: string, driverId: string): Promise<Response> {
  const [row] = await getDb().select({ photoKey: d.photoKey }).from(d).where(and(eq(d.id, driverId), eq(d.organizationId, organizationId)));
  if (!row) throw new NotFoundError("Driver not found");
  return photoResponse(row.photoKey);
}

/** The driver reads their own picture. */
export async function ownPhoto(auth: DriverAuth): Promise<Response> {
  const [row] = await getDb().select({ photoKey: d.photoKey }).from(d).where(eq(d.id, auth.driverId));
  return photoResponse(row?.photoKey ?? null);
}
