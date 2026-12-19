import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { getDocument } from "@/lib/document-store";
import { purgeDeletedDocuments } from "@/lib/document-trash";
import { listPlans } from "@/lib/plans";
import { POST as createPOST } from "@/app/api/loads/route";
import { GET as pwGET } from "@/app/api/loads/[id]/paperwork/route";
import { POST as docPOST } from "@/app/api/loads/[id]/documents/route";
import { DELETE as docDELETE, GET as docGET } from "@/app/api/loads/[id]/documents/[docId]/route";
import { GET as loadTrashGET } from "@/app/api/loads/[id]/documents/trash/route";
import { POST as loadRestorePOST } from "@/app/api/loads/[id]/documents/[docId]/restore/route";
import { POST as driverPwPOST } from "@/app/api/driver-app/loads/[id]/paperwork/route";
import { DELETE as driverDocDELETE } from "@/app/api/driver-app/loads/[id]/paperwork/[docId]/route";
import { GET as ddListGET, POST as ddAddPOST } from "@/app/api/drivers/[id]/documents/route";
import { DELETE as ddDELETE, GET as ddGET } from "@/app/api/drivers/[id]/documents/[docId]/route";
import { GET as ddTrashGET } from "@/app/api/drivers/[id]/documents/trash/route";
import { POST as ddRestorePOST } from "@/app/api/drivers/[id]/documents/[docId]/restore/route";
import { GET as vdListGET, POST as vdAddPOST } from "@/app/api/vehicles/[id]/documents/route";
import { DELETE as vdDELETE, GET as vdGET, PATCH as vdPATCH } from "@/app/api/vehicles/[id]/documents/[docId]/route";
import { GET as vdTrashGET } from "@/app/api/vehicles/[id]/documents/trash/route";
import { POST as vdRestorePOST } from "@/app/api/vehicles/[id]/documents/[docId]/restore/route";
import { GET as srListGET, POST as srAddPOST } from "@/app/api/vehicles/[id]/service-records/route";
import { DELETE as srDELETE, GET as srGET, PATCH as srPATCH } from "@/app/api/vehicles/[id]/service-records/[recordId]/route";
import { GET as srTrashGET } from "@/app/api/vehicles/[id]/service-records/trash/route";
import { POST as srRestorePOST } from "@/app/api/vehicles/[id]/service-records/[recordId]/restore/route";
import { driverPhone } from "./driver-app-client";

