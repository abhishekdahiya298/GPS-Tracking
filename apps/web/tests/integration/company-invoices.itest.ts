import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { POST as loadsPOST } from "@/app/api/loads/route";
import { GET as listGET, POST as createPOST } from "@/app/api/invoices/route";
import { GET as draftGET } from "@/app/api/invoices/draft/route";
import { GET as oneGET, PUT as onePUT } from "@/app/api/invoices/[id]/route";
import { POST as statusPOST } from "@/app/api/invoices/[id]/status/route";
import { GET as pdfGET } from "@/app/api/invoices/[id]/pdf/route";
import { GET as settingsGET, PUT as settingsPUT } from "@/app/api/organization/invoice-settings/route";
import { DELETE as logoDELETE, GET as logoGET, POST as logoPOST } from "@/app/api/organization/logo/route";
import { GET as orgGET } from "@/app/api/organization/route";
import { GET as planGET } from "@/app/api/plan/route";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
let ipN = 1;
const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON M5J 1E3, Canada", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: "Metro", address: "1 Rue Notre-Dame, Montréal, QC H2Y 1B6, Canada", latitude: 45.5048, longitude: -73.5566, radiusM: 500, appointmentAt: "2026-12-10T15:00:00.000Z" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const BANK = "E-transfer: pay@northbound.example\nDemo Bank, account 000-111 (not real)";

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.21.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const upload = (who: string, file: Buffer, name = "logo.png") => {
  const fd = new FormData();
  fd.set("file", new Blob([new Uint8Array(file)]), name);
  return new Request(`${BASE}/api/organization/logo`, { method: "POST", headers: { cookie: cookies[who]!, origin: BASE }, body: fd });
};
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const invoice = (over: Record<string, unknown> = {}) => ({
  billToName: "Sample Logistics Ltd.",
  billToAddress: "PO Box 1\nExampleville, OH 00000",
  billToEmail: "AP@sample-logistics.example",
  issueDate: "2026-12-16",
  dueDate: "2027-01-15",
  currency: "CAD",
  taxLabel: "HST",
  taxRateMilli: 13_000,
  lines: [{ description: "Freight: Toronto, ON → Montréal, QC", reference: "PO-1", date: "2026-12-10", quantity: 1, unitCents: 100_000 }],
  notes: null,
  ...over
});
type Inv = { id: string; number: string; status: string; totalCents: number; taxCents: number; subtotalCents: number; loadId: string | null; loadReference: string | null; paymentInstructions?: string | null; from: { name: string; address: string | null }; billToEmail: string | null; overdue: boolean; lines: { amountCents: number }[] };
const create = async (who: string, over: Record<string, unknown> = {}) => {
  const res = await createPOST(req("POST", "/api/invoices", who, invoice(over)));
  return { res, invoice: res.status === 201 ? ((await res.json()) as { invoice: Inv }).invoice : null };
};

/** The admin's current settings in the shape PUT takes (without the read-only preview). */
const currentSettings = async () => {
  const { settings } = (await (await settingsGET(req("GET", "/api/organization/invoice-settings", "admin"))).json()) as { settings: Record<string, unknown> };
  delete settings.nextNumberText;
  return settings;
};

