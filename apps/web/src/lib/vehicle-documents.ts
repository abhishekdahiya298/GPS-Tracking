import { planMenuOf } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { sharingTargets, type DriverAuth } from "./driver-app";
import { deleteDocument, DOCUMENT_TYPES, getDocument, putDocument, sniffType } from "./document-store";
import { NotFoundError, ValidationError } from "./errors";

const documents = schema.vehicleDocuments;
const fields = {
  id: documents.id, category: documents.category, title: documents.title,
  contentType: documents.contentType, expiresOn: documents.expiresOn, createdAt: documents.createdAt
};
const uuid = z.string().uuid();
export const VehicleDocumentInput = z.object({
  category: z.enum(["Registration", "Insurance", "Inspection", "Permit", "Other"]),
  title: z.string().trim().min(1).max(100),
  expiresOn: z.union([z.string().date(), z.literal("")]).optional()
});

export async function vehiclePaperworkOrganizations(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const s = schema.subscriptions;
  const rows = await getDb().select({ id: s.organizationId, options: schema.plans.options, modules: s.modules })
    .from(s).innerJoin(schema.plans, eq(s.planId, schema.plans.id))
    .where(and(inArray(s.organizationId, ids), isNull(s.endedAt)));
  return new Set(rows.filter(row => {
    const menu = planMenuOf(row.options);
    return menu === "carrier" || (menu === "full" && Array.isArray(row.modules) && row.modules.includes("gps"));
  }).map(row => row.id));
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
    .where(and(eq(documents.organizationId, organizationId), eq(documents.vehicleId, vehicleId)))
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

export async function findVehicleDocument(organizationId: string, vehicleId: string, docId: string) {
  const [file] = await getDb().select({ contentType: documents.contentType, fileKey: documents.fileKey }).from(documents)
    .where(documentScope(organizationId, vehicleId, docId));
  if (!file) throw new NotFoundError("Document unavailable");
  return file;
}

export async function removeVehicleDocument(organizationId: string, vehicleId: string, docId: string) {
  const [file] = await getDb().delete(documents).where(documentScope(organizationId, vehicleId, docId))
    .returning({ fileKey: documents.fileKey });
  if (!file) throw new NotFoundError("Document unavailable");
  await deleteDocument(file.fileKey).catch(() => undefined);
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
