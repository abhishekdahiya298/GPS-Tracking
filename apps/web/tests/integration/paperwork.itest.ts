import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { setEmailTransportForTests, type EmailMessage } from "@/lib/email";
import { raiseLoadAlerts } from "@/lib/load-tracking";
import { paperworkCounts, runPaperworkReminders } from "@/lib/paperwork";
import { POST as createPOST } from "@/app/api/loads/route";
import { POST as statusPOST } from "@/app/api/loads/[id]/status/route";
import { GET as pwGET, PUT as pwPUT } from "@/app/api/loads/[id]/paperwork/route";
import { POST as docPOST } from "@/app/api/loads/[id]/documents/route";
import { DELETE as docDELETE, GET as docGET, PATCH as docPATCH, POST as docTicketPOST } from "@/app/api/loads/[id]/documents/[docId]/route";
import { GET as packetGET, POST as packetPOST } from "@/app/api/loads/[id]/packet/route";
import { GET as settingsGET, PUT as settingsPUT } from "@/app/api/organization/paperwork/route";
import { GET as driverPwGET, POST as driverPwPOST } from "@/app/api/driver-app/loads/[id]/paperwork/route";
import { DELETE as driverDocDELETE, GET as driverDocView, POST as driverDocTicket } from "@/app/api/driver-app/loads/[id]/paperwork/[docId]/route";
import { GET as viewReceipt, POST as openReceipt } from "@/app/api/driver-app/loads/[id]/paperwork/receipts/[docId]/route";
import { driverPhone } from "./driver-app-client";
import { GET as lookupGET } from "@/app/api/drivers/lookup/route";
import { listPlatformDrivers } from "@/lib/platform-drivers";
import { listPlans } from "@/lib/plans";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
let ipN = 1;
const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: "Metro", address: "1 Rue Notre-Dame, Montreal, QC", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: null };
// A 1×1 PNG and a tiny PDF.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const outbox: EmailMessage[] = [];

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.9.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const upload = (path: string, headers: Record<string, string>, fields: Record<string, string>, file: Buffer, name = "bol.png") => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set("file", new Blob([new Uint8Array(file)]), name);
  return new Request(`${BASE}${path}`, { method: "POST", headers, body: fd });
};
const p = (id: string) => ({ params: Promise.resolve({ id }) });

let loadId = "";
const phone = driverPhone();

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  await db.insert(schema.organizations).values([{ name: "Northbound Freight", slug: "pw-a" }, { name: "Other Co", slug: "pw-b" }]);
  const mk = (email: string, slug: string, role: "ORG_ADMIN" | "DISPATCHER" | "VIEWER") => createUserWithMembership({ email, name: email.split("@")[0]!, password: PASSWORD, organizationSlug: slug, role });
  await mk("admin@pw.test", "pw-a", "ORG_ADMIN");
  await mk("dispatch@pw.test", "pw-a", "DISPATCHER");
  await mk("other@pw.test", "pw-b", "ORG_ADMIN");
  for (const [k, e] of [["admin", "admin@pw.test"], ["dispatch", "dispatch@pw.test"], ["other", "other@pw.test"]] as const) cookies[k] = await signIn(e);
  setEmailTransportForTests(async (m) => {
    outbox.push(m);
  });
});
afterAll(async () => {
  setEmailTransportForTests(null);
  await closeDb();
});