let orgA = "";
let orgB = "";
let loadId = "";
let otherLoadId = "";
let firstId = "";

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const orgs = await db
    .insert(schema.organizations)
    .values([{ name: "Northbound Freight", slug: "inv-a", timeZone: "America/Toronto" }, { name: "Other Co", slug: "inv-b", timeZone: "America/Chicago" }, { name: "Locked Co", slug: "inv-c" }])
    .returning();
  orgA = orgs[0]!.id;
  orgB = orgs[1]!.id;
  // Locked Co's plan leaves invoicing out.
  await db.insert(schema.subscriptions).values({ organizationId: orgs[2]!.id, planName: "No invoices", modules: ["gps", "loads"], lockedFeatures: ["invoicing"] });
  const mk = (email: string, slug: string, role: "ORG_ADMIN" | "FLEET_MANAGER" | "DISPATCHER" | "VIEWER") => createUserWithMembership({ email, name: email.split("@")[0]!, password: PASSWORD, organizationSlug: slug, role });
  await mk("admin@inv.test", "inv-a", "ORG_ADMIN");
  await mk("dispatch@inv.test", "inv-a", "DISPATCHER");
  await mk("viewer@inv.test", "inv-a", "VIEWER");
  await mk("other@inv.test", "inv-b", "ORG_ADMIN");
  await mk("locked@inv.test", "inv-c", "ORG_ADMIN");
  for (const k of ["admin", "dispatch", "viewer", "other", "locked"] as const) cookies[k] = await signIn(`${k}@inv.test`);
  const mkLoad = async (who: string, reference: string) => {
    const res = await loadsPOST(req("POST", "/api/loads", who, { reference, customerName: "Sample Logistics Ltd.", driverPhone: "(416) 555-0141", pickup: PICKUP, delivery: DELIVERY }));
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  loadId = await mkLoad("dispatch", "PO-1");
  otherLoadId = await mkLoad("other", "PO-9");
});
afterAll(async () => {
  await closeDb();
});

describe("invoice settings", () => {
  it("start with sensible defaults (CAD for a Canadian company, INV-0001, Net 30)", async () => {
    const res = await settingsGET(req("GET", "/api/organization/invoice-settings", "admin"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { settings: unknown }).settings).toMatchObject({ prefix: "INV", nextNumber: 1, numberDigits: 4, dueDays: 30, currency: "CAD", taxRateMilli: 0, paymentInstructions: null, nextNumberText: "INV-0001" });
    const us = (await (await settingsGET(req("GET", "/api/organization/invoice-settings", "other"))).json()) as { settings: { currency: string } };
    expect(us.settings.currency).toBe("USD");
  });

  it("only company admins read or change them (they hold the bank details)", async () => {
    for (const who of ["dispatch", "viewer"]) {
      expect((await settingsGET(req("GET", "/api/organization/invoice-settings", who))).status).toBe(403);
      expect((await settingsPUT(req("PUT", "/api/organization/invoice-settings", who, {}))).status).toBe(403);
    }
    const body = { prefix: "nb-", nextNumber: 7, numberDigits: 3, dueDays: 15, currency: "CAD", taxLabel: "HST", taxRateMilli: 13_000, paymentInstructions: BANK, address: "100 Example Road\nSpringfield, ON N0N 0N0", phone: "555-0100", email: "Billing@Northbound.example" };
    const res = await settingsPUT(req("PUT", "/api/organization/invoice-settings", "admin", body));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { settings: unknown }).settings).toMatchObject({ prefix: "NB", nextNumber: 7, nextNumberText: "NB-007", paymentInstructions: BANK, email: "billing@northbound.example" });
    // Refused: a bad email, an unknown field, a next number below 1.
    expect((await settingsPUT(req("PUT", "/api/organization/invoice-settings", "admin", { ...body, email: "nope" }))).status).toBe(400);
    expect((await settingsPUT(req("PUT", "/api/organization/invoice-settings", "admin", { ...body, organizationId: orgB }))).status).toBe(400);
    expect((await settingsPUT(req("PUT", "/api/organization/invoice-settings", "admin", { ...body, nextNumber: 0 }))).status).toBe(400);
    // The audit log says what changed, never the bank details themselves.
    const [log] = await getDb().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "invoice.settings_updated"), eq(schema.auditLogs.organizationId, orgA)));
    expect(JSON.stringify(log!.metadata)).toContain("paymentInstructions");
    expect(JSON.stringify(log!.metadata)).not.toContain("000-111");
    // The other company's settings are untouched.
    expect(((await (await settingsGET(req("GET", "/api/organization/invoice-settings", "other"))).json()) as { settings: { prefix: string } }).settings.prefix).toBe("INV");
  });
});

