/**
 * A driver's own account in the app: sign up with a code and a password, company requests
 * (accept / decline), my documents (add / replace / delete, and the company opening them with a
 * ticket), My reports, forgot password, sign out, delete the account and sign up again.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expiryLabel, type DriverLoad } from "../../../mobile/src/driver/model";
import { appClient, BASE, clearRateLimits, DEVICE, driverCodeSignIn, expectApiError, fileForm, ownerSignIn, pdf, PNG, type AppClient } from "./helpers";

// A fresh demo number (+1 xxx 555-01xx gets its code back outside production) for each run.
const PHONE = `+143855501${String(Date.now() % 100).padStart(2, "0")}`;
const NAME = "Flow Tester";
const PASS = "Fl0w-Tester#2026";

let driver: Awaited<ReturnType<typeof driverCodeSignIn>>;
let complete: AppClient;
let gps: AppClient;
let driverIdComplete = "";
let driverIdGps = "";

beforeAll(async () => {
  complete = await ownerSignIn("demo-plan-rio-complete-admin@example.com");
  gps = await ownerSignIn("demo-plan-gps-admin@example.com");
  // A previous run may have left this number: delete it first so sign-up starts clean.
  try {
    const old = await driverCodeSignIn(PHONE, { name: NAME });
    await old.api.post("driver-app/account/delete", { confirm: "DELETE" });
  } catch {
    // never signed up
  }
});

afterAll(async () => {
  for (const [c, id] of [[complete, driverIdComplete], [gps, driverIdGps]] as const) if (id) await c.api.delete(`drivers/${id}`).catch(() => undefined);
});

describe("sign-up with a code and a password", () => {
  it("phone start (sign-up) gives a test code for a new number", async () => {
    clearRateLimits();
    const r = await appClient().api.send<{ channel: string; newDriver: boolean; testCode?: string }>("driver-app/phone/start", { method: "POST", anonymous: true, body: { phone: PHONE, intent: "signup" } });
    expect(r.data.channel).toBe("test");
    expect(r.data.newDriver).toBe(true);
  });

  it("verify with name, email and password creates the account (own free company)", async () => {
    driver = await driverCodeSignIn(PHONE, { intent: "signup", name: NAME, email: `flow-${PHONE.slice(-4)}@example.com`, password: PASS });
    expect(driver.session.created).toBe(true);
    expect(driver.session.driver.name).toBe(NAME);
    const me = await driver.api.get<{ account?: { hasPassword: boolean; email: string | null }; company: { name: string } }>("driver-app/me");
    expect(me.account?.hasPassword).toBe(true);
    expect(me.company.name).toBe("RIO GPS");
  });

  it("sign-up again for the same number is refused: sign in instead", async () => {
    clearRateLimits();
    const e = await expectApiError(appClient().api.send("driver-app/phone/start", { method: "POST", anonymous: true, body: { phone: PHONE, intent: "signup" } }));
    expect(e.status).toBe(400);
  });

  it("password sign-in by email works too", async () => {
    const r = await appClient().api.send<{ token: string }>("driver-app/password/signin", { method: "POST", anonymous: true, body: { login: `flow-${PHONE.slice(-4)}@example.com`, password: PASS, device: DEVICE } });
    expect(r.data.token).toBeTruthy();
  });

  it("forgot password answers by email (address on file) or by code", async () => {
    const r = await appClient().api.send<{ via: string }>("driver-app/password/forgot", { method: "POST", anonymous: true, body: { login: PHONE } });
    expect(["email", "code"]).toContain(r.data.via);
  });

  it("Today with no load: no current load, nothing to start", async () => {
    const r = await driver.api.get<{ loads: DriverLoad[] }>("driver-app/loads");
    expect(r.loads).toHaveLength(0);
  });
});

describe("company requests", () => {
  it("two companies add the driver: both wait as requests in the app", async () => {
    driverIdComplete = (await complete.api.post<{ driver: { id: string } }>("drivers", { name: NAME, phone: PHONE })).driver.id;
    driverIdGps = (await gps.api.post<{ driver: { id: string } }>("drivers", { name: NAME, phone: PHONE })).driver.id;
    const r = await driver.api.get<{ requests: { id: string; company: { name: string } }[]; companies: { link: string }[] }>("driver-app/requests");
    const names = r.requests.map((q) => q.company.name);
    expect(names).toEqual(expect.arrayContaining(["Demo · RIO Complete", "Demo · GPS"]));
  });

  it("decline one, accept the other", async () => {
    const r = await driver.api.get<{ requests: { id: string; company: { name: string } }[] }>("driver-app/requests");
    const no = r.requests.find((q) => q.company.name === "Demo · GPS")!;
    const yes = r.requests.find((q) => q.company.name === "Demo · RIO Complete")!;
    await driver.api.post(`driver-app/requests/${no.id}`, { accept: false });
    const after = await driver.api.post<{ requests: unknown[]; companies: { company: { name: string }; link: string }[] }>(`driver-app/requests/${yes.id}`, { accept: true });
    expect(after.companies.find((c) => c.company.name === "Demo · RIO Complete")?.link).toBe("active");
    expect(after.companies.find((c) => c.company.name === "Demo · GPS")?.link ?? "declined").toBe("declined");
    const me = await driver.api.get<{ companiesSharing?: number }>("driver-app/me");
    expect(me.companiesSharing).toBeGreaterThanOrEqual(1);
    // The company sees the driver's link as active.
    const d = await complete.api.get<{ driver: { link: { state: string } } }>(`drivers/${driverIdComplete}`);
    expect(d.driver.link.state).toBe("active");
  });
});

describe("my documents", () => {
  let docId = "";
  it("add a licence (PNG) with an expiry", async () => {
    const r = await driver.api.upload<{ document: { id: string; kind: string; expiresOn: string | null; addedByDriver?: boolean } }>("driver-app/documents", fileForm({ kind: "licence", expiresOn: "2027-01-15" }, { data: PNG, name: "licence.png", type: "image/png" }));
    docId = r.document.id;
    expect(r.document.kind).toBe("licence");
    expect(r.document.expiresOn).toBe("2027-01-15");
    expect(expiryLabel(r.document.expiresOn).label).toBeTruthy();
    const list = await driver.api.get<{ documents: { id: string; addedByDriver?: boolean }[] }>("driver-app/documents");
    expect(list.documents.find((x) => x.id === docId)?.addedByDriver).toBe(true);
  });

  it("the company that was accepted sees it and opens it with a ticket", async () => {
    const docs = await complete.api.get<{ documents: { id: string }[] }>(`drivers/${driverIdComplete}/documents`);
    const hit = docs.documents.find((x) => x.id === docId);
    expect(hit, "the accepted company sees the driver's own document").toBeTruthy();
    const path = `drivers/${driverIdComplete}/documents/${docId}`;
    const { ticket } = await complete.api.post<{ ticket: string }>(path, {});
    const res = await fetch(`${BASE}/api/v1/${path}?ticket=${encodeURIComponent(ticket)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/png");
    // The declined company does not see it.
    const gpsDocs = await gps.api.get<{ documents: { id: string }[] }>(`drivers/${driverIdGps}/documents`).catch(() => ({ documents: [] }));
    expect(gpsDocs.documents.some((x) => x.id === docId)).toBe(false);
  });

  it("replace it with a PDF and a new date (multipart PATCH, as the app sends it)", async () => {
    const form = fileForm({ kind: "licence", expiresOn: "2029-05-01" }, { data: pdf("Licence"), name: "licence.pdf", type: "application/pdf" });
    const r = await driver.api.send<{ document: { id: string; expiresOn: string | null } }>(`driver-app/documents/${docId}`, { method: "PATCH", form });
    expect(r.data.document.expiresOn).toBe("2029-05-01");
    // Details only (no file): clear the expiry.
    const r2 = await driver.api.send<{ document: { expiresOn: string | null } }>(`driver-app/documents/${docId}`, { method: "PATCH", form: fileForm({ kind: "medical", expiresOn: "" }) });
    expect(r2.data.document.expiresOn).toBeNull();
  });

  it("delete it", async () => {
    await driver.api.delete(`driver-app/documents/${docId}`);
    const list = await driver.api.get<{ documents: { id: string }[] }>("driver-app/documents");
    expect(list.documents.some((x) => x.id === docId)).toBe(false);
    expect((await expectApiError(driver.api.delete(`driver-app/documents/${docId}`))).status).toBe(404);
  });

  it("a file that isn't a document is refused", async () => {
    const e = await expectApiError(driver.api.upload("driver-app/documents", fileForm({ kind: "licence" }, { data: Buffer.from("MZ binary"), name: "x.exe", type: "application/octet-stream" })));
    expect(e.status).toBe(400);
  });
});

describe("My reports, profile, push", () => {
  it("stats today / week / month", async () => {
    for (const range of ["today", "week", "month"] as const) {
      const s = await driver.api.get<{ range: string; totals: { distanceKm: number; trips: number }; days: unknown[] }>("driver-app/stats", { range });
      expect(s.range).toBe(range);
      expect(s.totals.distanceKm).toBeGreaterThanOrEqual(0);
      expect(Array.isArray(s.days)).toBe(true);
    }
  });

  it("profile edit", async () => {
    const r = await driver.api.send<{ driver: { licenseNumber?: string | null } }>("driver-app/me", { method: "PATCH", body: { licenseNumber: "F1234-56789-01234" } });
    expect(r.data.driver.licenseNumber).toBe("F1234-56789-01234");
  });

  it("push token", async () => {
    await driver.api.send("driver-app/push", { method: "PUT", body: { token: "ExponentPushToken[flow-tester-000001]" } });
    await driver.api.send("driver-app/push", { method: "PUT", body: { token: null } });
  });
});

describe("sign out, delete the account, sign up again", () => {
  it("sign out ends the token", async () => {
    const t = driver.tokens.value;
    await driver.api.post("driver-app/signout");
    expect((await expectApiError(appClient(t).api.get("driver-app/me"))).status).toBe(401);
  });

  it("delete account: every company stops seeing the phone; the token and password end", async () => {
    driver = await driverCodeSignIn(PHONE);
    const r = await driver.api.post<{ deleted: boolean; companiesLeft: number }>("driver-app/account/delete", { confirm: "DELETE" });
    expect(r.deleted).toBe(true);
    expect((await expectApiError(driver.api.get("driver-app/me"))).status).toBe(401);
    const pw = await expectApiError(appClient().api.send("driver-app/password/signin", { method: "POST", anonymous: true, body: { login: PHONE, password: PASS, device: DEVICE } }));
    expect([400, 401]).toContain(pw.status);
    const d = await complete.api.get<{ driver: { link: { state: string }; app: { state: string } } }>(`drivers/${driverIdComplete}`);
    expect.soft(d.driver.app.state, "company sees the app gone").not.toBe("sharing");
  });

  it("sign up again with the same number: a new account", async () => {
    clearRateLimits();
    const s = await appClient().api.send<{ newDriver: boolean; testCode?: string }>("driver-app/phone/start", { method: "POST", anonymous: true, body: { phone: PHONE, intent: "signup" } });
    expect(s.data.testCode).toBeTruthy();
    const again = await driverCodeSignIn(PHONE, { intent: "signup", name: NAME, password: PASS });
    expect(again.session.driver.name).toBe(NAME);
    const me = await again.api.get<{ account?: { hasPassword: boolean } }>("driver-app/me");
    expect(me.account?.hasPassword).toBe(true);
    await again.api.post("driver-app/account/delete", { confirm: "DELETE" });
  });
});