describe("load paperwork", () => {
  it("companies start with the RIO GPS list and can change it; dispatchers can't", async () => {
    const g = (await (await settingsGET(req("GET", "/api/organization/paperwork", "dispatch"))).json()) as { settings: { items: { key: string; mode: string }[]; sendWhen: string } };
    expect(g.settings.items.find((i) => i.key === "delivery_pod")?.mode).toBe("required");
    expect(g.settings.sendWhen).toBe("delivered");
    const items = g.settings.items.map((i) => (i.key === "pickup_seal" ? { ...i, mode: "required" } : i));
    expect((await settingsPUT(req("PUT", "/api/organization/paperwork", "dispatch", { items, recipients: [], toCreator: true, sendWhen: "manual" }))).status).toBe(403);
    const r = await settingsPUT(req("PUT", "/api/organization/paperwork", "admin", { items, recipients: ["billing@northbound.test"], toCreator: true, sendWhen: "manual" }));
    expect(r.status).toBe(200);
  });

  it("a load uses the company list, can change it, and counts what is missing once the stop is reached", async () => {
    const res = await createPOST(req("POST", "/api/loads", "dispatch", { reference: "PW-1", driverName: "Sam", driverPhone: "(416) 555-0131", pickup: PICKUP, delivery: DELIVERY, paperwork: [{ key: "pickup_freight", mode: "off" }] }));
    expect(res.status).toBe(201);
    loadId = ((await res.json()) as { id: string }).id;
    let pw = (await (await pwGET(req("GET", "", "dispatch"), p(loadId))).json()) as { items: { key: string; mode: string; missing: boolean }[]; missing: number; customized: boolean };
    expect(pw.customized).toBe(true);
    expect(pw.items.map((i) => i.key)).not.toContain("pickup_freight");
    expect(pw.missing).toBe(0); // nothing is due before pickup
    await getDb().update(schema.loads).set({ status: "at_pickup" }).where(eq(schema.loads.id, loadId));
    pw = (await (await pwGET(req("GET", "", "dispatch"), p(loadId))).json()) as typeof pw;
    expect(pw.items.filter((i) => i.missing).map((i) => i.key).sort()).toEqual(["pickup_bol", "pickup_seal"]);
    // Changing this load only.
    const put = await pwPUT(req("PUT", "", "dispatch", { items: [{ key: "pickup_seal", mode: "optional" }] }), p(loadId));
    expect(((await put.json()) as typeof pw).missing).toBe(1);
  });

  it("the team uploads a file; only the load's company can open it; the type is checked", async () => {
    const h = { cookie: cookies.dispatch!, origin: BASE };
    expect((await docPOST(upload(`/api/loads/${loadId}/documents`, h, { itemKey: "pickup_bol" }, Buffer.from("not a picture")), p(loadId))).status).toBe(400);
    const r = await docPOST(upload(`/api/loads/${loadId}/documents`, h, { itemKey: "pickup_bol" }, PNG), p(loadId));
    expect(r.status).toBe(201);
    const pw = (await r.json()) as { missing: number; items: { key: string; docs: { id: string; contentType: string; by: string }[] }[] };
    expect(pw.missing).toBe(0);
    const doc = pw.items.find((i) => i.key === "pickup_bol")!.docs[0]!;
    expect(doc).toMatchObject({ contentType: "image/png", by: "team" });
    expect(JSON.stringify(pw)).not.toContain("fileKey");
    const ok = await docGET(req("GET", "", "dispatch"), { params: Promise.resolve({ id: loadId, docId: doc.id }) });
    expect(ok.status).toBe(200);
    expect(Buffer.from(await ok.arrayBuffer()).equals(PNG)).toBe(true);
    expect((await docGET(req("GET", "", "other"), { params: Promise.resolve({ id: loadId, docId: doc.id }) })).status).toBe(404);
    // The phone app opens it in its in-app browser with a short ticket (no session header there).
    const dp = { params: Promise.resolve({ id: loadId, docId: doc.id }) };
    expect((await docTicketPOST(req("POST", "", "other"), dp)).status).toBe(404);
    const t = await docTicketPOST(req("POST", "", "dispatch"), dp);
    expect(t.status).toBe(200);
    const { ticket } = (await t.json()) as { ticket: string };
    const viaTicket = await docGET(new Request(`${BASE}/api/loads/${loadId}/documents/${doc.id}?ticket=${ticket}`), dp);
    expect(viaTicket.status).toBe(200);
    expect(Buffer.from(await viaTicket.arrayBuffer()).equals(PNG)).toBe(true);
    expect((await docGET(new Request(`${BASE}/x?ticket=${ticket}`), { params: Promise.resolve({ id: loadId, docId: "00000000-0000-4000-8000-000000000000" }) })).status).toBe(404);
  });

  it("the driver sends a scan from the app for their own load only", async () => {
    // The driver joins through the app link and accepts (their company's driver loads need no accept; this one is outside).
    const link = (await (await createPOST(req("POST", "/api/loads", "dispatch", { reference: "PW-2", driverPhone: "(416) 555-0132", pickup: PICKUP, delivery: DELIVERY }))).json()) as { id: string; driverLink: string };
    await phone.signIn(link.driverLink);
    expect((await phone.answer(link.id, "accept")).status).toBe(200);
    const auth = { authorization: `Bearer ${phone.token}` };
    const list = (await (await driverPwGET(new Request(`${BASE}/x`, { headers: auth }), p(link.id))).json()) as { items: { key: string; due: boolean }[] };
    expect(list.items.map((i) => i.key)).toContain("delivery_pod");
    const up = await driverPwPOST(upload("/x", auth, { itemKey: "delivery_pod", method: "scan", lat: "45.5", lon: "-73.55", capturedAt: new Date().toISOString() }, PNG), p(link.id));
    expect(up.status).toBe(201);
    const [row] = await getDb().select().from(schema.loadDocuments).where(eq(schema.loadDocuments.loadId, link.id));
    expect(row).toMatchObject({ method: "scan", itemKey: "delivery_pod" });
    expect(row!.driverId).not.toBeNull();
    // Someone else's load: the driver can't touch it.
    expect((await driverPwPOST(upload("/x", auth, { itemKey: "pickup_bol" }, PNG), p(loadId))).status).toBe(404);
  });

  it("before delivery the driver opens what they sent and takes back a wrong photo; never a company document or another load's file", async () => {
    const [l] = await getDb().select().from(schema.loads).where(eq(schema.loads.reference, "PW-2"));
    const id = l!.id;
    const auth = { authorization: `Bearer ${phone.token}` };
    const dp = (docId: string, load = id) => ({ params: Promise.resolve({ id: load, docId }) });
    // A second, wrong photo to take back.
    const sentNow = await driverPwPOST(upload("/x", auth, { itemKey: "delivery_pod", method: "camera" }, PNG, "blurry.png"), p(id));
    expect(sentNow.status).toBe(201);
    // The answer to an upload already lists what was sent, so the app shows View and Remove at once.
    const afterUpload = (await sentNow.json()) as { items: { key: string; files: { id: string; mine: boolean }[] }[] };
    expect(afterUpload.items.find((i) => i.key === "delivery_pod")!.files).toHaveLength(2);
    expect(afterUpload.items.find((i) => i.key === "delivery_pod")!.files.every((f) => f.mine)).toBe(true);
    const docs = await getDb().select().from(schema.loadDocuments).where(and(eq(schema.loadDocuments.loadId, id), isNull(schema.loadDocuments.deletedAt)));
    expect(docs).toHaveLength(2);
    const wrong = docs.find((d) => d.fileName === "blurry.png")!;
    // Opens with a 90-second ticket (the viewer can't send the sign-in header).
    const { ticket } = (await (await driverDocTicket(new Request(BASE, { method: "POST", headers: auth }), dp(wrong.id))).json()) as { ticket: string };
    const view = await driverDocView(new Request(`${BASE}/x?ticket=${ticket}`), dp(wrong.id));
    expect(view.status).toBe(200);
    expect(view.headers.get("content-type")).toBe("image/png");
    // The ticket is for that file only.
    expect((await driverDocView(new Request(`${BASE}/x?ticket=${ticket}`), dp(docs.find((d) => d.id !== wrong.id)!.id))).status).toBe(404);
    // A company document on the same load: the driver gets nothing.
    const [office] = await getDb().insert(schema.loadDocuments).values({ organizationId: l!.organizationId, loadId: id, itemKey: "office_rate_con", stop: "office", fileKey: "x/y/z.pdf", contentType: "application/pdf", bytes: 10 }).returning();
    expect((await driverDocTicket(new Request(BASE, { method: "POST", headers: auth }), dp(office!.id))).status).toBe(404);
    expect((await driverDocDELETE(new Request(BASE, { method: "DELETE", headers: auth }), dp(office!.id))).status).toBe(404);
    await getDb().delete(schema.loadDocuments).where(eq(schema.loadDocuments.id, office!.id));
    // Another company's load: nothing.
    expect((await driverDocDELETE(new Request(BASE, { method: "DELETE", headers: auth }), dp(wrong.id, loadId))).status).toBe(404);
    // Takes the wrong one back; the good one stays, and the timeline notes it.
    expect((await driverDocDELETE(new Request(BASE, { method: "DELETE", headers: auth }), dp(wrong.id))).status).toBe(200);
    expect(await getDb().select().from(schema.loadDocuments).where(and(eq(schema.loadDocuments.loadId, id), isNull(schema.loadDocuments.deletedAt)))).toHaveLength(1);
    expect((await driverDocDELETE(new Request(BASE, { method: "DELETE", headers: auth }), dp(wrong.id))).status).toBe(404);
    // After delivery the paperwork is the company's record.
    const keep = docs.find((d) => d.id !== wrong.id)!;
    await getDb().update(schema.loads).set({ status: "delivered", endedAt: new Date() }).where(eq(schema.loads.id, id));
    try {
      const late = await driverDocDELETE(new Request(BASE, { method: "DELETE", headers: auth }), dp(keep.id));
      expect(late.status).toBe(400);
      expect(((await late.json()) as { error: { message: string } }).error.message).toMatch(/dispatcher/);
    } finally {
      await getDb().update(schema.loads).set({ status: l!.status, endedAt: l!.endedAt }).where(eq(schema.loads.id, id));
    }
  });

  it("the packet is one PDF with every document and goes to the company's list", async () => {
    const pdf = await packetGET(req("GET", "", "dispatch"), p(loadId));
    expect(pdf.status).toBe(200);
    const bytes = Buffer.from(await pdf.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    outbox.length = 0;
    const r = await packetPOST(req("POST", "", "dispatch", {}), p(loadId));
    expect(r.status).toBe(200);
    const sent = (await r.json()) as { sentTo: string[] };
    expect(sent.sentTo.sort()).toEqual(["billing@northbound.test", "dispatch@pw.test"]);
    expect(outbox).toHaveLength(2);
    expect(outbox[0]!.attachments![0]!.filename).toBe("PW-1-packet.pdf");
    const [l] = await getDb().select({ at: schema.loads.packetSentAt }).from(schema.loads).where(eq(schema.loads.id, loadId));
    expect(l!.at).not.toBeNull();
  });

  it("sends a manual packet only to the entered addresses, once each", async () => {
    outbox.length = 0;
    const send = (to: string[]) => packetPOST(req("POST", "", "dispatch", { to }), p(loadId));
    expect((await send([])).status).toBe(400);
    expect((await send(["invalid"])).status).toBe(400);
    expect((await send(["Client@example.test", "client@example.test"])).status).toBe(200);
    expect(outbox.map(m => m.to)).toEqual(["client@example.test"]);
  });

  it("a double click sends the packet once (identical sends are refused for a moment); branded email", async () => {
    outbox.length = 0;
    const send = () => packetPOST(req("POST", "", "dispatch", { to: ["twice@example.test"] }), p(loadId));
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const refused = a.status === 409 ? a : b;
    expect(((await refused.json()) as { error: { message: string } }).error.message).toMatch(/just sent/);
    expect(outbox.map((m) => m.to)).toEqual(["twice@example.test"]);
    expect(outbox[0]!.html).toMatch(/RIO GPS<\/p>\s*<h1/);
    expect(outbox[0]!.html).toContain("Open the load in RIO GPS");
    // Other addresses (or another part) are a different send and go at once.
    expect((await packetPOST(req("POST", "", "dispatch", { to: ["third@example.test"] }), p(loadId))).status).toBe(200);
    expect(outbox).toHaveLength(2);
  });

  it("limits repeated tracking emails per load without suppressing the alerts", async () => {
    const [load] = await getDb().select().from(schema.loads).where(eq(schema.loads.id, loadId));
    const { settings } = await (await settingsGET(req("GET", "", "admin"))).json();
    const mode = (loadAlertEmail: string) => settingsPUT(req("PUT", "", "admin", { ...settings, loadAlertEmail }));
    const fire = () => raiseLoadAlerts(load!, [{ type: "load_no_signal", at: new Date() }]);
    outbox.length = 0;
    await Promise.all([fire(), fire()]);
    const count = outbox.length;
    expect(count).toBe(2);
    await mode("off");
    await raiseLoadAlerts(load!, [{ type: "load_late", at: new Date() }]);
    expect(outbox).toHaveLength(count);
    await mode("every");
    await fire();
    await fire();
    expect(outbox).toHaveLength(count * 3);
    await mode("once");
  });

  it("a removed file disappears; reminders go out for missing required paperwork", async () => {
    const pw = (await (await pwGET(req("GET", "", "dispatch"), p(loadId))).json()) as { items: { key: string; docs: { id: string }[] }[] };
    const doc = pw.items.find((i) => i.key === "pickup_bol")!.docs[0]!;
    // Only admins and fleet managers move files to the trash (documents.delete).
    expect((await docDELETE(req("DELETE", "", "dispatch"), { params: Promise.resolve({ id: loadId, docId: doc.id }) })).status).toBe(403);
    expect((await docDELETE(req("DELETE", "", "admin"), { params: Promise.resolve({ id: loadId, docId: doc.id }) })).status).toBe(200);
    await getDb().insert(schema.loadEvents).values({ organizationId: (await getDb().select().from(schema.loads).where(eq(schema.loads.id, loadId)))[0]!.organizationId, loadId, type: "arrived_pickup", at: new Date(Date.now() - 20 * 60_000) });
    expect(await runPaperworkReminders()).toBe(1);
    // Not again within the hour.
    expect(await runPaperworkReminders()).toBe(0);
    const ev = await getDb().select().from(schema.loadEvents).where(eq(schema.loadEvents.loadId, loadId));
    expect(ev.some((e) => e.type === "paperwork_reminder")).toBe(true);
  });

  it("manual delivered with send-on-delivery emails the packet", async () => {
    const g = (await (await settingsGET(req("GET", "/api/organization/paperwork", "admin"))).json()) as { settings: { items: unknown[] } };
    await settingsPUT(req("PUT", "/api/organization/paperwork", "admin", { items: g.settings.items, recipients: ["billing@northbound.test"], toCreator: false, sendWhen: "delivered" }));
    const res = await createPOST(req("POST", "/api/loads", "dispatch", { reference: "PW-3", driverPhone: "(416) 555-0133", pickup: PICKUP, delivery: DELIVERY }));
    const id = ((await res.json()) as { id: string }).id;
    outbox.length = 0;
    expect((await statusPOST(req("POST", "", "dispatch", { action: "delivered" }), p(id))).status).toBe(200);
    const sentEvent = async () => (await getDb().select().from(schema.loadEvents).where(eq(schema.loadEvents.loadId, id))).some((e) => e.type === "packet_sent");
    for (let i = 0; i < 60 && !(await sentEvent()); i++) await new Promise((r) => setTimeout(r, 50));
    expect(outbox.map((m) => m.to)).toEqual(["billing@northbound.test"]);
  });
});

describe("driver number lookup", () => {
  it("knows a driver on the app; full name only for drivers this company worked with", async () => {
    // PW-2's driver signed in to the app above (+14165550132) and hauled for this company.
    const mine = (await (await lookupGET(req("GET", `/api/drivers/lookup?phone=${encodeURIComponent("(416) 555-0132")}`, "dispatch"))).json()) as { onRio: boolean; known: boolean; name: string | null };
    expect(mine).toMatchObject({ onRio: true, known: true });
    const other = (await (await lookupGET(req("GET", `/api/drivers/lookup?phone=${encodeURIComponent("(416) 555-0132")}`, "other"))).json()) as { onRio: boolean; known: boolean; name: string | null };
    expect(other.onRio).toBe(true);
    expect(other.known).toBe(false);
    expect(other.name === null || /^\S+( \S\.)?$/.test(other.name)).toBe(true);
    expect(mine).toMatchObject({ appNow: true });
    const none = (await (await lookupGET(req("GET", `/api/drivers/lookup?phone=${encodeURIComponent("(905) 555-0199")}`, "dispatch"))).json()) as { onRio: boolean; name: string | null };
    expect(none).toMatchObject({ onRio: false, appNow: false, name: null });
    expect((await lookupGET(req("GET", "/api/drivers/lookup?phone=123", "dispatch"))).status).toBe(400);
  });

  it("a driver who signed out of the app is still on RIO GPS (not signed in now)", async () => {
    const db = getDb();
    const drv = await db.select({ id: schema.drivers.id }).from(schema.drivers).where(eq(schema.drivers.phone, "+14165550132"));
    const ids = drv.map((d) => d.id);
    const open = await db.select({ id: schema.driverAppSessions.id }).from(schema.driverAppSessions).where(and(inArray(schema.driverAppSessions.driverId, ids), isNull(schema.driverAppSessions.revokedAt)));
    await db.update(schema.driverAppSessions).set({ revokedAt: new Date() }).where(inArray(schema.driverAppSessions.id, open.map((o) => o.id)));
    try {
      const r = (await (await lookupGET(req("GET", `/api/drivers/lookup?phone=${encodeURIComponent("(416) 555-0132")}`, "dispatch"))).json()) as { onRio: boolean; appNow: boolean; known: boolean };
      expect(r).toMatchObject({ onRio: true, appNow: false, known: true });
      const all = await listPlatformDrivers({ search: "416" });
      expect(all.items.find((d) => d.phone === "+14165550132")?.app).toBe("signed_out");
    } finally {
      await db.update(schema.driverAppSessions).set({ revokedAt: null }).where(inArray(schema.driverAppSessions.id, open.map((o) => o.id)));
    }
  });
});

describe("console: all drivers and plan options", () => {
  it("lists each person once with their companies and app", async () => {
    const all = await listPlatformDrivers();
    const me = all.items.find((d) => d.phone === "+14165550132");
    expect(me).toBeTruthy();
    expect(me!.app).toBe("on");
    expect(all.counts.all).toBeGreaterThan(0);
    const onApp = await listPlatformDrivers({ filter: "app_on", search: "416" });
    expect(onApp.items.every((d) => d.app === "on")).toBe(true);
  });
  it("plans default to Loads in the menu", async () => {
    for (const p of await listPlans()) expect(typeof p.loadsInMenu).toBe("boolean");
  });
});

it("keeps fuel receipts private to an assigned carrier load and outside the shipment PDF", async () => {
  const db = getDb();
  const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.slug, "pw-a"));
  const organizationId = org!.id;
  const [plan] = await db.select().from(schema.plans).where(eq(schema.plans.name, "RIO Fleet"));
  const [broker] = await db.select().from(schema.plans).where(eq(schema.plans.name, "RIO Broker Free"));
  await db.insert(schema.subscriptions).values({ organizationId, planId: plan!.id, planName: plan!.name, modules: ["gps", "loads"] });
  const [l] = await db.select().from(schema.loads).where(and(eq(schema.loads.organizationId, organizationId), eq(schema.loads.reference, "PW-2")));
  const id = l!.id;
  const auth = { authorization: `Bearer ${phone.token}` };
  const receipt = () => driverPwPOST(upload("/x", auth, { itemKey: "fuel_receipt", method: "scan" }, PNG, "diesel.png"), p(id));
  // Accepting outside work does not create employment with the load owner.
  expect((await receipt()).status).toBe(404);
  await db.insert(schema.drivers).values({ organizationId, name: "Sam", phone: "+14165550132", appLink: "active" });
  const { PDFDocument } = await import("pdf-lib");
  const pages = async () => (await PDFDocument.load(await (await packetGET(req("GET", "", "dispatch"), p(id))).arrayBuffer())).getPageCount();
  const before = await pages();
  const posted = await receipt();
  expect(posted.status).toBe(201);
  expect(await posted.json()).toMatchObject({ fuel: { count: 1 } });
  const second = await (await receipt()).json();
  expect(second.fuel.count).toBe(2);
  const list = await (await driverPwGET(new Request(BASE, { headers: auth }), p(id))).json();
  expect(list.fuel.receipts).toHaveLength(2);
  const [first, other] = list.fuel.receipts;
  expect(first.id).not.toBe(other.id);
  const params = (docId: string) => ({ params: Promise.resolve({ id, docId }) });
  const open = (docId: string) => openReceipt(new Request(BASE, { method: "POST", headers: auth }), params(docId));
  const { ticket } = await (await open(first.id)).json();
  const view = (docId: string) => viewReceipt(new Request(BASE + "?ticket=" + ticket), params(docId));
  expect((await view(other.id)).status).toBe(404);
  expect(Buffer.from(await (await view(first.id)).arrayBuffer())).toEqual(PNG);
  const details = await (await pwGET(req("GET", "", "dispatch"), p(id))).json();
  expect(details.fuelReceipts).toHaveLength(2);
  const counts = async () => (await paperworkCounts(organizationId, [l!])).get(id);
  expect((await counts())?.fuelCount).toBe(2);
  expect(details.other).toEqual([]);
  expect(await pages()).toBe(before);
  const file = (who: string) => docGET(req("GET", "", who), { params: Promise.resolve({ id, docId: details.fuelReceipts[0].id }) });
  expect((await file("dispatch")).status).toBe(200);
  expect((await file("other")).status).toBe(404);
  await db.update(schema.subscriptions).set({ planId: broker!.id, planName: broker!.name }).where(eq(schema.subscriptions.organizationId, organizationId));
  expect((await receipt()).status).toBe(404);
  expect(await counts()).not.toHaveProperty("fuelCount");
  expect((await file("dispatch")).status).toBe(404);
  expect((await open(first.id)).status).toBe(404);
  expect((await view(first.id)).status).toBe(404);
  expect(await (await pwGET(req("GET", "", "dispatch"), p(id))).json()).not.toHaveProperty("fuelReceipts");
});