describe("making an invoice", () => {
  it("the draft for a load carries its customer, a first line and the company's defaults, never the bank details", async () => {
    const res = await draftGET(req("GET", `/api/invoices/draft?loadId=${loadId}`, "dispatch"));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("000-111");
    const { draft } = JSON.parse(text) as { draft: Record<string, unknown> & { lines: unknown[]; from: unknown } };
    expect(draft).toMatchObject({ number: "NB-007", loadId, loadReference: "PO-1", billToName: "Sample Logistics Ltd.", currency: "CAD", taxLabel: "HST", taxRateMilli: 13_000, dueDays: 15, hasPaymentInstructions: true, existing: [] });
    expect(draft.from).toMatchObject({ name: "Northbound Freight", phone: "555-0100", logoUrl: null });
    expect(draft.lines).toEqual([{ description: "Freight: Toronto, ON → Montréal, QC", reference: "PO-1", date: "2026-12-10", quantity: 1, unitCents: 0 }]);
    // Another company's load, or a made-up one, is a 404; a viewer can't start an invoice.
    expect((await draftGET(req("GET", `/api/invoices/draft?loadId=${otherLoadId}`, "dispatch"))).status).toBe(404);
    expect((await draftGET(req("GET", "/api/invoices/draft?loadId=nope", "dispatch"))).status).toBe(404);
    expect((await draftGET(req("GET", "/api/invoices/draft", "viewer"))).status).toBe(403);
  });

  it("creates it from a load with the next number, exact totals and a snapshot of the company", async () => {
    const { res, invoice: inv } = await create("dispatch", { loadId });
    expect(res.status).toBe(201);
    expect(inv).toMatchObject({ number: "NB-007", status: "unpaid", loadId, loadReference: "PO-1", subtotalCents: 100_000, taxCents: 13_000, totalCents: 113_000, billToEmail: "ap@sample-logistics.example", overdue: false });
    expect(inv!.from).toMatchObject({ name: "Northbound Freight", address: "100 Example Road\nSpringfield, ON N0N 0N0" });
    expect(inv!.lines[0]!.amountCents).toBe(100_000);
    // A dispatcher's answer never holds the payment instructions; an admin's does (as printed).
    expect("paymentInstructions" in inv!).toBe(false);
    firstId = inv!.id;
    const asAdmin = (await (await oneGET(req("GET", `/api/invoices/${firstId}`, "admin"), p(firstId))).json()) as { invoice: Inv };
    expect(asAdmin.invoice.paymentInstructions).toBe(BANK);
    const [log] = await getDb().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "invoice.created"), eq(schema.auditLogs.targetId, firstId)));
    expect(log!.metadata).toMatchObject({ number: "NB-007", totalCents: 113_000 });
    // The next draft remembers this customer's address and warns the load already has an invoice.
    const { draft } = (await (await draftGET(req("GET", `/api/invoices/draft?loadId=${loadId}`, "dispatch"))).json()) as { draft: { number: string; billToAddress: string; existing: { number: string }[] } };
    expect(draft).toMatchObject({ number: "NB-008", billToAddress: "PO Box 1\nExampleville, OH 00000", existing: [{ number: "NB-007" }] });
  });

  it("refuses what can't be an invoice, and never trusts a company or load id from the request", async () => {
    for (const over of [{ billToName: " " }, { lines: [] }, { dueDate: "2026-12-01" }, { issueDate: "2026-02-30" }, { currency: "EUR" }, { taxRateMilli: 100_001 }, { lines: [{ description: "x", reference: null, date: null, quantity: 1, unitCents: 10.5 }] }, { organizationId: orgB }, { number: "NB-001" }]) {
      expect((await create("dispatch", over)).res.status, JSON.stringify(over)).toBe(400);
    }
    expect((await create("dispatch", { loadId: otherLoadId })).res.status).toBe(404);
    // Nothing above took a number.
    const blank = await create("admin", { taxRateMilli: 0, lines: [{ description: "Storage", reference: null, date: null, quantity: 2.5, unitCents: 9_999 }] });
    expect(blank.invoice).toMatchObject({ number: "NB-008", loadId: null, subtotalCents: 24_998, taxCents: 0, totalCents: 24_998 });
  });

  it("gives two people saving at the same moment different numbers, in order, with none skipped", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => create(i % 2 ? "admin" : "dispatch")));
    expect(results.every((r) => r.res.status === 201)).toBe(true);
    expect(results.map((r) => r.invoice!.number).sort()).toEqual(["NB-009", "NB-010", "NB-011", "NB-012", "NB-013", "NB-014"]);
    const s = (await (await settingsGET(req("GET", "/api/organization/invoice-settings", "admin"))).json()) as { settings: { nextNumber: number } };
    expect(s.settings.nextNumber).toBe(15);
  });

  it("never reuses a number, even when an admin moves the next number back", async () => {
    const body = await currentSettings();
    expect((await settingsPUT(req("PUT", "/api/organization/invoice-settings", "admin", { ...body, nextNumber: 7 }))).status).toBe(200);
    expect((await create("dispatch")).invoice!.number).toBe("NB-015");
    // The other company numbers its own invoices from its own settings.
    expect((await create("other", { currency: "USD" })).invoice!.number).toBe("INV-0001");
  });
});

