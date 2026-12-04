import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { GET as listGET, POST as addPOST } from "@/app/api/drivers/[id]/documents/route";
import { GET as driverGET } from "@/app/api/drivers/[id]/route";
import { DELETE as docDELETE, GET as docGET } from "@/app/api/drivers/[id]/documents/[docId]/route";
import { GET as myListGET, POST as myAddPOST } from "@/app/api/driver-app/documents/route";
import { DELETE as myDELETE, GET as myFileGET } from "@/app/api/driver-app/documents/[id]/route";
import { GET as meGET } from "@/app/api/driver-app/me/route";
import { createHash } from "node:crypto";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
let ipN = 1;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.12.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const get = (path: string, who: string) => new Request(`${BASE}${path}`, { headers: { cookie: cookies[who]!, origin: BASE } });
const del = (path: string, who: string) => new Request(`${BASE}${path}`, { method: "DELETE", headers: { cookie: cookies[who]!, origin: BASE } });
const upload = (path: string, who: string, fields: Record<string, string>, file: Buffer, name = "licence.png") => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set("file", new Blob([new Uint8Array(file)]), name);
  return new Request(`${BASE}${path}`, { method: "POST", headers: { cookie: cookies[who]!, origin: BASE }, body: fd });
};
const p = (id: string, docId?: string) => ({ params: Promise.resolve(docId ? { id, docId } : { id }) }) as never;

let driverId = "";

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const [carrier, other, broker] = await db
    .insert(schema.organizations)
    .values([
      { name: "Hired Haulers", slug: "dd-a" },
      { name: "Other Co", slug: "dd-b" },
      { name: "Brokerage", slug: "dd-c" }
    ])
    .returning();
  // The broker is a loads-only company.
  await db.insert(schema.subscriptions).values({ organizationId: broker!.id, planName: "RIO Broker", modules: ["loads"] });
  const [d] = await db.insert(schema.drivers).values({ organizationId: carrier!.id, name: "Harjit Singh", phone: "+14165550142" }).returning();
  driverId = d!.id;
  const mk = (email: string, slug: string, role: "ORG_ADMIN" | "VIEWER") => createUserWithMembership({ email, name: email.split("@")[0]!, password: PASSWORD, organizationSlug: slug, role });
  await mk("admin@dd.test", "dd-a", "ORG_ADMIN");
  await mk("viewer@dd.test", "dd-a", "VIEWER");
  await mk("other@dd.test", "dd-b", "ORG_ADMIN");
  await mk("broker@dd.test", "dd-c", "ORG_ADMIN");
  for (const [k, e] of [["admin", "admin@dd.test"], ["viewer", "viewer@dd.test"], ["other", "other@dd.test"], ["broker", "broker@dd.test"]] as const) cookies[k] = await signIn(e);
  void other;
});
afterAll(async () => {
  await closeDb();
});

describe("driver documents (carrier only)", () => {
  it("the carrier adds, lists, views, downloads and removes a hired driver's documents", async () => {
    const path = `/api/drivers/${driverId}/documents`;
    expect((await addPOST(upload(path, "admin", { kind: "nope" }, PNG), p(driverId))).status).toBe(400);
    expect((await addPOST(upload(path, "admin", { kind: "licence" }, Buffer.from("not a file")), p(driverId))).status).toBe(400);
    const res = await addPOST(upload(path, "admin", { kind: "licence", title: "Ontario AZ licence", expiresOn: "2028-03-14" }, PNG), p(driverId));
    expect(res.status).toBe(201);
    const { document } = (await res.json()) as { document: { id: string; title: string; kind: string; expiresOn: string } };
    expect(document).toMatchObject({ title: "Ontario AZ licence", kind: "licence", expiresOn: "2028-03-14" });
    const list = (await (await listGET(get(path, "viewer"), p(driverId))).json()) as { documents: { id: string }[] };
    expect(list.documents.map((x) => x.id)).toEqual([document.id]);
    const file = await docGET(get(`${path}/${document.id}?download=1`, "viewer"), p(driverId, document.id));
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("image/png");
    expect(file.headers.get("content-disposition")).toMatch(/^attachment/);
    // A viewer can look but not add or remove.
    expect((await addPOST(upload(path, "viewer", { kind: "medical" }, PNG), p(driverId))).status).toBe(403);
    expect((await docDELETE(del(`${path}/${document.id}`, "viewer"), p(driverId, document.id))).status).toBe(403);
    expect((await docDELETE(del(`${path}/${document.id}`, "admin"), p(driverId, document.id))).status).toBe(204);
    expect(((await (await listGET(get(path, "admin"), p(driverId))).json()) as { documents: unknown[] }).documents).toEqual([]);
  });

  it("another company never sees them, and a broker can't use driver documents at all", async () => {
    const path = `/api/drivers/${driverId}/documents`;
    expect((await listGET(get(path, "other"), p(driverId))).status).toBe(404);
    expect((await addPOST(upload(path, "other", { kind: "licence" }, PNG), p(driverId))).status).toBe(404);
    expect((await listGET(get(path, "broker"), p(driverId))).status).toBe(403);
    const rows = await getDb().select().from(schema.driverDocuments).where(eq(schema.driverDocuments.driverId, driverId));
    expect(rows.every((r) => r.deletedAt !== null)).toBe(true);
  });
});

