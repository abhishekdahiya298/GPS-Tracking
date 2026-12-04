import type { TenantContext } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { deleteDocument, getDocument, MAX_DOCUMENT_BYTES, putDocument, sniffType } from "./document-store";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";

import { DRIVER_DOC_KINDS, DRIVER_DOC_LABEL, type DriverDocKind } from "./driver-document-kinds";

export { DRIVER_DOC_KINDS, DRIVER_DOC_LABEL, type DriverDocKind };

export interface DriverDocumentDto {
  id: string;
  kind: DriverDocKind;
  title: string;
  fileName: string;
  contentType: string;
  bytes: number;
  expiresOn: string | null;
  createdAt: string;
}

export const DriverDocumentFieldsSchema = z.object({
  kind: z.enum(DRIVER_DOC_KINDS, { message: "Choose what this document is" }),
  title: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(80).optional()),
  expiresOn: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date").optional())
});

/**
 * Driver paperwork belongs to carriers: the company that hired the driver keeps it. Brokers
 * (loads-only companies) follow other carriers' drivers and never see or add these.
 */
function assertCarrier(ctx: TenantContext) {
  if (ctx.modules && !ctx.modules.includes("gps")) throw new ForbiddenError("Driver documents are for carriers with their own drivers.");
}

async function driverOf(organizationId: string, driverId: string) {
  if (!z.string().uuid().safeParse(driverId).success) throw new NotFoundError("Driver not found");
  const [d] = await getDb()
    .select({ id: schema.drivers.id, name: schema.drivers.name })
    .from(schema.drivers)
    .where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, organizationId)));
  if (!d) throw new NotFoundError("Driver not found");
  return d;
}

const toDto = (r: typeof schema.driverDocuments.$inferSelect): DriverDocumentDto => ({
  id: r.id,
  kind: (DRIVER_DOC_KINDS as readonly string[]).includes(r.kind) ? (r.kind as DriverDocKind) : "other",
  title: r.title || DRIVER_DOC_LABEL[(r.kind as DriverDocKind) ?? "other"] || "Document",
  fileName: r.fileName ?? "document",
  contentType: r.contentType,
  bytes: r.bytes,
  expiresOn: r.expiresOn,
  createdAt: r.createdAt.toISOString()
});

export async function listDriverDocuments(ctx: TenantContext, driverId: string): Promise<DriverDocumentDto[]> {
  assertCarrier(ctx);
  await driverOf(ctx.organizationId, driverId);
  const rows = await getDb()
    .select()
    .from(schema.driverDocuments)
    .where(and(eq(schema.driverDocuments.organizationId, ctx.organizationId), eq(schema.driverDocuments.driverId, driverId), isNull(schema.driverDocuments.deletedAt)))
    .orderBy(desc(schema.driverDocuments.createdAt));
  return rows.map(toDto);
}

export async function addDriverDocument(ctx: TenantContext, driverId: string, input: { data: Buffer; fileName: string | null; fields: z.infer<typeof DriverDocumentFieldsSchema> }, meta: { ipAddress: string | null; userAgent: string | null }): Promise<DriverDocumentDto> {
  assertCarrier(ctx);
  const driver = await driverOf(ctx.organizationId, driverId);
  if (input.data.length === 0) throw new ValidationError("The file is empty");
  if (input.data.length > MAX_DOCUMENT_BYTES) throw new ValidationError("That file is over 15 MB. Take a photo or scan instead.");
  const type = sniffType(input.data);
  if (!type) throw new ValidationError("Add a photo (JPG, PNG, HEIC) or a PDF");
  const existing = await listDriverDocuments(ctx, driverId);
  if (existing.length >= 50) throw new ValidationError("This driver already has 50 documents. Remove old ones first.");
  const key = await putDocument(ctx.organizationId, driverId, type, input.data);
  const ext = type === "application/pdf" ? "pdf" : type.split("/")[1];
  const label = input.fields.title || DRIVER_DOC_LABEL[input.fields.kind];
  const [row] = await getDb()
    .insert(schema.driverDocuments)
    .values({
      organizationId: ctx.organizationId,
      driverId,
      kind: input.fields.kind,
      title: input.fields.title ?? null,
      fileKey: key,
      fileName: (input.fileName?.replace(/[^\w .()-]/g, "").slice(0, 80) || `${label}.${ext}`).trim(),
      contentType: type,
      bytes: input.data.length,
      expiresOn: input.fields.expiresOn ?? null,
      userId: ctx.userId
    })
    .returning();
  await writeAudit({ action: "driver.document_added", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: { kind: input.fields.kind, driver: driver.name }, ...meta });
  return toDto(row!);
}

export async function driverDocumentFile(ctx: TenantContext, driverId: string, docId: string): Promise<{ data: Buffer; contentType: string; fileName: string }> {
  assertCarrier(ctx);
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const [row] = await getDb()
    .select()
    .from(schema.driverDocuments)
    .where(and(eq(schema.driverDocuments.id, docId), eq(schema.driverDocuments.driverId, driverId), eq(schema.driverDocuments.organizationId, ctx.organizationId), isNull(schema.driverDocuments.deletedAt)));
  if (!row) throw new NotFoundError("Document not found");
  return { data: await getDocument(row.fileKey), contentType: row.contentType, fileName: row.fileName ?? "document" };
}