describe("reading invoices", () => {
  it("lists the company's own, with filters, search and totals", async () => {
    const all = (await (await listGET(req("GET", "/api/invoices", "viewer"))).json()) as { invoices: Inv[]; summary: { counts: Record<string, number>; unpaid: { currency: string; cents: number }[] }; canWrite: boolean };
    expect(all.invoices).toHaveLength(9);
    expect(all.invoices.every((i) => i.number.startsWith("NB-"))).toBe(true);
    expect(all.canWrite).toBe(false);
    expect(all.summary.counts).toMatchObject({ all: 9, unpaid: 9, paid: 0, void: 0 });
    expect(all.summary.unpaid).toEqual([{ currency: "CAD", cents: 113_000 * 8 + 24_998 }]);
    expect(JSON.stringify(all)).not.toContain("000-111");
    const get = async (qs: string) => ((await (await listGET(req("GET", `/api/invoices?${qs}`, "dispatch"))).json()) as { invoices: Inv[]; canWrite: boolean });
    expect((await get("q=nb-008")).invoices.map((i) => i.number)).toEqual(["NB-008"]);
    expect((await get(`loadId=${loadId}`)).invoices.map((i) => i.number)).toEqual(["NB-007"]);
    expect((await get(`loadId=${otherLoadId}`)).invoices).toEqual([]);
    expect((await get("q=%25")).invoices).toEqual([]);
    expect((await get("from=2027-01-01")).invoices).toEqual([]);
    expect((await get("filter=paid")).invoices).toEqual([]);
    expect((await get("filter=all")).canWrite).toBe(true);
  });

  it("another company gets 404 for read, edit, status and PDF", async () => {
    expect((await oneGET(req("GET", `/api/invoices/${firstId}`, "other"), p(firstId))).status).toBe(404);
    expect((await onePUT(req("PUT", `/api/invoices/${firstId}`, "other", invoice()), p(firstId))).status).toBe(404);
    expect((await statusPOST(req("POST", `/api/invoices/${firstId}/status`, "other", { action: "pay" }), p(firstId))).status).toBe(404);
    expect((await pdfGET(req("GET", `/api/invoices/${firstId}/pdf`, "other"), p(firstId))).status).toBe(404);
    expect((await oneGET(req("GET", "/api/invoices/not-an-id", "admin"), p("not-an-id"))).status).toBe(404);
    const [row] = await getDb().select({ status: schema.companyInvoices.status }).from(schema.companyInvoices).where(eq(schema.companyInvoices.id, firstId));
    expect(row!.status).toBe("unpaid");
  });

  it("a viewer reads and downloads but can't create, edit or mark", async () => {
    expect((await oneGET(req("GET", `/api/invoices/${firstId}`, "viewer"), p(firstId))).status).toBe(200);
    expect((await pdfGET(req("GET", `/api/invoices/${firstId}/pdf`, "viewer"), p(firstId))).status).toBe(200);
    expect((await create("viewer")).res.status).toBe(403);
    expect((await onePUT(req("PUT", `/api/invoices/${firstId}`, "viewer", invoice()), p(firstId))).status).toBe(403);
    expect((await statusPOST(req("POST", `/api/invoices/${firstId}/status`, "viewer", { action: "pay" }), p(firstId))).status).toBe(403);
  });

  it("writes need the site's own origin (CSRF)", async () => {
    const bad = new Request(`${BASE}/api/invoices`, { method: "POST", headers: { cookie: cookies.admin!, "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify(invoice()) });
    expect((await createPOST(bad)).status).toBe(403);
  });

  it("downloads a real PDF named after the invoice", async () => {
    const res = await pdfGET(req("GET", `/api/invoices/${firstId}/pdf?download=1`, "dispatch"), p(firstId));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="Invoice-NB-007.pdf"');
    const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe("Invoice NB-007");
  });
});

describe("a plan without invoicing", () => {
  it("answers FEATURE_LOCKED on every invoice route", async () => {
    const calls: (() => Promise<Response>)[] = [
      () => listGET(req("GET", "/api/invoices", "locked")),
      () => createPOST(req("POST", "/api/invoices", "locked", invoice())),
      () => draftGET(req("GET", "/api/invoices/draft", "locked")),
      () => oneGET(req("GET", `/api/invoices/${firstId}`, "locked"), p(firstId)),
      () => onePUT(req("PUT", `/api/invoices/${firstId}`, "locked", invoice()), p(firstId)),
      () => statusPOST(req("POST", `/api/invoices/${firstId}/status`, "locked", { action: "pay" }), p(firstId)),
      () => pdfGET(req("GET", `/api/invoices/${firstId}/pdf`, "locked"), p(firstId)),
      () => settingsGET(req("GET", "/api/organization/invoice-settings", "locked")),
      () => settingsPUT(req("PUT", "/api/organization/invoice-settings", "locked", {}))
    ];
    for (const call of calls) {
      const res = await call();
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: { code: string; details: { feature: string } } }).error).toMatchObject({ code: "FEATURE_LOCKED", details: { feature: "invoicing" } });
    }
    // The phone app sees the lock and the missing permissions in /api/plan.
    const plan = (await (await planGET(req("GET", "/api/plan", "locked"))).json()) as { plan: { lockedFeatures: string[] }; permissions: string[] };
    expect(plan.plan.lockedFeatures).toContain("invoicing");
    expect(plan.permissions).not.toContain("invoices.read");
    const open = (await (await planGET(req("GET", "/api/plan", "viewer"))).json()) as { permissions: string[] };
    expect(open.permissions).toContain("invoices.read");
    expect(open.permissions).not.toContain("invoices.write");
  });
});