describe("one driver (GET /api/drivers/:id)", () => {
  const p = (id: string) => ({ params: Promise.resolve({ id }) });
  it("returns the driver in the list shape, and 404 for another company or a bad id", async () => {
    const ok = await driverGET(get(`/api/drivers/${driverId}`, "admin"), p(driverId));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { driver: { id: string; name: string; app: unknown } };
    expect(body.driver).toMatchObject({ id: driverId, name: "Harjit Singh" });
    expect(body.driver.app).toBeTruthy();
    expect((await driverGET(get(`/api/drivers/${driverId}`, "viewer"), p(driverId))).status).toBe(200);
    expect((await driverGET(get(`/api/drivers/${driverId}`, "other"), p(driverId))).status).toBe(404);
    expect((await driverGET(get("/api/drivers/not-a-uuid", "admin"), p("not-a-uuid"))).status).toBe(404);
  });
});

describe("the driver's own documents (driver app)", () => {
  const token = "driver-docs-test-token-0123456789";
  const app = (method: string, path: string, body?: FormData) => new Request(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${token}` }, body });
  const form = (fields: Record<string, string>, file: Buffer) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fd.set("file", new Blob([new Uint8Array(file)]), "scan.png");
    return fd;
  };
  let org = "";
  beforeAll(async () => {
    const db = getDb();
    const [d] = await db.select().from(schema.drivers).where(eq(schema.drivers.id, driverId));
    org = d!.organizationId;
    const [v] = await db.insert(schema.vehicles).values({ organizationId: org, name: "Truck 202", licensePlate: "BX4 21K", make: "Freightliner", model: "Cascadia", modelYear: 2022 }).returning();
    await db.update(schema.drivers).set({ vehicleId: v!.id }).where(eq(schema.drivers.id, driverId));
    const hash = createHash("sha256").update(`${process.env.AUTH_SECRET}:driver-app:${token}`).digest("hex");
    await db.insert(schema.driverAppSessions).values({ driverId, organizationId: org, tokenHash: hash });
  });

  it("sees the truck assigned to them", async () => {
    const me = (await (await meGET(app("GET", "/api/driver-app/me"))).json()) as { vehicle: { name: string; licensePlate: string; description: string } };
    expect(me.vehicle).toMatchObject({ name: "Truck 202", licensePlate: "BX4 21K", description: "2022 Freightliner Cascadia" });
  });

  it("adds, lists, opens and removes their own document; the company sees it; contracts are the company's", async () => {
    const add = await myAddPOST(app("POST", "/api/driver-app/documents", form({ kind: "medical", expiresOn: "2027-01-31" }, PNG)));
    expect(add.status).toBe(201);
    const { document } = (await add.json()) as { document: { id: string; kind: string; expiresOn: string } };
    expect(document).toMatchObject({ kind: "medical", expiresOn: "2027-01-31" });
    const list = (await (await myListGET(app("GET", "/api/driver-app/documents"))).json()) as { documents: { id: string }[] };
    expect(list.documents.map((d) => d.id)).toContain(document.id);
    const company = (await (await listGET(get(`/api/drivers/${driverId}/documents`, "admin"), p(driverId))).json()) as { documents: { id: string }[] };
    expect(company.documents.map((d) => d.id)).toContain(document.id);
    const file = await myFileGET(app("GET", `/api/driver-app/documents/${document.id}`), p(document.id));
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("image/png");
    expect((await myAddPOST(app("POST", "/api/driver-app/documents", form({ kind: "contract" }, PNG)))).status).toBe(400);
    expect((await myDELETE(app("DELETE", `/api/driver-app/documents/${document.id}`), p(document.id))).status).toBe(200);
    expect((await myFileGET(app("GET", `/api/driver-app/documents/${document.id}`), p(document.id))).status).toBe(404);
  });

  it("can't remove a document the company added", async () => {
    const add = await addPOST(upload(`/api/drivers/${driverId}/documents`, "admin", { kind: "contract" }, PNG), p(driverId));
    const { document } = (await add.json()) as { document: { id: string } };
    expect((await myDELETE(app("DELETE", `/api/driver-app/documents/${document.id}`), p(document.id))).status).toBe(404);
  });
});