export async function removeDriverDocument(ctx: TenantContext, driverId: string, docId: string, meta: { ipAddress: string | null; userAgent: string | null }): Promise<void> {
  assertCarrier(ctx);
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const [row] = await getDb()
    .update(schema.driverDocuments)
    .set({ deletedAt: new Date() })
    .where(and(eq(schema.driverDocuments.id, docId), eq(schema.driverDocuments.driverId, driverId), eq(schema.driverDocuments.organizationId, ctx.organizationId), isNull(schema.driverDocuments.deletedAt)))
    .returning({ fileKey: schema.driverDocuments.fileKey, kind: schema.driverDocuments.kind });
  if (!row) throw new NotFoundError("Document not found");
  await deleteDocument(row.fileKey).catch(() => undefined);
  await writeAudit({ action: "driver.document_removed", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: { kind: row.kind }, ...meta });
}

// ---------- the driver's own documents (driver app, U4/U5) ----------

/** The signed-in driver's documents, kept with the company their sign-in belongs to (that company sees them). */
export async function listOwnDocuments(auth: { driverId: string; organizationId: string }): Promise<DriverDocumentDto[]> {
  const rows = await getDb()
    .select()
    .from(schema.driverDocuments)
    .where(and(eq(schema.driverDocuments.organizationId, auth.organizationId), eq(schema.driverDocuments.driverId, auth.driverId), isNull(schema.driverDocuments.deletedAt)))
    .orderBy(desc(schema.driverDocuments.createdAt));
  return rows.map(toDto);
}

/** The driver adds their own licence, medical card and so on (scan or file). Contracts are the company's to add. */
export async function addOwnDocument(auth: { driverId: string; organizationId: string }, input: { data: Buffer; fileName: string | null; fields: z.infer<typeof DriverDocumentFieldsSchema> }): Promise<DriverDocumentDto> {
  if (input.fields.kind === "contract") throw new ValidationError("Contracts are added by your company.");
  if (input.data.length === 0) throw new ValidationError("The file is empty");
  if (input.data.length > MAX_DOCUMENT_BYTES) throw new ValidationError("That file is over 15 MB. Take a photo or scan instead.");
  const type = sniffType(input.data);
  if (!type) throw new ValidationError("Add a photo (JPG, PNG, HEIC) or a PDF");
  if ((await listOwnDocuments(auth)).length >= 50) throw new ValidationError("You already have 50 documents. Remove old ones first.");
  const key = await putDocument(auth.organizationId, auth.driverId, type, input.data);
  const ext = type === "application/pdf" ? "pdf" : type.split("/")[1];
  const label = input.fields.title || DRIVER_DOC_LABEL[input.fields.kind];
  const [row] = await getDb()
    .insert(schema.driverDocuments)
    .values({
      organizationId: auth.organizationId,
      driverId: auth.driverId,
      kind: input.fields.kind,
      title: input.fields.title ?? null,
      fileKey: key,
      fileName: (input.fileName?.replace(/[^\w .()-]/g, "").slice(0, 80) || `${label}.${ext}`).trim(),
      contentType: type,
      bytes: input.data.length,
      expiresOn: input.fields.expiresOn ?? null,
      userId: null
    })
    .returning();
  await writeAudit({ action: "driver.document_added_by_driver", actorUserId: null, organizationId: auth.organizationId, targetType: "driver", targetId: auth.driverId, metadata: { kind: input.fields.kind }, ipAddress: null, userAgent: null });
  return toDto(row!);
}

export async function ownDocumentFile(auth: { driverId: string; organizationId: string }, docId: string): Promise<{ data: Buffer; contentType: string; fileName: string }> {
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const [row] = await getDb()
    .select()
    .from(schema.driverDocuments)
    .where(and(eq(schema.driverDocuments.id, docId), eq(schema.driverDocuments.driverId, auth.driverId), eq(schema.driverDocuments.organizationId, auth.organizationId), isNull(schema.driverDocuments.deletedAt)));
  if (!row) throw new NotFoundError("Document not found");
  return { data: await getDocument(row.fileKey), contentType: row.contentType, fileName: row.fileName ?? "document" };
}

/** The driver removes a document they added; ones the company added stay. */
export async function removeOwnDocument(auth: { driverId: string; organizationId: string }, docId: string): Promise<void> {
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const [row] = await getDb()
    .update(schema.driverDocuments)
    .set({ deletedAt: new Date() })
    .where(and(eq(schema.driverDocuments.id, docId), eq(schema.driverDocuments.driverId, auth.driverId), eq(schema.driverDocuments.organizationId, auth.organizationId), isNull(schema.driverDocuments.userId), isNull(schema.driverDocuments.deletedAt)))
    .returning({ fileKey: schema.driverDocuments.fileKey });
  if (!row) throw new NotFoundError("You can remove only documents you added. Ask your company to remove this one.");
  await deleteDocument(row.fileKey).catch(() => undefined);
}