describe("editing and status", () => {
  it("edits an unpaid invoice: the number stays, totals are worked out again", async () => {
    const res = await onePUT(req("PUT", `/api/invoices/${firstId}`, "dispatch", invoice({ taxRateMilli: 0, lines: [{ description: "Freight", reference: "PO-1", date: "2026-12-10", quantity: 1, unitCents: 250_000 }, { description: "Detention", reference: null, date: null, quantity: 2, unitCents: 7_500 }], notes: "Thanks" })), p(firstId));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { invoice: Inv }).invoice).toMatchObject({ number: "NB-007", loadId, subtotalCents: 265_000, taxCents: 0, totalCents: 265_000 });
    expect((await onePUT(req("PUT", `/api/invoices/${firstId}`, "dispatch", invoice({ lines: [] })), p(firstId))).status).toBe(400);
  });

  it("paid ↔ unpaid, void only from unpaid, void is final; each step is audited", async () => {
    const act = async (action: string, who = "dispatch") => {
      const res = await statusPOST(req("POST", `/api/invoices/${firstId}/status`, who, { action }), p(firstId));
      return { status: res.status, body: (await res.json()) as { invoice?: Inv & { paidAt: string | null }; error?: { code: string; message: string } } };
    };
    const paid = await act("pay");
    expect(paid.body.invoice).toMatchObject({ status: "paid" });
    expect(paid.body.invoice!.paidAt).not.toBeNull();
    // Paid: no second pay, no void, no edit.
    expect((await act("pay")).body.error).toMatchObject({ code: "INVOICE_STATE" });
    const v = await act("void");
    expect(v.status).toBe(409);
    expect(v.body.error!.message).toMatch(/unpaid before/);
    const edit = await onePUT(req("PUT", `/api/invoices/${firstId}`, "admin", invoice()), p(firstId));
    expect(edit.status).toBe(409);
    expect((await act("nonsense")).status).toBe(400);
    // Back to unpaid, then void.
    const unpaid = await act("unpay");
    expect(unpaid.body.invoice).toMatchObject({ status: "unpaid", paidAt: null });
    expect((await act("unpay")).status).toBe(409);
    expect((await act("void")).body.invoice).toMatchObject({ status: "void" });
    for (const a of ["pay", "unpay", "void"]) expect((await act(a, "admin")).status).toBe(409);
    expect((await onePUT(req("PUT", `/api/invoices/${firstId}`, "admin", invoice()), p(firstId))).status).toBe(409);
    const logs = await getDb().select({ action: schema.auditLogs.action }).from(schema.auditLogs).where(eq(schema.auditLogs.targetId, firstId));
    expect(logs.map((l) => l.action).sort()).toEqual(["invoice.created", "invoice.paid", "invoice.unpaid", "invoice.updated", "invoice.voided"]);
    // A void invoice keeps its number, leaves what is owed, and frees the load for a new invoice.
    const list = (await (await listGET(req("GET", "/api/invoices?filter=void", "dispatch"))).json()) as { invoices: Inv[]; summary: { counts: Record<string, number> } };
    expect(list.invoices.map((i) => i.number)).toEqual(["NB-007"]);
    expect(list.summary.counts).toMatchObject({ unpaid: 8, void: 1 });
    const { draft } = (await (await draftGET(req("GET", `/api/invoices/draft?loadId=${loadId}`, "dispatch"))).json()) as { draft: { existing: unknown[] } };
    expect(draft.existing).toEqual([]);
  });

  it("two clicks on Mark paid at once: one wins, the other is told", async () => {
    const { invoice: inv } = await create("dispatch");
    const both = await Promise.all([1, 2].map(() => statusPOST(req("POST", `/api/invoices/${inv!.id}/status`, "dispatch", { action: "pay" }), p(inv!.id))));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("counts an unpaid invoice past its due date as overdue", async () => {
    const { invoice: late } = await create("dispatch", { issueDate: "2026-01-02", dueDate: "2026-01-10" });
    expect(late!.overdue).toBe(true);
    const list = (await (await listGET(req("GET", "/api/invoices?filter=overdue", "dispatch"))).json()) as { invoices: Inv[]; summary: { counts: Record<string, number> } };
    expect(list.invoices.map((i) => i.id)).toEqual([late!.id]);
    expect(list.summary.counts.overdue).toBe(1);
  });

  it("an invoice outlives its load", async () => {
    const { invoice: inv } = await create("dispatch", { loadId });
    await getDb().delete(schema.loads).where(eq(schema.loads.id, loadId));
    const after = (await (await oneGET(req("GET", `/api/invoices/${inv!.id}`, "dispatch"), p(inv!.id))).json()) as { invoice: Inv };
    expect(after.invoice).toMatchObject({ loadId: null, loadReference: "PO-1", number: inv!.number });
  });

  it("old invoices keep the company details they were made with", async () => {
    const { invoice: before } = await create("dispatch");
    const body = await currentSettings();
    await statusPOST(req("POST", `/api/invoices/${before!.id}/status`, "dispatch", { action: "pay" }), p(before!.id));
    expect((await settingsPUT(req("PUT", "/api/organization/invoice-settings", "admin", { ...body, address: "9 New Street", paymentInstructions: "Cheque only (demo)" }))).status).toBe(200);
    const old = (await (await oneGET(req("GET", `/api/invoices/${before!.id}`, "admin"), p(before!.id))).json()) as { invoice: Inv };
    expect(old.invoice.from.address).toBe("100 Example Road\nSpringfield, ON N0N 0N0");
    expect(old.invoice.paymentInstructions).toBe(BANK);
    const { invoice: fresh } = await create("admin");
    expect(fresh!.from.address).toBe("9 New Street");
    expect(fresh!.paymentInstructions).toBe("Cheque only (demo)");
  });
});

