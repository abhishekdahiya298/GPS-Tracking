import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { listPlans } from "@/lib/plans";
import { GET as vehicleDocsGET, POST as vehicleDocsPOST } from "@/app/api/vehicles/[id]/documents/route";
import { GET as vehicleDocGET, POST as vehicleTicketPOST } from "@/app/api/vehicles/[id]/documents/[docId]/route";
import { POST as driverDocsPOST } from "@/app/api/drivers/[id]/documents/route";
import { GET as driverDocGET, POST as driverTicketPOST } from "@/app/api/drivers/[id]/documents/[docId]/route";

/**
 * Owner app (phone): open driver and vehicle documents. The app gets a short ticket with its bearer
 * token, then the in-app browser opens the file URL with ?ticket=… and no header at all.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const meta = { ipAddress: null, userAgent: null };
const tokens: Record<string, string> = {};
let ipN = 1;
let vehicleId = "";
let driverId = "";
let vehicleDocId = "";
let driverDocId = "";

const bearer = (method: string, path: string, who: string, body?: FormData) =>
  new Request(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${tokens[who]}`, "x-forwarded-for": "198.51.100.9" }, body });
const plain = (path: string) => new Request(`${BASE}${path}`);
const p = (id: string, docId?: string) => ({ params: Promise.resolve(docId ? { id, docId } : { id }) }) as never;
const file = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set("file", new Blob([new Uint8Array(PNG)]), "scan.png");
  return fd;
};

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.21.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  const token = res.headers.get("set-auth-token");
  expect(token).toBeTruthy();
  return token!;
}

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((pl) => [pl.name, pl.id]));
  const [root] = await db.insert(schema.users).values({ email: "root@odt.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  const orgId = (await createCustomer(root!.id, { name: "Paper Haulers", slug: "odt-a", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["Free Basic"], admin: { email: "first@odt.test", name: "First" } }, meta)).organizationId;
  await createCustomer(root!.id, { name: "Other Carrier", slug: "odt-b", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["Free Basic"], admin: { email: "first-b@odt.test", name: "First B" } }, meta);
  const mk = (email: string, slug: string, role: "ORG_ADMIN" | "VIEWER") => createUserWithMembership({ email, name: email.split("@")[0]!, password: PASSWORD, organizationSlug: slug, role });
  await mk("admin@odt.test", "odt-a", "ORG_ADMIN");
  await mk("viewer@odt.test", "odt-a", "VIEWER");
  await mk("other@odt.test", "odt-b", "ORG_ADMIN");
  for (const who of ["admin", "viewer", "other"]) tokens[who] = await signIn(`${who}@odt.test`);
  const [v] = await db.insert(schema.vehicles).values({ organizationId: orgId, name: "Truck 101", type: "truck", licensePlate: "ONT 7719" }).returning();
  vehicleId = v!.id;
  const [d] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Harjit Singh", phone: "+14165550142", vehicleId }).returning();
  driverId = d!.id;
});
afterAll(async () => {
  await closeDb();
});

describe("vehicle documents from the owner app", () => {
  it("lists them with the upload date, and a viewer opens one with a ticket", async () => {
    const up = await vehicleDocsPOST(bearer("POST", `/api/vehicles/${vehicleId}/documents`, "admin", file({ category: "Insurance", title: "Insurance", expiresOn: "2027-06-01" })), p(vehicleId));
    expect(up.status).toBe(201);
    const list = await vehicleDocsGET(bearer("GET", `/api/vehicles/${vehicleId}/documents`, "viewer"), p(vehicleId));
    expect(list.status).toBe(200);
    const { documents } = (await list.json()) as { documents: { id: string; category: string; expiresOn: string; createdAt: string }[] };
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ category: "Insurance", expiresOn: "2027-06-01" });
    expect(Number.isNaN(Date.parse(documents[0]!.createdAt))).toBe(false);
    vehicleDocId = documents[0]!.id;

    // The app with its bearer token reads the file directly too.
    const direct = await vehicleDocGET(bearer("GET", "/x", "viewer"), p(vehicleId, vehicleDocId));
    expect(direct.status).toBe(200);

    const t = await vehicleTicketPOST(bearer("POST", "/x", "viewer"), p(vehicleId, vehicleDocId));
    expect(t.status).toBe(200);
    const { ticket } = (await t.json()) as { ticket: string };
    expect(ticket).toMatch(/^[a-f0-9]{64}$/);
    const opened = await vehicleDocGET(plain(`/api/vehicles/${vehicleId}/documents/${vehicleDocId}?ticket=${ticket}`), p(vehicleId, vehicleDocId));
    expect(opened.status).toBe(200);
    expect(opened.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await opened.arrayBuffer()).equals(PNG)).toBe(true);
  });

  it("a ticket opens only its own file, and nothing without one", async () => {
    const { ticket } = (await (await vehicleTicketPOST(bearer("POST", "/x", "admin"), p(vehicleId, vehicleDocId))).json()) as { ticket: string };
    expect((await vehicleDocGET(plain("/x"), p(vehicleId, vehicleDocId))).status).toBe(401);
    expect((await vehicleDocGET(plain("/x?ticket=nope"), p(vehicleId, vehicleDocId))).status).toBe(404);
    expect((await vehicleDocGET(plain(`/x?ticket=${"0".repeat(64)}`), p(vehicleId, vehicleDocId))).status).toBe(404);
    // Another file or another kind of document: not this ticket.
    expect((await driverDocGET(plain(`/x?ticket=${ticket}`), p(vehicleId, vehicleDocId))).status).toBe(404);
    expect((await vehicleDocGET(plain(`/x?ticket=${ticket}`), p(vehicleId, "00000000-0000-4000-8000-000000000000"))).status).toBe(404);
  });

  it("another company gets 404 for the list, the file and a ticket", async () => {
    expect((await vehicleDocsGET(bearer("GET", "/x", "other"), p(vehicleId))).status).toBe(404);
    expect((await vehicleDocGET(bearer("GET", "/x", "other"), p(vehicleId, vehicleDocId))).status).toBe(404);
    expect((await vehicleTicketPOST(bearer("POST", "/x", "other"), p(vehicleId, vehicleDocId))).status).toBe(404);
    expect((await vehicleTicketPOST(bearer("POST", "/x", "admin"), p(vehicleId, "00000000-0000-4000-8000-000000000000"))).status).toBe(404);
  });
});

describe("driver documents from the owner app", () => {
  it("a viewer opens a driver's document with a ticket; another company can't", async () => {
    const up = await driverDocsPOST(bearer("POST", `/api/drivers/${driverId}/documents`, "admin", file({ kind: "licence", expiresOn: "2026-12-20" })), p(driverId));
    expect(up.status).toBe(201);
    driverDocId = ((await up.json()) as { document: { id: string } }).document.id;
    const t = await driverTicketPOST(bearer("POST", "/x", "viewer"), p(driverId, driverDocId));
    expect(t.status).toBe(200);
    const { ticket } = (await t.json()) as { ticket: string };
    const opened = await driverDocGET(plain(`/x?ticket=${ticket}`), p(driverId, driverDocId));
    expect(opened.status).toBe(200);
    expect(opened.headers.get("content-disposition")).toMatch(/^inline/);
    expect((await driverTicketPOST(bearer("POST", "/x", "other"), p(driverId, driverDocId))).status).toBe(404);
    expect((await driverTicketPOST(bearer("POST", "/x", "admin"), p(driverId, vehicleDocId))).status).toBe(404);
  });

  it("the ticket stops working when the sign-in that asked for it ends", async () => {
    const { ticket } = (await (await driverTicketPOST(bearer("POST", "/x", "viewer"), p(driverId, driverDocId))).json()) as { ticket: string };
    const [viewer] = await getDb().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, "viewer@odt.test"));
    await getDb().delete(schema.sessions).where(eq(schema.sessions.userId, viewer!.id));
    expect((await driverDocGET(plain(`/x?ticket=${ticket}`), p(driverId, driverDocId))).status).toBe(404);
  });
});
