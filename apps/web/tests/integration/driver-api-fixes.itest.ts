import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCustomer } from "@/lib/customers";
import { listPlans } from "@/lib/plans";
import { addDriverDocument, listDriverDocuments } from "@/lib/driver-documents";
import { demoDriverCodesOn } from "@/lib/driver-app";
import { listLoads } from "@/lib/loads";
import { getReadyRedisPublisher } from "@/lib/redis";
import { DriverPatchSchema } from "@/lib/drivers";
import { parseOrThrow } from "@/lib/vehicles";
import { POST as startPOST } from "@/app/api/driver-app/phone/start/route";
import { POST as verifyPOST } from "@/app/api/driver-app/phone/verify/route";
import { GET as meGET, PATCH as mePATCH } from "@/app/api/driver-app/me/route";
import { POST as respondPOST } from "@/app/api/driver-app/requests/[id]/route";
import { GET as myDocsGET, POST as myDocPOST } from "@/app/api/driver-app/documents/route";
import { DELETE as myDocDELETE, PATCH as myDocPATCH } from "@/app/api/driver-app/documents/[id]/route";
import { PUT as pushPUT } from "@/app/api/driver-app/push/route";
import { POST as deletePOST } from "@/app/api/driver-app/account/delete/route";
import { POST as signinPOST } from "@/app/api/driver-app/password/signin/route";
import { POST as forgotPOST } from "@/app/api/driver-app/password/forgot/route";
import { GET as loadsGET } from "@/app/api/driver-app/loads/route";
import { POST as answerPOST } from "@/app/api/driver-app/loads/[id]/route";
import { GET as paperGET, POST as paperPOST } from "@/app/api/driver-app/loads/[id]/paperwork/route";
import { GET as statsGET } from "@/app/api/driver-app/stats/route";

/**
 * Driver app API fixes (bug hunt 2026-12-10): account deletion removes the sign-in, a stable
 * company per sign-in, load actions answer with the full list, the driver's own documents,
 * strict dates, nothing shared before accepting, one push address per phone, delivered on-time,
 * report units, fuel receipts on full plans, masked phone, sign-in company name, load truck and
 * broker label, paperwork on older Done loads.
 */
const BASE = "http://localhost:3000";
const meta = { ipAddress: null, userAgent: null };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let ip = 1;
const hdr = (bearer?: string): Record<string, string> => ({ "x-forwarded-for": `203.0.113.${(ip++ % 250) + 1}`, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) });
const json = (method: string, path: string, body?: unknown, bearer?: string) => new Request(`${BASE}${path}`, { method, headers: { "content-type": "application/json", ...hdr(bearer) }, body: body === undefined ? undefined : JSON.stringify(body) });
const multipart = (method: string, path: string, bearer: string, fields: Record<string, string>, file?: Buffer) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  if (file) fd.set("file", new Blob([new Uint8Array(file)]), "scan.png");
  return new Request(`${BASE}${path}`, { method, headers: hdr(bearer), body: fd });
};
const p = (id: string) => ({ params: Promise.resolve({ id }) }) as never;

let rootId = "";
const org: Record<"fleet" | "complete" | "broker" | "asker", string> = { fleet: "", complete: "", broker: "", asker: "" };
const ctx = (organizationId: string) => ({ userId: rootId, organizationId, role: "ORG_ADMIN" as const, isSuperAdmin: true });