it("company documents (rate confirmation) are for the team only and join the packet when chosen", async () => {
  const { PDFDocument } = await import("pdf-lib");
  const created = (await (await createPOST(req("POST", "/api/loads", "dispatch", { reference: "PW-OFFICE", driverPhone: "(416) 555-0132", pickup: PICKUP, delivery: DELIVERY }))).json()) as { id: string };
  const id = created.id;
  expect((await phone.answer(id, "accept")).status).toBe(200);
  const auth = { authorization: `Bearer ${phone.token}` };
  const h = { cookie: cookies.dispatch!, origin: BASE };
  const pages = async () => (await PDFDocument.load(Buffer.from(await (await packetGET(req("GET", "", "dispatch"), p(id))).arrayBuffer()))).getPageCount();
  const before = await pages();

  // The team adds a rate confirmation.
  const r = await docPOST(upload(`/api/loads/${id}/documents`, h, { itemKey: "office_rate_con" }, PNG, "rate-con.png"), p(id));
  expect(r.status).toBe(201);
  const pw = (await r.json()) as { office: { id: string; label: string; includeInPacket: boolean; stop: string }[]; items: { docs: unknown[] }[]; other: unknown[] };
  expect(pw.office).toHaveLength(1);
  // A rate confirmation is "In packet" from the start.
  expect(pw.office[0]).toMatchObject({ label: "Rate confirmation", includeInPacket: true, stop: "office" });
  // It is not driver paperwork: not under any item, not under "other", and no timeline event.
  expect(pw.items.flatMap((i) => i.docs)).toHaveLength(0);
  expect(pw.other).toHaveLength(0);
  const events = await getDb().select({ type: schema.loadEvents.type }).from(schema.loadEvents).where(eq(schema.loadEvents.loadId, id));
  expect(events.map((e) => e.type)).not.toContain("paperwork_added");
  const docId = pw.office[0]!.id;

  // The driver app never hears about it, and a driver can't upload one.
  const driverView = JSON.stringify(await (await driverPwGET(new Request(`${BASE}/x`, { headers: auth }), p(id))).json());
  expect(driverView).not.toContain("office");
  expect(driverView).not.toContain("Rate confirmation");
  expect(driverView).not.toContain(docId);
  expect((await driverPwPOST(upload("/x", auth, { itemKey: "office_rate_con" }, PNG), p(id))).status).toBe(400);

  // Another company can't open or change it; a viewer can't change it.
  const at = { params: Promise.resolve({ id, docId }) };
  expect((await docGET(req("GET", "", "other"), at)).status).toBe(404);
  expect((await docPATCH(req("PATCH", "", "other", { includeInPacket: true }), at)).status).toBe(404);
  expect((await docGET(req("GET", "", "dispatch"), at)).status).toBe(200);

  // In the packet from the start; out when the team turns it off, in again when turned back on.
  expect(await pages()).toBe(before + 1);
  const off = await docPATCH(req("PATCH", "", "dispatch", { includeInPacket: false }), at);
  expect(off.status).toBe(200);
  expect(((await off.json()) as { office: { includeInPacket: boolean }[] }).office[0]!.includeInPacket).toBe(false);
  expect(await pages()).toBe(before);
  const on = await docPATCH(req("PATCH", "", "dispatch", { includeInPacket: true }), at);
  expect(on.status).toBe(200);
  expect(((await on.json()) as { office: { includeInPacket: boolean }[] }).office[0]!.includeInPacket).toBe(true);
  expect(await pages()).toBe(before + 1);
  // Other company documents stay out until turned on; an upload that says "0" keeps a rate confirmation out.
  type Office = { office: { id: string; label: string; includeInPacket: boolean }[] };
  const inv = (await (await docPOST(upload(`/api/loads/${id}/documents`, h, { itemKey: "office_invoice" }, PNG, "invoice.png"), p(id))).json()) as Office;
  expect(inv.office.find((d) => d.label === "Invoice")!.includeInPacket).toBe(false);
  const out = (await (await docPOST(upload(`/api/loads/${id}/documents`, h, { itemKey: "office_rate_con", includeInPacket: "0" }, PNG, "rate-con-2.png"), p(id))).json()) as Office;
  expect(out.office.filter((d) => d.label === "Rate confirmation").map((d) => d.includeInPacket).sort()).toEqual([false, true]);
  const asked = (await (await docPOST(upload(`/api/loads/${id}/documents`, h, { itemKey: "office_other", includeInPacket: "1" }, PNG, "note.png"), p(id))).json()) as Office;
  expect(asked.office.find((d) => d.label === "Other company document")!.includeInPacket).toBe(true);
  // The switch is for company documents only.
  const bol = (await (await docPOST(upload(`/api/loads/${id}/documents`, h, { itemKey: "pickup_bol" }, PNG), p(id))).json()) as { items: { key: string; docs: { id: string }[] }[] };
  const bolId = bol.items.find((i) => i.key === "pickup_bol")!.docs[0]!.id;
  expect((await docPATCH(req("PATCH", "", "dispatch", { includeInPacket: true }), { params: Promise.resolve({ id, docId: bolId }) })).status).toBe(404);
  expect((await docDELETE(req("DELETE", "", "dispatch"), at)).status).toBe(403);
  expect((await docDELETE(req("DELETE", "", "admin"), at)).status).toBe(200);
});