describe("company logo", () => {
  it("there is none at first", async () => {
    expect((await logoGET(req("GET", "/api/organization/logo", "viewer"))).status).toBe(404);
    expect(((await (await orgGET(req("GET", "/api/organization", "viewer"))).json()) as { logoUrl: string | null; name: string }).logoUrl).toBeNull();
  });

  it("only a company admin uploads; the file is checked by its content", async () => {
    expect((await logoPOST(upload("dispatch", PNG))).status).toBe(403);
    expect((await logoPOST(upload("viewer", PNG))).status).toBe(403);
    // An SVG named .png, a PDF, a WebP, an oversized file and a broken PNG are all refused.
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 "), Buffer.alloc(20)]);
    const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]);
    const huge = Buffer.from(PNG);
    huge.writeUInt32BE(5000, 16);
    for (const [file, why] of [[svg, /PNG or JPG/], [Buffer.from("%PDF-1.4 demo"), /PNG or JPG/], [webp, /PNG or JPG/], [big, /over 1 MB/], [huge, /too large/], [PNG.subarray(0, 10), /can't be read/]] as const) {
      const res = await logoPOST(upload("admin", file));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(why);
    }
    expect((await logoGET(req("GET", "/api/organization/logo", "admin"))).status).toBe(404);
  });

  it("shows to everyone in the company, and only to them", async () => {
    const res = await logoPOST(upload("admin", PNG));
    expect(res.status).toBe(201);
    const { logoUrl } = (await res.json()) as { logoUrl: string };
    expect(logoUrl).toMatch(/^\/api\/organization\/logo\?v=\d+$/);
    // The same field is in the payload the website and the phone app read for the company name.
    expect(((await (await orgGET(req("GET", "/api/organization", "viewer"))).json()) as { logoUrl: string }).logoUrl).toBe(logoUrl);
    const got = await logoGET(req("GET", logoUrl, "viewer"));
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(got.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(got.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await got.arrayBuffer()).equals(PNG)).toBe(true);
    // The other company has no logo: the route only ever serves the caller's own company.
    expect((await logoGET(req("GET", logoUrl, "other"))).status).toBe(404);
    expect(((await (await orgGET(req("GET", "/api/organization", "other"))).json()) as { logoUrl: string | null }).logoUrl).toBeNull();
    expect((await logoGET(new Request(`${BASE}${logoUrl}`))).status).toBe(401);
  });

  it("is printed on new invoices and stays on them after it is replaced or removed", async () => {
    const [o1] = await getDb().select({ logoKey: schema.organizations.logoKey }).from(schema.organizations).where(eq(schema.organizations.id, orgA));
    const { invoice: inv } = await create("dispatch");
    const [row] = await getDb().select({ logoKey: schema.companyInvoices.logoKey }).from(schema.companyInvoices).where(eq(schema.companyInvoices.id, inv!.id));
    expect(row!.logoKey).toBe(o1!.logoKey);
    await statusPOST(req("POST", `/api/invoices/${inv!.id}/status`, "dispatch", { action: "pay" }), p(inv!.id));
    const withLogo = await pdfGET(req("GET", `/api/invoices/${inv!.id}/pdf`, "viewer"), p(inv!.id));
    const size = (await withLogo.arrayBuffer()).byteLength;

    // Replace, then remove: dispatchers can't; the company has no logo afterwards.
    expect((await logoPOST(upload("admin", PNG))).status).toBe(201);
    expect((await logoDELETE(req("DELETE", "/api/organization/logo", "dispatch"))).status).toBe(403);
    expect((await logoDELETE(req("DELETE", "/api/organization/logo", "admin"))).status).toBe(200);
    expect((await logoGET(req("GET", "/api/organization/logo", "admin"))).status).toBe(404);
    expect((await logoDELETE(req("DELETE", "/api/organization/logo", "admin"))).status).toBe(200);
    // The paid invoice still prints the logo it was made with.
    const after = await pdfGET(req("GET", `/api/invoices/${inv!.id}/pdf`, "viewer"), p(inv!.id));
    expect(after.status).toBe(200);
    expect(Math.abs((await after.arrayBuffer()).byteLength - size)).toBeLessThan(200);
    const logs = await getDb().select({ action: schema.auditLogs.action }).from(schema.auditLogs).where(and(eq(schema.auditLogs.organizationId, orgA), sql`${schema.auditLogs.action} like 'organization.logo_%'`));
    expect(logs.map((l) => l.action).sort()).toEqual(["organization.logo_removed", "organization.logo_updated", "organization.logo_updated"]);
  });
});