/** Code sign-in with a demo number (the code comes back in the answer). */
async function codeSignIn(phone: string, name?: string, account?: { email?: string; password?: string }) {
  const s = await startPOST(json("POST", "/api/driver-app/phone/start", { phone }));
  const start = (await s.json()) as { testCode?: string };
  expect(s.status).toBe(202);
  const v = await verifyPOST(json("POST", "/api/driver-app/phone/verify", { phone, code: start.testCode, name, device: { platform: "ios" }, ...account }));
  const body = (await v.json()) as { token: string; created: boolean; company: { id: string; name: string } };
  expect(v.status).toBeLessThan(300);
  return body;
}
const me = async (token: string) => (await (await meGET(json("GET", "/api/driver-app/me", undefined, token))).json()) as { company: { id: string; name: string }; driver: { id: string; email: string | null; licenseNumber: string | null }; link: string };
const driverRow = (organizationId: string, phone: string) => getDb().select().from(schema.drivers).where(and(eq(schema.drivers.organizationId, organizationId), eq(schema.drivers.phone, phone))).then((r) => r[0]!);

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, phone_codes, driver_accounts restart identity cascade`);
  // Code limits per number live in Redis: start each run with none for this file's numbers.
  const redis = await getReadyRedisPublisher();
  for (const key of await redis.keys("rl:*55501*")) await redis.del(key);
  const plans = await listPlans();
  const plan = (name: string) => plans.find((x) => x.name === name)!.id;
  const brokerPlan = plans.find((x) => x.menu === "broker" && !/free/i.test(x.name)) ?? plans.find((x) => x.menu === "broker")!;
  const [root] = await db.insert(schema.users).values({ email: "root@fapi.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  rootId = root!.id;
  const mk = async (name: string, slug: string, planId: string, unitSystem: "metric" | "imperial") => (await createCustomer(rootId, { name, slug, timeZone: "America/Toronto", unitSystem, planId, admin: { email: `${slug}@fapi.test`, name } }, meta)).organizationId;
  org.fleet = await mk("Fleet Co", "fapi-fleet", plan("RIO Fleet"), "metric");
  org.complete = await mk("Complete Co", "fapi-complete", plan("RIO Complete"), "imperial");
  org.broker = await mk("Broker Co", "fapi-broker", brokerPlan.id, "imperial");
  org.asker = await mk("Asking Co", "fapi-asker", plan("RIO Fleet"), "imperial");
});
afterAll(async () => {
  await closeDb();
});

describe("demo sign-in codes (L2)", () => {
  it("come back in the answer outside production, or in production only when switched on", () => {
    expect(demoDriverCodesOn({ NODE_ENV: "test" })).toBe(true);
    expect(demoDriverCodesOn({ NODE_ENV: "development" })).toBe(true);
    expect(demoDriverCodesOn({ NODE_ENV: "production" })).toBe(false);
    expect(demoDriverCodesOn({ NODE_ENV: "production", RIO_DEMO_DRIVER_CODES: "1" })).toBe(true);
    expect(demoDriverCodesOn({ NODE_ENV: "development", RIO_DEMO_DRIVER_CODES: "0" })).toBe(false);
  });
});

describe("which company a sign-in belongs to (M1) and the hidden home name (L3)", () => {
  const phone = "+14165550111";
  it("a new independent driver sees RIO GPS, not the hidden home company", async () => {
    const s = await codeSignIn(phone, "Nina Shah");
    expect(s.company.name).toBe("RIO GPS");
  });

  it("prefers the company that gave a truck; a profile edit doesn't change it", async () => {
    const db = getDb();
    const [truck] = await db.insert(schema.vehicles).values({ organizationId: org.complete, name: "Truck C7", type: "truck" }).returning();
    await db.insert(schema.drivers).values([
      { organizationId: org.fleet, name: "Nina Shah", phone, appLink: "active", appLinkAt: new Date(Date.now() - 86_400_000) },
      { organizationId: org.complete, name: "Nina Shah", phone, appLink: "active", appLinkAt: new Date(Date.now() - 3_600_000), vehicleId: truck!.id, assignedAt: new Date() }
    ]);
    const a = await codeSignIn(phone);
    expect(a.company.id).toBe(org.complete);
    // Every row gets the same updated_at; the old rule then picked a random company.
    expect((await mePATCH(json("PATCH", "/api/driver-app/me", { email: "nina@example.com" }, a.token))).status).toBe(200);
    await db.update(schema.drivers).set({ updatedAt: new Date() }).where(eq(schema.drivers.organizationId, org.fleet));
    for (let i = 0; i < 3; i++) expect((await codeSignIn(phone)).company.id).toBe(org.complete);
  });

  it("an open load at a company wins; with no truck or load and two companies, the driver's own account", async () => {
    const db = getDb();
    await db.insert(schema.loads).values({ organizationId: org.fleet, reference: "M1-LOAD", status: "in_transit", trackingMode: "phone", driverPhone: phone, pickupAddress: "A", pickupLat: 43, pickupLon: -79, deliveryAddress: "B", deliveryLat: 44, deliveryLon: -78, driverTokenHash: "m1-load", acceptedAt: new Date() });
    expect((await codeSignIn(phone)).company.id).toBe(org.fleet);
    await db.update(schema.loads).set({ status: "delivered", endedAt: new Date() }).where(eq(schema.loads.reference, "M1-LOAD"));
    await db.update(schema.drivers).set({ vehicleId: null }).where(eq(schema.drivers.organizationId, org.complete));
    const s = await codeSignIn(phone);
    expect(s.company.name).toBe("RIO GPS");
    expect((await me(s.token)).link).toBe("self");
  });
});

describe("a company that only asked gets nothing (M5)", () => {
  const phone = "+14165550112";
  let token = "";
  it("profile edits skip the pending company; accepting shares the profile", async () => {
    const db = getDb();
    token = (await codeSignIn(phone, "Ollie Park")).token;
    const [asked] = await db.insert(schema.drivers).values({ organizationId: org.asker, name: "Ollie", phone, appLink: "pending", appLinkAt: new Date() }).returning();
    const r = await mePATCH(json("PATCH", "/api/driver-app/me", { email: "ollie.private@example.com", licenseNumber: "LIC-999", licenseExpiresOn: "2028-02-29" }, token));
    expect(r.status).toBe(200);
    expect(await driverRow(org.asker, phone)).toMatchObject({ email: null, licenseNumber: null, licenseExpiresOn: null });
    const ok = await respondPOST(json("POST", `/api/driver-app/requests/${asked!.id}`, { accept: true }, token), p(asked!.id));
    expect(ok.status).toBe(200);
    expect(await driverRow(org.asker, phone)).toMatchObject({ email: "ollie.private@example.com", licenseNumber: "LIC-999", licenseExpiresOn: "2028-02-29", appLink: "active" });
  });

  it("a sign-in that sits on a pending company's row keeps the profile on the driver's own account", async () => {
    const db = getDb();
    const other = "+14165550113";
    await db.insert(schema.drivers).values({ organizationId: org.asker, name: "Pat", phone: other, appLink: "pending", appLinkAt: new Date(), email: "pat@company.example" });
    const s = await codeSignIn(other);
    expect(s.company.id).toBe(org.asker);
    const r = await mePATCH(json("PATCH", "/api/driver-app/me", { email: "pat.private@example.com" }, s.token));
    expect(r.status).toBe(200);
    expect((await r.json()) as { driver: { email: string }; link: string }).toMatchObject({ driver: { email: "pat.private@example.com" }, link: "self" });
    expect((await driverRow(org.asker, other)).email).toBe("pat@company.example");
  });
});

describe("dates are checked for real (M4)", () => {
  it("profile, documents and the company's driver form answer 400, never 500", async () => {
    const { token } = await codeSignIn("+14165550114", "Dee Date");
    for (const bad of ["2027-13-45", "2027-02-30", "2027-04-31", "31/05/2027"]) {
      const r = await mePATCH(json("PATCH", "/api/driver-app/me", { licenseExpiresOn: bad }, token));
      expect(r.status).toBe(400);
      expect(((await r.json()) as { error: { message: string } }).error.message).toMatch(/2027-05-31/);
    }
    expect((await mePATCH(json("PATCH", "/api/driver-app/me", { licenseExpiresOn: "2028-02-29" }, token))).status).toBe(200);
    expect((await myDocPOST(multipart("POST", "/api/driver-app/documents", token, { kind: "licence", expiresOn: "2027-02-30" }, PNG))).status).toBe(400);
    // The company's driver form (PATCH /api/drivers/:id) uses the same rule.
    expect(() => parseOrThrow(DriverPatchSchema, { licenseExpiresOn: "2027-02-30" })).toThrow(/2027-05-31/);
    expect(parseOrThrow(DriverPatchSchema, { licenseExpiresOn: "" }).licenseExpiresOn).toBeNull();
  });
});

describe("the driver's own documents (M3, and M1's knock-on)", () => {
  const phone = "+14165550116";
  let token = "";
  let fleetRow = "";
  let askerRow = "";
  type Doc = { id: string; expiresOn: string | null; shared: boolean; addedByDriver: boolean; bytes: number };
  const mine = async () => ((await (await myDocsGET(json("GET", "/api/driver-app/documents", undefined, token))).json()) as { documents: Doc[] }).documents;

  beforeAll(async () => {
    const db = getDb();
    token = (await codeSignIn(phone, "Gurpreet Kaur")).token;
    const rows = await db.insert(schema.drivers).values([
      { organizationId: org.fleet, name: "Gurpreet", phone, appLink: "active", appLinkAt: new Date() },
      { organizationId: org.complete, name: "Gurpreet", phone, appLink: "active", appLinkAt: new Date() },
      { organizationId: org.asker, name: "Gurpreet", phone, appLink: "pending", appLinkAt: new Date() }
    ]).returning();
    fleetRow = rows[0]!.id;
    askerRow = rows[2]!.id;
  });

  it("adds to the driver's own record; every accepted company sees it, a pending one doesn't", async () => {
    const r = await myDocPOST(multipart("POST", "/api/driver-app/documents", token, { kind: "licence", expiresOn: "2027-05-31" }, PNG));
    expect(r.status).toBe(201);
    const { document } = (await r.json()) as { document: Doc };
    expect(document).toMatchObject({ shared: true, addedByDriver: true });
    const [stored] = await getDb().select({ driverId: schema.driverDocuments.driverId, link: schema.drivers.appLink }).from(schema.driverDocuments).innerJoin(schema.drivers, eq(schema.drivers.id, schema.driverDocuments.driverId)).where(eq(schema.driverDocuments.id, document.id));
    expect(stored!.link).toBe("self");
    const fleetSees = await listDriverDocuments(ctx(org.fleet), fleetRow);
    expect(fleetSees.find((d) => d.id === document.id)).toMatchObject({ shared: true, addedByDriver: true });
    const completeRow = (await driverRow(org.complete, phone)).id;
    expect((await listDriverDocuments(ctx(org.complete), completeRow)).map((d) => d.id)).toContain(document.id);
    expect((await listDriverDocuments(ctx(org.asker), askerRow)).map((d) => d.id)).not.toContain(document.id);
  });

  it("replaces (new file and expiry, or expiry only) and removes; companies follow", async () => {
    const [doc] = await mine();
    const bigger = Buffer.concat([PNG, Buffer.alloc(16)]);
    const r = await myDocPATCH(multipart("PATCH", `/api/driver-app/documents/${doc!.id}`, token, { kind: "licence", expiresOn: "2031-05-31" }, bigger), p(doc!.id));
    expect(r.status).toBe(200);
    expect(((await r.json()) as { document: Doc }).document).toMatchObject({ id: doc!.id, expiresOn: "2031-05-31", bytes: bigger.length });
    expect((await listDriverDocuments(ctx(org.fleet), fleetRow)).find((d) => d.id === doc!.id)?.expiresOn).toBe("2031-05-31");
    const j = await myDocPATCH(json("PATCH", `/api/driver-app/documents/${doc!.id}`, { kind: "licence", expiresOn: "2032-01-31" }, token), p(doc!.id));
    expect(j.status).toBe(200);
    expect(((await j.json()) as { document: Doc }).document.expiresOn).toBe("2032-01-31");
    expect((await myDocPATCH(json("PATCH", `/api/driver-app/documents/${doc!.id}`, { kind: "licence", expiresOn: "2032-02-30" }, token), p(doc!.id))).status).toBe(400);
    expect((await myDocDELETE(json("DELETE", `/api/driver-app/documents/${doc!.id}`, undefined, token), p(doc!.id))).status).toBe(200);
    expect((await listDriverDocuments(ctx(org.fleet), fleetRow)).map((d) => d.id)).not.toContain(doc!.id);
  });

  it("company documents show to the driver but stay the company's; another driver can't touch mine", async () => {
    const companyDoc = await addDriverDocument(ctx(org.fleet), fleetRow, { data: PNG, fileName: "contract.png", fields: { kind: "contract" } }, meta);
    const list = await mine();
    expect(list.find((d) => d.id === companyDoc.id)).toMatchObject({ addedByDriver: false, shared: false });
    expect((await myDocPATCH(json("PATCH", `/api/driver-app/documents/${companyDoc.id}`, { kind: "other" }, token), p(companyDoc.id))).status).toBe(404);
    expect((await myDocDELETE(json("DELETE", `/api/driver-app/documents/${companyDoc.id}`, undefined, token), p(companyDoc.id))).status).toBe(404);
    // A pending company's own documents aren't shown either.
    const asked = await addDriverDocument(ctx(org.asker), askerRow, { data: PNG, fileName: "x.png", fields: { kind: "other" } }, meta);
    expect((await mine()).map((d) => d.id)).not.toContain(asked.id);
    const r = await myDocPOST(multipart("POST", "/api/driver-app/documents", token, { kind: "medical" }, PNG));
    const { document } = (await r.json()) as { document: Doc };
    const other = (await codeSignIn("+14165550117", "Someone Else")).token;
    expect((await myDocPATCH(json("PATCH", `/api/driver-app/documents/${document.id}`, { kind: "other" }, other), p(document.id))).status).toBe(404);
    expect((await myDocDELETE(json("DELETE", `/api/driver-app/documents/${document.id}`, undefined, other), p(document.id))).status).toBe(404);
  });
});

describe("one push address, one sign-in (M6)", () => {
  it("saving an address takes it off every other session", async () => {
    const a = (await codeSignIn("+14165550118", "Harjit")).token;
    const b = (await codeSignIn("+14165550119", "Jason")).token;
    const address = "ExponentPushToken[shared-phone-123]";
    expect((await pushPUT(json("PUT", "/api/driver-app/push", { token: address }, a))).status).toBe(204);
    expect((await pushPUT(json("PUT", "/api/driver-app/push", { token: address }, b))).status).toBe(204);
    const holders = await getDb().select({ id: schema.driverAppSessions.id }).from(schema.driverAppSessions).where(and(eq(schema.driverAppSessions.pushToken, address), isNull(schema.driverAppSessions.revokedAt)));
    expect(holders).toHaveLength(1);
  });
});

describe("deleting the account removes the sign-in (H1) and forgot password masks the number (L1)", () => {
  const phone = "+14165550121";
  const email = "newbie@example.com";
  const signin = (login: string, password: string) => signinPOST(json("POST", "/api/driver-app/password/signin", { login, password, device: { platform: "ios" } }));

  it("forgot password by email shows only the last digits of the number", async () => {
    await codeSignIn(phone, "Newbie", { email, password: "first-password-1" });
    const f = (await (await forgotPOST(json("POST", "/api/driver-app/password/forgot", { login: email }))).json()) as { via: string; phone: string };
    expect(f.via).toBe("code");
    expect(f.phone).toBe("(•••) •••-0121");
    expect(f.phone).not.toContain("416");
  });

  it("after deletion the old password, email and number don't sign in; a fresh sign-up works", async () => {
    const s = await signin(email, "first-password-1");
    expect(s.status).toBe(201);
    const { token } = (await s.json()) as { token: string };
    expect((await deletePOST(json("POST", "/api/driver-app/account/delete", { confirm: "DELETE" }, token))).status).toBe(200);
    expect(await getDb().select().from(schema.driverAccounts).where(eq(schema.driverAccounts.phone, phone))).toEqual([]);
    for (const login of [email, phone]) {
      const r = await signin(login, "first-password-1");
      expect(r.status).toBe(400);
      expect(((await r.json()) as { error: { message: string } }).error.message).toMatch(/isn't right/);
    }
    expect(await getDb().select().from(schema.drivers).where(eq(schema.drivers.phone, phone))).toEqual([]);
    const again = await codeSignIn(phone, "Newbie Again", { email, password: "second-password-2" });
    expect(again.created).toBe(true);
    expect((await signin(email, "second-password-2")).status).toBe(201);
    expect((await signin(email, "first-password-1")).status).toBe(400);
  });
});

describe("loads in the driver app (M2, M7, M8, M9, L5, L6, L13)", () => {
  const phone = "+14165550122";
  let token = "";
  let truckId = "";
  const ids: Record<string, string> = {};
  type Load = { id: string; reference: string; status: string; docs?: unknown; canAddFuelReceipt: boolean; kind: string; vehicle: { name: string } | null; from: { broker: boolean } };

  beforeAll(async () => {
    const db = getDb();
    const [truck] = await db.insert(schema.vehicles).values({ organizationId: org.complete, name: "Complete 12", type: "truck" }).returning();
    truckId = truck!.id;
    await db.insert(schema.drivers).values({ organizationId: org.complete, name: "Lee", phone, appLink: "active", appLinkAt: new Date(), vehicleId: truckId, assignedAt: new Date() });
    token = (await codeSignIn(phone, "Lee")).token;
    const base = { pickupAddress: "Toronto, ON", pickupLat: 43.65, pickupLon: -79.38, deliveryAddress: "Kingston, ON", deliveryLat: 44.23, deliveryLon: -76.48 };
    const day = 86_400_000;
    const rows = await db.insert(schema.loads).values([
      { ...base, organizationId: org.complete, reference: "C-OPEN", status: "in_transit", trackingMode: "vehicle", vehicleId: truckId, stopIndex: 1, driverTokenHash: "c-open", acceptedAt: new Date() },
      { ...base, organizationId: org.complete, reference: "C-OLD", status: "delivered", trackingMode: "vehicle", vehicleId: truckId, stopIndex: 1, driverTokenHash: "c-old", endedAt: new Date(Date.now() - 3 * day), deliveryAppointmentAt: new Date(Date.now() - 3 * day - 2 * 3_600_000) },
      // A truck load whose tracker has not reported yet: still "invited", the driver sees it as "To pickup".
      { ...base, organizationId: org.complete, reference: "C-WAIT", status: "invited", trackingMode: "vehicle", vehicleId: truckId, driverTokenHash: "c-wait", pickupAppointmentAt: new Date(Date.now() + day) },
      { ...base, organizationId: org.broker, reference: "B-OUT", status: "in_transit", trackingMode: "phone", driverPhone: phone, stopIndex: 1, driverTokenHash: "b-out", acceptedAt: new Date() }
    ]).returning();
    for (const r of rows) ids[r.reference] = r.id;
  });

  it("each load names its own truck and whether it comes from a broker; fuel receipts on a full plan's own loads only", async () => {
    const list = ((await (await loadsGET(json("GET", "/api/driver-app/loads", undefined, token))).json()) as { loads: Load[] }).loads;
    const by = Object.fromEntries(list.map((l) => [l.reference, l]));
    expect(by["C-OPEN"]).toMatchObject({ kind: "own", canAddFuelReceipt: true, vehicle: { name: "Complete 12" }, from: { broker: false } });
    expect(by["B-OUT"]).toMatchObject({ kind: "outside", canAddFuelReceipt: false, vehicle: null, from: { broker: true } });
    // Fuel receipts do not wait for the truck's tracker: a load that has not started yet takes them too.
    expect(by["C-WAIT"]).toMatchObject({ status: "invited", kind: "own", canAddFuelReceipt: true });
  });

  it("a fuel receipt goes onto a load that has not started yet, and never onto a broker's load", async () => {
    const send = (ref: string) => paperPOST(multipart("POST", `/api/driver-app/loads/${ids[ref]}/paperwork`, token, { itemKey: "fuel_receipt" }, PNG), p(ids[ref]!));
    const ok = await send("C-WAIT");
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as { fuel?: { count: number } }).fuel).toMatchObject({ count: 1 });
    expect((await send("B-OUT")).status).toBe(404);
  });

  it("a load action answers with the same list as GET (7-day Done list and Docs)", async () => {
    const before = ((await (await loadsGET(json("GET", "/api/driver-app/loads", undefined, token))).json()) as { loads: Load[] }).loads;
    expect(before.map((l) => l.reference)).toContain("C-OLD");
    const r = await answerPOST(json("POST", `/api/driver-app/loads/${ids["B-OUT"]}`, { action: "stop" }, token), p(ids["B-OUT"]!));
    expect(r.status).toBe(200);
    const after = ((await r.json()) as { loads: Load[] }).loads;
    expect(after.map((l) => l.reference).sort()).toEqual(before.map((l) => l.reference).sort());
    expect(after.every((l) => "docs" in l)).toBe(before.every((l) => "docs" in l));
  });

  it("paperwork of a load delivered 3 days ago opens read-only; adding says why it's closed", async () => {
    const g = await paperGET(json("GET", `/api/driver-app/loads/${ids["C-OLD"]}/paperwork`, undefined, token), p(ids["C-OLD"]!));
    expect(g.status).toBe(200);
    const post = await paperPOST(multipart("POST", `/api/driver-app/loads/${ids["C-OLD"]}/paperwork`, token, { itemKey: "pod" }, PNG), p(ids["C-OLD"]!));
    expect(post.status).toBe(400);
    expect(((await post.json()) as { error: { message: string } }).error.message).toMatch(/closed 24 hours after delivery/);
  });

  it("the company's list carries when a load was delivered and whether it was late (M7)", async () => {
    const list = await listLoads(org.complete, { filter: "all" });
    expect(list.find((l) => l.reference === "C-OLD")).toMatchObject({ endedAt: expect.any(String), delivered: { late: true, lateByMinutes: 120 } });
    expect(list.find((l) => l.reference === "C-OPEN")).toMatchObject({ endedAt: null, delivered: null });
  });

  it("My reports come in the company's units (M8)", async () => {
    const stats = (await (await statsGET(json("GET", "/api/driver-app/stats?range=week", undefined, token))).json()) as { units: string };
    expect(stats.units).toBe("imperial");
    await getDb().update(schema.organizations).set({ unitSystem: "metric" }).where(eq(schema.organizations.id, org.complete));
    expect(((await (await statsGET(json("GET", "/api/driver-app/stats?range=week", undefined, token))).json()) as { units: string }).units).toBe("metric");
  });
});