it("sends one part of the packet: pickup only, delivery only, or chosen files", async () => {
  const { PDFDocument } = await import("pdf-lib");
  const created = (await (await createPOST(req("POST", "/api/loads", "dispatch", { reference: "PW-PARTS", driverPhone: "(416) 555-0133", pickup: PICKUP, delivery: DELIVERY }))).json()) as { id: string };
  const id = created.id;
  const h = { cookie: cookies.dispatch!, origin: BASE };
  const add = async (itemKey: string) => (await (await docPOST(upload(`/api/loads/${id}/documents`, h, { itemKey }, PNG), p(id))).json()) as { items: { key: string; docs: { id: string }[] }[]; office?: { id: string }[] };
  await add("pickup_bol");
  await add("delivery_pod");
  const office = await add("office_rate_con");
  const rateCon = office.office![0]!.id;
  const get = (q: string) => packetGET(new Request(`${BASE}/api/loads/${id}/packet${q}`, { headers: { cookie: cookies.dispatch! } }), p(id));
  const pages = async (q: string) => {
    const r = await get(q);
    expect(r.status).toBe(200);
    return { pages: (await PDFDocument.load(Buffer.from(await r.arrayBuffer()))).getPageCount(), file: r.headers.get("content-disposition") };
  };
  // The whole packet: summary page, both stop documents and the rate confirmation (In packet from the start).
  // One stop only: summary page plus that stop's documents; company documents stay out unless chosen.
  expect(await pages("")).toMatchObject({ pages: 4 });
  expect(await pages("?part=pickup")).toMatchObject({ pages: 2, file: expect.stringContaining("PW-PARTS-pickup.pdf") });
  expect(await pages("?part=delivery")).toMatchObject({ pages: 2, file: expect.stringContaining("PW-PARTS-delivery.pdf") });
  expect(await pages(`?part=custom&docs=${rateCon}`)).toMatchObject({ pages: 2 });
  expect((await get("?part=custom")).status).toBe(400);
  expect((await get("?part=oops")).status).toBe(400);
  // Another company's load: 404 for any part.
  expect((await packetGET(new Request(`${BASE}/x?part=pickup`, { headers: { cookie: cookies.other! } }), p(id))).status).toBe(404);

  // Emailing one part: its own subject and file name; it doesn't count as the packet being sent.
  outbox.length = 0;
  const r = await packetPOST(req("POST", "", "dispatch", { to: ["customer@example.test"], part: "delivery" }), p(id));
  expect(r.status).toBe(200);
  expect(outbox).toHaveLength(1);
  expect(outbox[0]!.subject).toBe("Load PW-PARTS: delivery paperwork");
  expect(outbox[0]!.attachments![0]!.filename).toBe("PW-PARTS-delivery.pdf");
  const [l] = await getDb().select({ at: schema.loads.packetSentAt }).from(schema.loads).where(eq(schema.loads.id, id));
  expect(l!.at).toBeNull();
  const ev = await getDb().select({ detail: schema.loadEvents.detail }).from(schema.loadEvents).where(and(eq(schema.loadEvents.loadId, id), eq(schema.loadEvents.type, "packet_sent")));
  expect(ev[0]!.detail).toMatchObject({ part: "delivery", documents: 1 });

  // A load with no delivery paperwork yet can't send that part.
  const bare = (await (await createPOST(req("POST", "/api/loads", "dispatch", { reference: "PW-BARE", driverPhone: "(416) 555-0134", pickup: PICKUP, delivery: DELIVERY }))).json()) as { id: string };
  const none = await packetPOST(req("POST", "", "dispatch", { to: ["customer@example.test"], part: "delivery" }), p(bare.id));
  expect(none.status).toBe(400);
  expect(JSON.stringify(await none.json())).toContain("No delivery paperwork on this load yet");
});