/**
 * Safe document delete (owner request 2026-12-17, after a load photo was lost with one click):
 * removing a file moves it to a 30-day trash (only admins and fleet managers), the file stays in
 * storage, the office restores it, and a daily purge erases it after 30 days.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const meta = { ipAddress: null, userAgent: null };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: "Metro", address: "1 Rue Notre-Dame, Montreal, QC", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };
const cookies: Record<string, string> = {};
let ipN = 1;
let orgA = "";
let vehicleId = "";
let otherVehicleId = "";
let driverId = "";

type Who = "admin" | "manager" | "dispatch" | "viewer" | "other";
type Trash = { items: { id: string; label: string; by: string | null; reason: string | null; daysLeft: number }[] };
type Pw = { items: { key: string; docs: { id: string }[] }[] };

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.21.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, who: Who, body?: unknown, query = "") =>
  new Request(`${BASE}/x${query}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const upload = (who: Who, fields: Record<string, string>, file: Buffer = PNG, name = "photo.png") => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set("file", new Blob([new Uint8Array(file)]), name);
  return new Request(`${BASE}/x`, { method: "POST", headers: { cookie: cookies[who]!, origin: BASE }, body: fd });
};
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const pd = (id: string, docId: string) => ({ params: Promise.resolve({ id, docId }) });
const pr = (id: string, recordId: string) => ({ params: Promise.resolve({ id, recordId }) });
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((x) => [x.name, x.id]));
  const [root] = await db.insert(schema.users).values({ email: "root@trash.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  orgA = (await createCustomer(root!.id, { name: "Trash Haulers", slug: "trash-a", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["RIO Fleet"], admin: { email: "first-a@trash.test", name: "First" } }, meta)).organizationId;
  const orgB = (await createCustomer(root!.id, { name: "Other Co", slug: "trash-b", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["RIO Fleet"], admin: { email: "first-b@trash.test", name: "First B" } }, meta)).organizationId;
  const mk = (email: string, name: string, slug: string, role: "ORG_ADMIN" | "FLEET_MANAGER" | "DISPATCHER" | "VIEWER") => createUserWithMembership({ email, name, password: PASSWORD, organizationSlug: slug, role });
  await mk("admin@trash.test", "Avery Admin", "trash-a", "ORG_ADMIN");
  await mk("manager@trash.test", "Maria Manager", "trash-a", "FLEET_MANAGER");
  await mk("dispatch@trash.test", "Dev Dispatch", "trash-a", "DISPATCHER");
  await mk("viewer@trash.test", "Val Viewer", "trash-a", "VIEWER");
  await mk("other@trash.test", "Oscar Other", "trash-b", "ORG_ADMIN");
  for (const w of ["admin", "manager", "dispatch", "viewer", "other"] as const) cookies[w] = await signIn(`${w}@trash.test`);
  const [v] = await db.insert(schema.vehicles).values({ organizationId: orgA, name: "Truck 7", type: "truck" }).returning();
  vehicleId = v!.id;
  const [v2] = await db.insert(schema.vehicles).values({ organizationId: orgB, name: "Truck 9", type: "truck" }).returning();
  otherVehicleId = v2!.id;
  const [d] = await db.insert(schema.drivers).values({ organizationId: orgA, name: "Harjit Singh", phone: "+14165550177" }).returning();
  driverId = d!.id;
});
afterAll(async () => {
  await closeDb();
});

describe("load paperwork trash", () => {
  let loadId = "";
  let docId = "";
  let fileKey = "";

  it("a fleet manager moves a photo to the trash with a reason; the file is kept", async () => {
    const created = await createPOST(req("POST", "dispatch", { reference: "TR-1", driverName: "Sam", driverPhone: "(416) 555-0191", pickup: PICKUP, delivery: DELIVERY }));
    expect(created.status).toBe(201);
    loadId = ((await created.json()) as { id: string }).id;
    const up = await docPOST(upload("dispatch", { itemKey: "pickup_seal" }), p(loadId));
    expect(up.status).toBe(201);
    docId = ((await up.json()) as Pw).items.find((i) => i.key === "pickup_seal")!.docs[0]!.id;
    fileKey = (await getDb().select().from(schema.loadDocuments).where(eq(schema.loadDocuments.id, docId)))[0]!.fileKey;

    // Dispatchers and viewers can't delete (or see the trash, or restore).
    expect((await docDELETE(req("DELETE", "dispatch", { reason: "blurry" }), pd(loadId, docId))).status).toBe(403);
    expect((await docDELETE(req("DELETE", "viewer"), pd(loadId, docId))).status).toBe(403);
    expect((await loadTrashGET(req("GET", "dispatch"), p(loadId))).status).toBe(403);
    // Another company's id: not found.
    expect((await docDELETE(req("DELETE", "other"), pd(loadId, docId))).status).toBe(404);

    expect((await docDELETE(req("DELETE", "manager", { reason: "blurry" }), pd(loadId, docId))).status).toBe(200);
    const pw = (await (await pwGET(req("GET", "dispatch"), p(loadId))).json()) as Pw;
    expect(pw.items.find((i) => i.key === "pickup_seal")!.docs).toEqual([]);
    // Gone from the live view, but the file is still in storage.
    expect((await docGET(req("GET", "dispatch"), pd(loadId, docId))).status).toBe(404);
    expect((await getDocument(fileKey)).equals(PNG)).toBe(true);
    const [row] = await getDb().select().from(schema.loadDocuments).where(eq(schema.loadDocuments.id, docId));
    expect(row).toMatchObject({ deleteReason: "blurry", purgedAt: null });
    expect(row!.deletedByUserId).not.toBeNull();
  });

  it("Recently deleted lists it with who and why; the preview opens for those who can restore", async () => {
    const trash = (await (await loadTrashGET(req("GET", "admin"), p(loadId))).json()) as Trash;
    expect(trash.items).toMatchObject([{ id: docId, label: "Seal photo", by: "Maria Manager", reason: "blurry", daysLeft: 30 }]);
    expect((await loadTrashGET(req("GET", "other"), p(loadId))).status).toBe(404);
    const preview = await docGET(req("GET", "admin", undefined, "?trash=1"), pd(loadId, docId));
    expect(preview.status).toBe(200);
    expect((await docGET(req("GET", "dispatch", undefined, "?trash=1"), pd(loadId, docId))).status).toBe(403);
  });

  it("restore brings it back; the timeline and audit log both record removed and restored", async () => {
    expect((await loadRestorePOST(req("POST", "dispatch"), pd(loadId, docId))).status).toBe(403);
    expect((await loadRestorePOST(req("POST", "other"), pd(loadId, docId))).status).toBe(404);
    const r = await loadRestorePOST(req("POST", "admin"), pd(loadId, docId));
    expect(r.status).toBe(200);
    expect(((await r.json()) as Pw).items.find((i) => i.key === "pickup_seal")!.docs.map((d) => d.id)).toEqual([docId]);
    expect((await docGET(req("GET", "dispatch"), pd(loadId, docId))).status).toBe(200);
    expect(((await (await loadTrashGET(req("GET", "admin"), p(loadId))).json()) as Trash).items).toEqual([]);
    // Restoring twice: nothing in the trash.
    expect((await loadRestorePOST(req("POST", "admin"), pd(loadId, docId))).status).toBe(404);
    const events = await getDb().select().from(schema.loadEvents).where(eq(schema.loadEvents.loadId, loadId));
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(["paperwork_removed", "paperwork_restored"]));
    expect(events.find((e) => e.type === "paperwork_removed")!.detail).toMatchObject({ label: "Seal photo", reason: "blurry", by: "team" });
    const audit = await getDb().select({ action: schema.auditLogs.action }).from(schema.auditLogs).where(eq(schema.auditLogs.targetId, loadId));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["paperwork.document_removed", "paperwork.document_restored"]));
  });

  it("the daily purge erases files deleted over 30 days ago, once, and they can't be restored", async () => {
    expect((await docDELETE(req("DELETE", "admin", { reason: "not-a-reason" }), pd(loadId, docId))).status).toBe(200);
    expect((await getDb().select().from(schema.loadDocuments).where(eq(schema.loadDocuments.id, docId)))[0]!.deleteReason).toBeNull();
    // 29 days in: still kept.
    await getDb().update(schema.loadDocuments).set({ deletedAt: daysAgo(29) }).where(eq(schema.loadDocuments.id, docId));
    await purgeDeletedDocuments();
    expect((await getDocument(fileKey)).equals(PNG)).toBe(true);
    // 31 days in: erased and marked.
    await getDb().update(schema.loadDocuments).set({ deletedAt: daysAgo(31) }).where(eq(schema.loadDocuments.id, docId));
    expect(await purgeDeletedDocuments(new Date(), 1)).toBeGreaterThanOrEqual(1);
    await expect(getDocument(fileKey)).rejects.toThrow();
    const [row] = await getDb().select().from(schema.loadDocuments).where(eq(schema.loadDocuments.id, docId));
    expect(row!.purgedAt).not.toBeNull();
    // Idempotent: nothing left to do for this row.
    const purgedAt = row!.purgedAt!.getTime();
    await purgeDeletedDocuments();
    expect((await getDb().select().from(schema.loadDocuments).where(eq(schema.loadDocuments.id, docId)))[0]!.purgedAt!.getTime()).toBe(purgedAt);
    expect((await loadRestorePOST(req("POST", "admin"), pd(loadId, docId))).status).toBe(404);
    expect(((await (await loadTrashGET(req("GET", "admin"), p(loadId))).json()) as Trash).items).toEqual([]);
  });

  it("a driver takes back their own photo before delivery: it goes to the office's trash", async () => {
    const phone = driverPhone();
    const link = (await (await createPOST(req("POST", "dispatch", { reference: "TR-2", driverName: "Jas", driverPhone: "(416) 555-0192", pickup: PICKUP, delivery: DELIVERY }))).json()) as { id: string; driverLink: string };
    await phone.signIn(link.driverLink);
    expect((await phone.answer(link.id, "accept")).status).toBe(200);
    const auth = { authorization: `Bearer ${phone.token}` };
    const fd = new FormData();
    fd.set("itemKey", "pickup_bol");
    fd.set("file", new Blob([new Uint8Array(PNG)]), "bol.png");
    expect((await driverPwPOST(new Request(`${BASE}/x`, { method: "POST", headers: auth, body: fd }), p(link.id))).status).toBe(201);
    const [doc] = await getDb().select().from(schema.loadDocuments).where(eq(schema.loadDocuments.loadId, link.id));
    const del = await driverDocDELETE(new Request(`${BASE}/x`, { method: "DELETE", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ reason: "wrong_load" }) }), pd(link.id, doc!.id));
    expect(del.status).toBe(200);
    const [row] = await getDb().select().from(schema.loadDocuments).where(eq(schema.loadDocuments.id, doc!.id));
    expect(row!.deletedAt).not.toBeNull();
    expect(row!.deletedByDriverId).toBe(row!.driverId);
    expect(row!.deleteReason).toBe("wrong_load");
    expect((await getDocument(row!.fileKey)).equals(PNG)).toBe(true);
    const trash = (await (await loadTrashGET(req("GET", "manager"), p(link.id))).json()) as Trash;
    expect(trash.items).toMatchObject([{ id: doc!.id, label: "Bill of lading (BOL)", by: "Jas", reason: "wrong_load" }]);
    const ev = await getDb().select().from(schema.loadEvents).where(and(eq(schema.loadEvents.loadId, link.id), eq(schema.loadEvents.type, "paperwork_removed")));
    expect(ev[0]!.detail).toMatchObject({ by: "driver", removedByDriver: true });
    expect((await loadRestorePOST(req("POST", "manager"), pd(link.id, doc!.id))).status).toBe(200);
  });
});

describe("driver documents trash", () => {
  it("delete → restore, permission and tenancy", async () => {
    const add = await ddAddPOST(upload("admin", { kind: "licence" }), p(driverId));
    expect(add.status).toBe(201);
    const { document } = (await add.json()) as { document: { id: string } };
    expect((await ddDELETE(req("DELETE", "dispatch"), pd(driverId, document.id))).status).toBe(403);
    expect((await ddDELETE(req("DELETE", "other"), pd(driverId, document.id))).status).toBe(404);
    expect((await ddDELETE(req("DELETE", "manager", { reason: "duplicate" }), pd(driverId, document.id))).status).toBe(204);
    expect(((await (await ddListGET(req("GET", "admin"), p(driverId))).json()) as { documents: unknown[] }).documents).toEqual([]);
    const trash = (await (await ddTrashGET(req("GET", "admin"), p(driverId))).json()) as Trash;
    expect(trash.items).toMatchObject([{ id: document.id, by: "Maria Manager", reason: "duplicate" }]);
    expect((await ddTrashGET(req("GET", "dispatch"), p(driverId))).status).toBe(403);
    expect((await ddGET(req("GET", "admin", undefined, "?trash=1"), pd(driverId, document.id))).status).toBe(200);
    expect((await ddRestorePOST(req("POST", "viewer"), pd(driverId, document.id))).status).toBe(403);
    expect((await ddRestorePOST(req("POST", "other"), pd(driverId, document.id))).status).toBe(404);
    expect((await ddRestorePOST(req("POST", "admin"), pd(driverId, document.id))).status).toBe(200);
    expect(((await (await ddListGET(req("GET", "admin"), p(driverId))).json()) as { documents: { id: string }[] }).documents.map((d) => d.id)).toEqual([document.id]);
    const audit = await getDb().select({ action: schema.auditLogs.action }).from(schema.auditLogs).where(eq(schema.auditLogs.targetId, driverId));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["driver.document_removed", "driver.document_restored"]));
  });
});

describe("vehicle documents and service records trash", () => {
  it("a vehicle document goes to the trash (it used to be deleted outright) and comes back", async () => {
    const add = await vdAddPOST(upload("admin", { category: "Insurance", title: "2027 insurance" }), p(vehicleId));
    expect(add.status).toBe(201);
    const docId = ((await add.json()) as { documents: { id: string }[] }).documents[0]!.id;
    expect((await vdDELETE(req("DELETE", "dispatch"), pd(vehicleId, docId))).status).toBe(403);
    expect((await vdDELETE(req("DELETE", "other"), pd(vehicleId, docId))).status).toBe(404);
    expect((await vdDELETE(req("DELETE", "manager", { reason: "other" }), pd(vehicleId, docId))).status).toBe(200);
    expect(((await (await vdListGET(req("GET", "admin"), p(vehicleId))).json()) as { documents: unknown[] }).documents).toEqual([]);
    expect((await vdGET(req("GET", "admin"), pd(vehicleId, docId))).status).toBe(404);
    expect((await vdGET(req("GET", "admin", undefined, "?trash=1"), pd(vehicleId, docId))).status).toBe(200);
    const trash = (await (await vdTrashGET(req("GET", "admin"), p(vehicleId))).json()) as Trash;
    expect(trash.items).toMatchObject([{ id: docId, label: "2027 insurance", by: "Maria Manager", reason: "other" }]);
    expect((await vdTrashGET(req("GET", "other"), p(otherVehicleId))).status).toBe(200);
    expect((await vdRestorePOST(req("POST", "other"), pd(vehicleId, docId))).status).toBe(404);
    expect((await vdRestorePOST(req("POST", "dispatch"), pd(vehicleId, docId))).status).toBe(403);
    expect((await vdRestorePOST(req("POST", "admin"), pd(vehicleId, docId))).status).toBe(200);
    expect(((await (await vdListGET(req("GET", "admin"), p(vehicleId))).json()) as { documents: { id: string }[] }).documents.map((d) => d.id)).toEqual([docId]);
  });

  it("a service record keeps its receipt in the trash and comes back whole", async () => {
    const fd = new FormData();
    fd.set("kind", "repair");
    fd.set("title", "Brake job");
    fd.set("servicedOn", "2026-12-10");
    fd.set("file", new Blob(["%PDF-1.4 invoice"]), "invoice.pdf");
    const add = await srAddPOST(new Request(`${BASE}/x`, { method: "POST", headers: { cookie: cookies.admin!, origin: BASE }, body: fd }), p(vehicleId));
    expect(add.status).toBe(201);
    const id = ((await add.json()) as { records: { id: string }[] }).records[0]!.id;
    expect((await srDELETE(req("DELETE", "dispatch"), pr(vehicleId, id))).status).toBe(403);
    expect((await srDELETE(req("DELETE", "admin", { reason: "duplicate" }), pr(vehicleId, id))).status).toBe(200);
    const [row] = await getDb().select().from(schema.vehicleServiceRecords).where(eq(schema.vehicleServiceRecords.id, id));
    expect(row!.fileKey).not.toBeNull();
    expect((await getDocument(row!.fileKey!)).toString()).toBe("%PDF-1.4 invoice");
    expect(((await (await srTrashGET(req("GET", "manager"), p(vehicleId))).json()) as Trash).items).toMatchObject([{ id, label: "Brake job", by: "Avery Admin", reason: "duplicate" }]);
    expect((await srRestorePOST(req("POST", "admin"), pr(vehicleId, id))).status).toBe(200);
    expect(((await (await srListGET(req("GET", "admin"), p(vehicleId))).json()) as { records: { id: string; hasFile: boolean }[] }).records).toMatchObject([{ id, hasFile: true }]);
  });
});

describe("editing vehicle documents and service records", () => {
  const patch = (who: Who, fields: Record<string, string>, file?: { data: string; name: string }) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    if (file) fd.set("file", new Blob([file.data]), file.name);
    return new Request(`${BASE}/x`, { method: "PATCH", headers: { cookie: cookies[who]!, origin: BASE }, body: fd });
  };

  it("a document's type, name and expiry change; the file stays unless a new one is sent; tenancy and roles hold", async () => {
    const add = await vdAddPOST(upload("admin", { category: "Insurance", title: "Insurance 2026", expiresOn: "2026-03-01" }), p(vehicleId));
    expect(add.status).toBe(201);
    const docId = ((await add.json()) as { documents: { id: string; title: string }[] }).documents.find((d) => d.title === "Insurance 2026")!.id;
    const edit = { category: "Registration", title: "Registration 2027", expiresOn: "2027-03-01" };
    expect((await vdPATCH(patch("viewer", edit), pd(vehicleId, docId))).status).toBe(403);
    expect((await vdPATCH(patch("dispatch", edit), pd(vehicleId, docId))).status).toBe(403);
    expect((await vdPATCH(patch("other", edit), pd(vehicleId, docId))).status).toBe(404);
    expect((await vdPATCH(patch("other", edit), pd(otherVehicleId, docId))).status).toBe(404);
    expect((await vdPATCH(patch("manager", { ...edit, title: "" }), pd(vehicleId, docId))).status).toBe(400);
    const ok = await vdPATCH(patch("manager", edit), pd(vehicleId, docId));
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { documents: { id: string }[] }).documents.find((d) => d.id === docId)).toMatchObject({ category: "Registration", title: "Registration 2027", expiresOn: "2027-03-01", contentType: "image/png" });
    // Clearing the expiry, then replacing the file with a PDF.
    expect((await vdPATCH(patch("admin", { ...edit, expiresOn: "" }, { data: "%PDF-1.4 new", name: "reg.pdf" }), pd(vehicleId, docId))).status).toBe(200);
    const [row] = await getDb().select().from(schema.vehicleDocuments).where(eq(schema.vehicleDocuments.id, docId));
    expect(row).toMatchObject({ expiresOn: null, contentType: "application/pdf" });
    expect((await getDocument(row!.fileKey)).toString()).toBe("%PDF-1.4 new");
    expect((await vdPATCH(patch("admin", edit, { data: "not a document", name: "x.txt" }), pd(vehicleId, docId))).status).toBe(400);
    const audit = await getDb().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "vehicle.document_updated"), eq(schema.auditLogs.organizationId, orgA)));
    expect(audit.length).toBe(2);
  });

  it("a service record's details change, a receipt can be added later, and an emptied cost is cleared", async () => {
    const fd = new FormData();
    fd.set("kind", "repair");
    fd.set("title", "Tire change");
    fd.set("servicedOn", "2026-12-01");
    fd.set("cost", "450");
    const add = await srAddPOST(new Request(`${BASE}/x`, { method: "POST", headers: { cookie: cookies.admin!, origin: BASE }, body: fd }), p(vehicleId));
    const id = ((await add.json()) as { records: { id: string; title: string }[] }).records.find((r) => r.title === "Tire change")!.id;
    const edit = { kind: "invoice", title: "Tire invoice", servicedOn: "2026-12-02", cost: "480.25", currency: "USD", vendor: "401 Tire", odometerKm: "412300", note: "" };
    expect((await srPATCH(patch("dispatch", edit), pr(vehicleId, id))).status).toBe(403);
    expect((await srPATCH(patch("other", edit), pr(otherVehicleId, id))).status).toBe(404);
    expect((await srPATCH(patch("admin", { ...edit, cost: "abc" }), pr(vehicleId, id))).status).toBe(400);
    const ok = await srPATCH(patch("manager", edit, { data: "%PDF-1.4 tire", name: "tire.pdf" }), pr(vehicleId, id));
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { records: { id: string }[] }).records.find((r) => r.id === id)).toMatchObject({ kind: "invoice", title: "Tire invoice", servicedOn: "2026-12-02", costCents: 48025, currency: "USD", vendor: "401 Tire", odometerKm: 412300, hasFile: true });
    expect(await (await srGET(req("GET", "admin"), pr(vehicleId, id))).text()).toBe("%PDF-1.4 tire");
    const cleared = await srPATCH(patch("admin", { ...edit, cost: "", vendor: "" }), pr(vehicleId, id));
    expect(((await cleared.json()) as { records: { id: string }[] }).records.find((r) => r.id === id)).toMatchObject({ costCents: null, vendor: null, hasFile: true });
  });
});
