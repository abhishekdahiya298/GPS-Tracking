import { getDb, schema } from "@rio-gps/db";
import type { TenantContext } from "@rio-gps/core";
import { purgeCutoff, type DeleteReason } from "@rio-gps/core/document-trash";
import { and, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { sharingTargets, type DriverAuth } from "./driver-app";
import { deleteDocument, DOCUMENT_TYPES, getDocument, putDocument, sniffType } from "./document-store";
import { writeAudit } from "./audit";
import { trashRow, type TrashItemDto } from "./document-trash";
import { NotFoundError, ValidationError } from "./errors";
import { isCarrierPlan } from "./fuel-receipts";
import { dateOnly } from "./date-input";

const documents = schema.vehicleDocuments;
const fields = {
  id: documents.id, category: documents.category, title: documents.title,
  contentType: documents.contentType, expiresOn: documents.expiresOn, createdAt: documents.createdAt
};
const uuid = z.string().uuid();
export const VehicleDocumentInput = z.object({
  category: z.enum(["Registration", "Insurance", "Inspection", "Permit", "Other"]),
  title: z.string().trim().min(1).max(100),
  expiresOn: z.union([dateOnly(), z.literal("")]).optional()
});

export async function vehiclePaperworkOrganizations(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const s = schema.subscriptions;
  const rows = await getDb().select({ id: s.organizationId, options: schema.plans.options, modules: s.modules })
    .from(s).innerJoin(schema.plans, eq(s.planId, schema.plans.id))
    .where(and(inArray(s.organizationId, ids), isNull(s.endedAt)));
  return new Set(rows.filter(row => isCarrierPlan(row.options as never, row.modules)).map(row => row.id));
}

export async function requireCarrierVehicle(organizationId: string, vehicleId: string) {
  if (!uuid.safeParse(vehicleId).success || !(await vehiclePaperworkOrganizations([organizationId])).has(organizationId)) {
    throw new NotFoundError("Vehicle paperwork unavailable");
  }
  const v = schema.vehicles;
  const [vehicle] = await getDb().select({ id: v.id, name: v.name }).from(v)
    .where(and(eq(v.id, vehicleId), eq(v.organizationId, organizationId)));
  if (!vehicle) throw new NotFoundError("Vehicle paperwork unavailable");
  return vehicle;
}

export async function driverDocumentVehicles(auth: DriverAuth) {
  const assignments = (await sharingTargets(auth.driverId)).filter(target => target.vehicleId);
  const allowed = await vehiclePaperworkOrganizations(assignments.map(target => target.organizationId));
  const scopes = assignments.filter(target => allowed.has(target.organizationId));
  if (!scopes.length) return [];
  const v = schema.vehicles;
  const o = schema.organizations;
  return getDb().select({ id: v.id, name: v.name, organizationId: v.organizationId, company: o.name })
    .from(v).innerJoin(o, eq(v.organizationId, o.id))
    .where(or(...scopes.map(target => and(eq(v.id, target.vehicleId!), eq(v.organizationId, target.organizationId)))));
}

export async function driverDocumentVehicle(auth: DriverAuth, vehicleId: string) {
  if (!uuid.safeParse(vehicleId).success) throw new NotFoundError("Vehicle paperwork unavailable");
  const v = (await driverDocumentVehicles(auth)).find(vehicle => vehicle.id === vehicleId);
  if (!v) throw new NotFoundError("Vehicle paperwork unavailable");
  return v;
}

export function listVehicleDocuments(organizationId: string, vehicleId: string) {
  return getDb().select(fields).from(documents)
    .where(and(eq(documents.organizationId, organizationId), eq(documents.vehicleId, vehicleId), isNull(documents.deletedAt)))
    .orderBy(desc(documents.createdAt), desc(documents.id));
}

export async function addVehicleDocument(organizationId: string, vehicleId: string, input: z.infer<typeof VehicleDocumentInput>, data: Buffer) {
  const contentType = sniffType(data);
  // Same types as driver and load paperwork, including iPhone photos (HEIC/HEIF).
  if (!contentType || !DOCUMENT_TYPES.includes(contentType)) {
    throw new ValidationError("Choose a PDF or a photo (JPG, PNG, WebP or HEIC).");
  }
  const fileKey = await putDocument(organizationId, vehicleId, contentType, data);
  try {
    await getDb().insert(documents).values({ ...input, organizationId, vehicleId, expiresOn: input.expiresOn || null, contentType, fileKey });
  } catch (error) {
    await deleteDocument(fileKey).catch(() => undefined);
    throw error;
  }
}

function documentScope(organizationId: string, vehicleId: string, docId: string) {
  if (!uuid.safeParse(docId).success) throw new NotFoundError("Document unavailable");
  return and(eq(documents.organizationId, organizationId), eq(documents.vehicleId, vehicleId), eq(documents.id, docId));
}

/** A live document; with `trash`, one in the trash instead (Recently deleted preview, documents.delete). */
export async function findVehicleDocument(organizationId: string, vehicleId: string, docId: string, trash = false, now = new Date()) {
  const [file] = await getDb().select({ contentType: documents.contentType, fileKey: documents.fileKey }).from(documents)
    .where(and(documentScope(organizationId, vehicleId, docId), trash ? and(gt(documents.deletedAt, purgeCutoff(now)), isNull(documents.purgedAt)) : isNull(documents.deletedAt)));
  if (!file) throw new NotFoundError("Document unavailable");
  return file;
}

/** Moves a vehicle document to the 30-day trash (documents.delete). The file is kept until the purge. */
export async function removeVehicleDocument(ctx: TenantContext, vehicleId: string, docId: string, meta: { ipAddress: string | null; userAgent: string | null }, reason: DeleteReason | null = null, now = new Date()) {
  const [file] = await getDb().update(documents)
    .set({ deletedAt: now, deletedByUserId: ctx.userId, deleteReason: reason })
    .where(and(documentScope(ctx.organizationId, vehicleId, docId), isNull(documents.deletedAt)))
    .returning({ category: documents.category });
  if (!file) throw new NotFoundError("Document unavailable");
  await writeAudit({ action: "vehicle.document_removed", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "vehicle", targetId: vehicleId, metadata: { documentId: docId, category: file.category, reason, trash: true }, ...meta });
}

export async function vehicleDocumentTrash(organizationId: string, vehicleId: string, now = new Date()): Promise<TrashItemDto[]> {
  const rows = await getDb()
    .select({ doc: documents, userName: schema.users.name })
    .from(documents)
    .leftJoin(schema.users, eq(schema.users.id, documents.deletedByUserId))
    .where(and(eq(documents.organizationId, organizationId), eq(documents.vehicleId, vehicleId), gt(documents.deletedAt, purgeCutoff(now)), isNull(documents.purgedAt)))
    .orderBy(desc(documents.deletedAt))
    .limit(100);
  return rows.map(({ doc, userName }) => trashRow({ id: doc.id, label: doc.title, contentType: doc.contentType, fileName: null, deletedAt: doc.deletedAt, by: userName, reason: doc.deleteReason }, now));
}

export async function restoreVehicleDocument(ctx: TenantContext, vehicleId: string, docId: string, meta: { ipAddress: string | null; userAgent: string | null }, now = new Date()) {
  const [file] = await getDb().update(documents)
    .set({ deletedAt: null, deletedByUserId: null, deleteReason: null })
    .where(and(documentScope(ctx.organizationId, vehicleId, docId), gt(documents.deletedAt, purgeCutoff(now)), isNull(documents.purgedAt)))
    .returning({ category: documents.category });
  if (!file) throw new NotFoundError("This file is no longer in the trash");
  await writeAudit({ action: "vehicle.document_restored", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "vehicle", targetId: vehicleId, metadata: { documentId: docId, category: file.category }, ...meta });
}

export async function vehicleDocumentResponse(file: Awaited<ReturnType<typeof findVehicleDocument>>, download = false) {
  const suffix = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.contentType] ?? "bin";
  return new Response(new Uint8Array(await getDocument(file.fileKey)), { headers: {
    "Content-Type": file.contentType,
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="vehicle-paperwork.${suffix}"`,
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff"
  } });
}

/**
 * Edit a vehicle document's details (type, name, expiry); `data` replaces the file when given.
 * The old file stays in the store (it isn't deleted when replaced, like the 30-day trash keeps files).
 */
export async function updateVehicleDocument(ctx: TenantContext, vehicleId: string, docId: string, input: z.infer<typeof VehicleDocumentInput>, data: Buffer | null, meta: { ipAddress: string | null; userAgent: string | null }) {
  let file: { contentType: string; fileKey: string } | null = null;
  if (data) {
    const contentType = sniffType(data);
    if (!contentType || !DOCUMENT_TYPES.includes(contentType)) throw new ValidationError("Choose a PDF or a photo (JPG, PNG, WebP or HEIC).");
    file = { contentType, fileKey: await putDocument(ctx.organizationId, vehicleId, contentType, data) };
  }
  const [row] = await getDb().update(documents)
    .set({ category: input.category, title: input.title, expiresOn: input.expiresOn || null, ...(file ?? {}) })
    .where(and(documentScope(ctx.organizationId, vehicleId, docId), isNull(documents.deletedAt)))
    .returning({ id: documents.id });
  if (!row) {
    if (file) await deleteDocument(file.fileKey).catch(() => undefined);
    throw new NotFoundError("Document unavailable");
  }
  await writeAudit({ action: "vehicle.document_updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "vehicle", targetId: vehicleId, metadata: { documentId: docId, category: input.category, fileReplaced: !!file }, ...meta });
}
