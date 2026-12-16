import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { createCustomer } from "@/lib/customers";
import { listPlans } from "@/lib/plans";
import { DriverListQuery, listDriversPage } from "@/lib/drivers";
import { driversForMap } from "@/lib/driver-app";
import { POST as invitePOST } from "@/app/api/drivers/[id]/app-invite/route";
import { POST as companySignoutPOST } from "@/app/api/drivers/[id]/app-signout/route";
import { GET as statusGET } from "@/app/api/drivers/app-status/route";
import { GET as peekGET, POST as redeemPOST } from "@/app/api/driver-app/invite/route";
import { GET as meGET } from "@/app/api/driver-app/me/route";
import { GET as loadsGET } from "@/app/api/driver-app/loads/route";
import { POST as reportPOST } from "@/app/api/driver-app/report/route";
import { POST as signoutPOST } from "@/app/api/driver-app/signout/route";
import { PUT as pushPUT } from "@/app/api/driver-app/push/route";
import { POST as askPOST } from "@/app/api/drivers/[id]/ask-location/route";
import { setPushTransportForTests, type PushMessage } from "@/lib/push";
import { setEmailTransportForTests, type EmailMessage } from "@/lib/email";
import { POST as phoneStartPOST } from "@/app/api/driver-app/phone/start/route";
import { POST as phoneVerifyPOST } from "@/app/api/driver-app/phone/verify/route";
import { POST as accountDeletePOST } from "@/app/api/driver-app/account/delete/route";

import { POST as uploadVehicleDocument } from "@/app/api/vehicles/[id]/documents/route";
import { GET as ownerServiceGET, POST as ownerServicePOST } from "@/app/api/vehicles/[id]/service-records/route";
import { DELETE as ownerServiceDELETE, GET as ownerServiceFileGET } from "@/app/api/vehicles/[id]/service-records/[recordId]/route";
import { GET as driverServiceGET, POST as driverServicePOST } from "@/app/api/driver-app/vehicles/[id]/service-records/route";
import { DELETE as driverServiceDELETE, GET as driverServiceFileGET, POST as driverServiceTicket } from "@/app/api/driver-app/vehicles/[id]/service-records/[recordId]/route";
import { DELETE as photoDELETE, GET as photoGET, POST as photoPOST } from "@/app/api/driver-app/me/photo/route";
import { GET as companyPhotoGET } from "@/app/api/drivers/[id]/photo/route";
import { GET as driverGET } from "@/app/api/drivers/[id]/route";
import { GET as listTruckAssignments } from "@/app/api/driver-app/vehicle-documents/route";
import { GET as listTruckDocuments } from "@/app/api/driver-app/vehicles/[id]/documents/route";
import { GET as viewTruckDocument, POST as ticketTruckDocument } from "@/app/api/driver-app/vehicles/[id]/documents/[docId]/route";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const meta = { ipAddress: null, userAgent: null };
let cookie = "";
let orgId = "";
let driverId = "";
let vehicleId = "";
let token = "";

const web = (method: string, path: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const app = (method: string, path: string, body?: unknown, bearer = token) =>
  new Request(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", "x-forwarded-for": "198.51.100.7" }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations restart identity cascade`);
  const plans = Object.fromEntries((await listPlans()).map((p) => [p.name, p.id]));
  const [pf] = await db.insert(schema.users).values({ email: "root@rio.test", name: "Root", isSuperAdmin: true, emailVerified: true }).returning();
  orgId = (await createCustomer(pf!.id, { name: "Phone Freight", slug: "phone-freight", timeZone: "America/Toronto", unitSystem: "imperial", planId: plans["Free Basic"], admin: { email: "first@phone.test", name: "First" } }, meta)).organizationId;
  await createUserWithMembership({ email: "owner@phone.test", name: "Owner", password: PASSWORD, organizationSlug: "phone-freight", role: "ORG_ADMIN" });
  const res = await getAuth().handler(new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "198.18.9.1" }, body: JSON.stringify({ email: "owner@phone.test", password: PASSWORD }) }));
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const [v] = await db.insert(schema.vehicles).values({ organizationId: orgId, name: "Truck 7", type: "truck", make: "International", model: "LT", modelYear: 2020, licensePlate: "DEMO 7", plateRegion: "ON", unitNumber: "7" }).returning();
  vehicleId = v!.id;
  const [d] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Priya Nair", phone: "+14165550101", vehicleId }).returning();
  driverId = d!.id;
});
afterAll(async () => {
  await closeDb();
});

describe("driver app", () => {
  it("the company makes a personal link; the app signs in with it once", async () => {
    const res = await invitePOST(web("POST", `/api/drivers/${driverId}/app-invite`, {}), params(driverId));
    expect(res.status).toBe(201);
    const { invite } = (await res.json()) as { invite: { url: string; appUrl: string } };
    expect(invite.url).toMatch(/\/driver-app\?t=/);
    const t = new URL(invite.url).searchParams.get("t")!;
    const peek = async (q: string) => (await (await peekGET(app("GET", `/api/driver-app/invite?t=${q}`, undefined, ""))).json()) as { state: string; companyName?: string };
    expect(await peek(t)).toMatchObject({ state: "ok", companyName: "Phone Freight" });
    expect((await peek("x".repeat(20))).state).toBe("unknown");
    const signIn = await redeemPOST(app("POST", "/api/driver-app/invite", { token: t, device: { platform: "ios", appVersion: "2.2.0" } }, ""));
    expect(signIn.status).toBe(201);
    const s = (await signIn.json()) as { token: string; company: { name: string } };
    expect(s.company.name).toBe("Phone Freight");
    token = s.token;
    // Single use.
    expect((await redeemPOST(app("POST", "/api/driver-app/invite", { token: t }, ""))).status).toBe(400);
    expect((await peek(t)).state).toBe("used");
    const me = (await (await meGET(app("GET", "/api/driver-app/me"))).json()) as { vehicle: { name: string } };
    expect(me.vehicle).toMatchObject({
      name: "Truck 7", type: "truck", description: "2020 International LT",
      licensePlate: "DEMO 7", plateRegion: "ON", unitNumber: "7"
    });
    const db = getDb();
    const [otherOrg] = await db.insert(schema.organizations).values({ name: "Other Freight", slug: "other-driver-freight" }).returning();
    const [foreignVehicle] = await db.insert(schema.vehicles).values({ organizationId: otherOrg!.id, name: "Other truck" }).returning();
    await db.update(schema.drivers).set({ vehicleId: foreignVehicle!.id }).where(eq(schema.drivers.id, driverId));
    try {
      const foreign = await meGET(app("GET", "/api/driver-app/me"));
      expect(foreign.status).toBe(200);
      expect(await foreign.json()).toMatchObject({ vehicle: null });
    } finally {
      await db.update(schema.drivers).set({ vehicleId }).where(eq(schema.drivers.id, driverId));
      await db.delete(schema.organizations).where(eq(schema.organizations.id, otherOrg!.id));
    }
    // A load on the driver's truck shows in the driver app; nothing else does.
    await getDb().execute(sql`insert into loads (organization_id, reference, status, tracking_mode, vehicle_id, pickup_address, pickup_lat, pickup_lon, delivery_address, delivery_lat, delivery_lon, driver_token_hash)
      values (${orgId}, 'L-7001', 'tracking', 'vehicle', ${vehicleId}, '1 Peel St', 43.7, -79.7, '2 Rue Cohen', 45.5, -73.6, 'x1'), (${orgId}, 'L-7002', 'tracking', 'phone', null, 'A', 43, -79, 'B', 44, -78, 'x2')`);
    const loads = (await (await loadsGET(app("GET", "/api/driver-app/loads"))).json()) as { loads: { reference: string }[] };
    expect(loads.loads.map((l) => l.reference)).toEqual(["L-7001"]);
  });

  it("shares carrier vehicle paperwork only with the assigned driver", async () => {
    const db = getDb();
    const [sub] = await db.select().from(schema.subscriptions).where(and(eq(schema.subscriptions.organizationId, orgId), isNull(schema.subscriptions.endedAt)));
    const carrier = (await listPlans()).find(plan => plan.name === "RIO Fleet")!;
    const [driver] = await db.select().from(schema.drivers).where(eq(schema.drivers.id, driverId));
    await db.update(schema.subscriptions).set({ planId: carrier.id, planName: carrier.name }).where(eq(schema.subscriptions.id, sub!.id));
    await db.update(schema.drivers).set({ appLink: "active" }).where(eq(schema.drivers.id, driverId));
    try {
      const form = new FormData();
      form.set("title", "Truck registration");
      form.set("category", "Registration");
      form.set("expiresOn", "2027-12-01");
      form.set("file", new Blob(["%PDF-1.4 test"], { type: "application/pdf" }), "registration.pdf");
      const upload = await uploadVehicleDocument(new Request(BASE, { method: "POST", headers: { origin: BASE, cookie }, body: form }), params(vehicleId));
      expect(upload.status).toBe(201);
      const get = () => listTruckDocuments(app("GET", "/vehicle-documents"), params(vehicleId));
      const result = await get();
      expect(result.status).toBe(200);
      const [{ id: docId }] = (await result.json()).documents;
      const [secondOrg] = await db.insert(schema.organizations).values({ name: "Other Carrier", slug: "other-paperwork-carrier" }).returning();
      await db.insert(schema.subscriptions).values({ organizationId: secondOrg!.id, planId: carrier.id, planName: carrier.name, modules: ["gps"] });
      const [secondTruck] = await db.insert(schema.vehicles).values({ organizationId: secondOrg!.id, name: "Truck 7", type: "truck" }).returning();
      const [secondLink] = await db.insert(schema.drivers).values({ name: driver!.name, phone: driver!.phone, organizationId: secondOrg!.id, vehicleId: secondTruck!.id, appLink: "pending" }).returning();
      const assignments = async () => (await (await listTruckAssignments(app("GET", "/vehicle-documents"))).json()).assignments;
      expect(await assignments()).toMatchObject([{ id: vehicleId, company: "Phone Freight", documents: [{ id: docId }] }]);
      await db.update(schema.drivers).set({ appLink: "active" }).where(eq(schema.drivers.id, secondLink!.id));
      expect(await assignments()).toEqual(expect.arrayContaining([expect.objectContaining({ id: secondTruck!.id, company: "Other Carrier" })]));
      await db.delete(schema.organizations).where(eq(schema.organizations.id, secondOrg!.id));
      const file = { params: Promise.resolve({ id: vehicleId, docId }) };
      const grant = await ticketTruckDocument(app("POST", "/vehicle-documents"), file);
      expect(grant.status).toBe(200);
      const { ticket } = await grant.json();
      const view = () => viewTruckDocument(new Request(`${BASE}/vehicle-documents?ticket=${ticket}`), file);
      expect(await (await view()).text()).toBe("%PDF-1.4 test");
      await db.update(schema.drivers).set({ vehicleId: null }).where(eq(schema.drivers.id, driverId));
      expect((await get()).status).toBe(404);
      expect((await view()).status).toBe(404);
    } finally {
      await db.update(schema.drivers).set({ vehicleId, appLink: driver!.appLink }).where(eq(schema.drivers.id, driverId));
      await db.update(schema.subscriptions).set({ planId: sub!.planId, planName: sub!.planName }).where(eq(schema.subscriptions.id, sub!.id));
    }
  });

  it("service and repair records: the driver adds from the road, the company sees costs and removes any; a driver only their own for a day", async () => {
    const db = getDb();
    const [sub] = await db.select().from(schema.subscriptions).where(and(eq(schema.subscriptions.organizationId, orgId), isNull(schema.subscriptions.endedAt)));
    const carrier = (await listPlans()).find(plan => plan.name === "RIO Fleet")!;
    const [driver] = await db.select().from(schema.drivers).where(eq(schema.drivers.id, driverId));
    await db.update(schema.subscriptions).set({ planId: carrier.id, planName: carrier.name }).where(eq(schema.subscriptions.id, sub!.id));
    await db.update(schema.drivers).set({ appLink: "active" }).where(eq(schema.drivers.id, driverId));
    type Rec = { id: string; title: string; costCents: number | null; hasFile: boolean; addedBy: { kind: string; name: string | null }; canDelete?: boolean; mine?: boolean };
    const form = (fields: Record<string, string>, file = true) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(fields)) f.set(k, v);
      if (file) f.set("file", new Blob(["%PDF-1.4 invoice"], { type: "application/pdf" }), "invoice.pdf");
      return f;
    };
    const asDriver = (method: string, body?: FormData) => new Request(`${BASE}/x`, { method, headers: { authorization: `Bearer ${token}`, "x-forwarded-for": "198.51.100.7" }, body });
    const asOwner = (method: string, body?: FormData) => new Request(`${BASE}/x`, { method, headers: { origin: BASE, cookie }, body });
    const rec = (recordId: string) => ({ params: Promise.resolve({ id: vehicleId, recordId }) });
    try {
      // The driver adds a repair with its receipt.
      const added = await driverServicePOST(asDriver("POST", form({ kind: "repair", title: "Brake chamber replaced", servicedOn: "2026-12-10", cost: "1,240.50", vendor: "401 Truck Repair", odometerKm: "412300" })), params(vehicleId));
      expect(added.status).toBe(201);
      const mine = ((await added.json()) as { records: Rec[]; totals: Record<string, number> });
      expect(mine.records).toMatchObject([{ title: "Brake chamber replaced", costCents: 124050, hasFile: true, addedBy: { kind: "driver", name: "Priya Nair" }, canDelete: true, mine: true }]);
      expect(mine.totals).toEqual({ CAD: 124050 });
      // Plain refusals: a wrong amount, a wrong date, a file that is not a photo or PDF.
      expect((await driverServicePOST(asDriver("POST", form({ title: "Oil", servicedOn: "2026-12-10", cost: "abc" }, false)), params(vehicleId))).status).toBe(400);
      expect((await driverServicePOST(asDriver("POST", form({ title: "Oil", servicedOn: "2026-02-30" }, false)), params(vehicleId))).status).toBe(400);
      const bad = form({ title: "Oil", servicedOn: "2026-12-10" }, false);
      bad.set("file", new Blob(["hello"], { type: "text/plain" }), "x.txt");
      expect((await driverServicePOST(asDriver("POST", bad), params(vehicleId))).status).toBe(400);
      // The company adds one without a file, sees both with the total, and opens the driver's receipt.
      expect((await ownerServicePOST(asOwner("POST", form({ kind: "service", title: "Oil change", servicedOn: "2026-12-01", cost: "380", currency: "CAD" }, false)), params(vehicleId))).status).toBe(201);
      const all = (await (await ownerServiceGET(asOwner("GET"), params(vehicleId))).json()) as { records: Rec[]; totals: Record<string, number> };
      expect(all.records.map((r) => r.title)).toEqual(["Brake chamber replaced", "Oil change"]);
      expect(all.totals).toEqual({ CAD: 162050 });
      const [byDriver, byTeam] = all.records as [Rec, Rec];
      expect(await (await ownerServiceFileGET(asOwner("GET"), rec(byDriver.id))).text()).toBe("%PDF-1.4 invoice");
      expect((await ownerServiceFileGET(asOwner("GET"), rec(byTeam.id))).status).toBe(404);
      // The driver opens their receipt with a ticket, sees the company's record but can't remove it.
      const { ticket } = (await (await driverServiceTicket(asDriver("POST"), rec(byDriver.id))).json()) as { ticket: string };
      expect(await (await driverServiceFileGET(new Request(`${BASE}/x?ticket=${ticket}`), rec(byDriver.id))).text()).toBe("%PDF-1.4 invoice");
      const seen = (await (await driverServiceGET(asDriver("GET"), params(vehicleId))).json()) as { records: Rec[] };
      expect(seen.records.find((r) => r.id === byTeam.id)).toMatchObject({ canDelete: false, mine: false });
      expect((await driverServiceDELETE(asDriver("DELETE"), rec(byTeam.id))).status).toBe(400);
      // After a day the driver's own record is the company's history.
      await db.update(schema.vehicleServiceRecords).set({ createdAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(schema.vehicleServiceRecords.id, byDriver.id));
      expect((await driverServiceDELETE(asDriver("DELETE"), rec(byDriver.id))).status).toBe(400);
      await db.update(schema.vehicleServiceRecords).set({ createdAt: new Date() }).where(eq(schema.vehicleServiceRecords.id, byDriver.id));
      expect((await driverServiceDELETE(asDriver("DELETE"), rec(byDriver.id))).status).toBe(200);
      // The company removes any record.
      expect((await ownerServiceDELETE(asOwner("DELETE"), rec(byTeam.id))).status).toBe(200);
      expect(((await (await ownerServiceGET(asOwner("GET"), params(vehicleId))).json()) as { records: Rec[] }).records).toEqual([]);
      // Not this driver's truck any more: nothing to see or add.
      await db.update(schema.drivers).set({ vehicleId: null }).where(eq(schema.drivers.id, driverId));
      expect((await driverServiceGET(asDriver("GET"), params(vehicleId))).status).toBe(404);
      expect((await driverServicePOST(asDriver("POST", form({ title: "Tire", servicedOn: "2026-12-10" }, false)), params(vehicleId))).status).toBe(404);
    } finally {
      await db.update(schema.drivers).set({ vehicleId, appLink: driver!.appLink }).where(eq(schema.drivers.id, driverId));
      await db.update(schema.subscriptions).set({ planId: sub!.planId, planName: sub!.planName }).where(eq(schema.subscriptions.id, sub!.id));
    }
  });

  it("the driver sets their picture; their company sees it, another company does not; the driver removes it", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
    const send = (bytes: Uint8Array<ArrayBuffer>, type: string) => {
      const f = new FormData();
      f.set("file", new Blob([bytes], { type }), "me");
      return photoPOST(new Request(`${BASE}/x`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-forwarded-for": "198.51.100.7" }, body: f }));
    };
    expect((await photoGET(app("GET", "/api/driver-app/me/photo"))).status).toBe(404);
    expect((await send(new TextEncoder().encode("%PDF-1.4 not a photo") as Uint8Array<ArrayBuffer>, "application/pdf")).status).toBe(400);
    const set = await send(png as Uint8Array<ArrayBuffer>, "image/png");
    expect(set.status).toBe(201);
    const me = (await set.json()) as { driver: { photoVersion: number | null } };
    expect(me.driver.photoVersion).toBeGreaterThan(0);
    const own = await photoGET(app("GET", "/api/driver-app/me/photo"));
    expect(own.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(png);
    // The company: on the driver row, and the file itself.
    const row = (await (await driverGET(web("GET", `/api/drivers/${driverId}`), params(driverId))).json()) as { driver: { photoVersion: number | null } };
    expect(row.driver.photoVersion).toBe(me.driver.photoVersion);
    expect((await companyPhotoGET(web("GET", `/api/drivers/${driverId}/photo`), params(driverId))).status).toBe(200);
    // Someone else's driver id, or no sign-in: nothing.
    expect((await companyPhotoGET(web("GET", "/x"), params("00000000-0000-4000-8000-000000000000"))).status).toBe(404);
    expect((await companyPhotoGET(new Request(`${BASE}/x`), params(driverId))).status).toBe(401);
    // Replacing keeps one file; removing clears it for the company too.
    expect((await send(png as Uint8Array<ArrayBuffer>, "image/png")).status).toBe(201);
    expect((await photoDELETE(app("DELETE", "/api/driver-app/me/photo"))).status).toBe(200);
    expect((await companyPhotoGET(web("GET", "/x"), params(driverId))).status).toBe(404);
  });

  it("vehicle paperwork accepts iPhone photos (HEIC/HEIF) like the file picker says, and refuses other files plainly", async () => {
    const db = getDb();
    const [sub] = await db.select().from(schema.subscriptions).where(and(eq(schema.subscriptions.organizationId, orgId), isNull(schema.subscriptions.endedAt)));
    const carrier = (await listPlans()).find(plan => plan.name === "RIO Fleet")!;
    await db.update(schema.subscriptions).set({ planId: carrier.id, planName: carrier.name }).where(eq(schema.subscriptions.id, sub!.id));
    const send = (name: string, bytes: Uint8Array<ArrayBuffer>, type: string) => {
      const form = new FormData();
      form.set("title", name);
      form.set("category", "Inspection");
      form.set("file", new Blob([bytes], { type }), name);
      return uploadVehicleDocument(new Request(BASE, { method: "POST", headers: { origin: BASE, cookie }, body: form }), params(vehicleId));
    };
    try {
      const heic = new Uint8Array([0, 0, 0, 0x18, ...Buffer.from("ftypheic"), 0, 0, 0, 0, ...Buffer.from("mif1heic")]);
      const ok = await send("inspection.heic", heic, "image/heic");
      expect(ok.status).toBe(201);
      expect((await ok.json()).documents.some((d: { contentType: string }) => d.contentType === "image/heic")).toBe(true);
      const heif = new Uint8Array([0, 0, 0, 0x18, ...Buffer.from("ftypmif1"), 0, 0, 0, 0, ...Buffer.from("mif1heic")]);
      expect((await send("inspection.heif", heif, "image/heif")).status).toBe(201);
      const gif = await send("x.gif", new Uint8Array([...Buffer.from("GIF89a....")]), "image/gif");
      expect(gif.status).toBe(400);
      expect((await gif.json()).error.message).toBe("Choose a PDF or a photo (JPG, PNG, WebP or HEIC).");
    } finally {
      await db.update(schema.subscriptions).set({ planId: sub!.planId, planName: sub!.planName }).where(eq(schema.subscriptions.id, sub!.id));
    }
  });

  it("phone points go through the tracker pipeline; the phone stands for a truck without a tracker", async () => {
    const t0 = Date.now() - 60_000;
    const res = await reportPOST(
      app("POST", "/api/driver-app/report", {
        points: [
          { latitude: 43.7, longitude: -79.7, speedKph: 80, recordedAt: new Date(t0).toISOString(), accuracyM: 8 },
          { latitude: 43.71, longitude: -79.69, speedKph: 82, recordedAt: new Date(t0 + 30_000).toISOString(), accuracyM: 6 },
          { latitude: 43.0, longitude: -79.0, recordedAt: new Date(t0 + 40_000).toISOString(), accuracyM: 1500 }
        ],
        battery: { pct: 64, charging: false },
        permission: "always",
        locationEnabled: true
      })
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { stored: number }).stored).toBe(2); // the 1.5 km guess is dropped
    const db = getDb();
    const [drv] = await db.select({ dev: schema.drivers.phoneDeviceId }).from(schema.drivers).where(eq(schema.drivers.id, driverId));
    const [dev] = await db.select().from(schema.gpsDevices).where(eq(schema.gpsDevices.id, drv!.dev!));
    expect(dev).toMatchObject({ kind: "phone", organizationId: orgId });
    const [cur] = await db.select().from(schema.currentLocations).where(eq(schema.currentLocations.deviceId, dev!.id));
    expect(cur!.latitude).toBeCloseTo(43.71);
    const [asg] = await db.select().from(schema.deviceAssignments).where(and(eq(schema.deviceAssignments.deviceId, dev!.id), isNull(schema.deviceAssignments.unassignedAt)));
    expect(asg!.vehicleId).toBe(vehicleId);
    // Phones are not trackers: not on the plan's tracker count.
    const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from gps_devices where organization_id = ${orgId} and kind = 'tracker'`)) as unknown as [{ n: number }];
    expect(n).toBe(0);
    const st = (await (await statusGET(web("GET", "/api/drivers/app-status"))).json()) as { drivers: { driverId: string; state: string; batteryPct: number }[] };
    expect(st.drivers.find((d) => d.driverId === driverId)).toMatchObject({ state: "sharing", batteryPct: 64 });
    // Drivers page: "Sharing" filter and the row's battery; live map: the driver is on the truck's phone.
    const page = await listDriversPage(orgId, DriverListQuery.parse({ state: "sharing" }));
    expect(page.counts).toMatchObject({ sharing: 1, no_app: 0 });
    expect(page.items[0]!.app).toMatchObject({ state: "sharing", batteryPct: 64 });
    const [onMap] = await driversForMap(orgId);
    expect(onMap).toMatchObject({ id: driverId, source: "phone", vehicle: { id: vehicleId } });
    // The map knows where the driver is (for "nearest driver" and distances).
    expect(onMap!.position?.latitude).toBeCloseTo(43.71);
    // One driver by id (the profile page), and the "No load" filter: L-7001 on the driver's truck counts as their load.
    const one = await listDriversPage(orgId, DriverListQuery.parse({ state: "all" }), { id: driverId });
    expect(one.items.map((d) => d.id)).toEqual([driverId]);
    const noLoad = await listDriversPage(orgId, DriverListQuery.parse({ state: "no_load" }));
    expect(noLoad.counts.no_load).toBe(0);
    expect(noLoad.items.some((d) => d.id === driverId)).toBe(false);
    // Active drivers are the default view.
    expect(DriverListQuery.parse({}).state).toBe("active");
    // Trip history by driver: their phone covers time without a truck; another org sees nothing.
    const { driverSegments } = await import("@/lib/locations");
    const segs = await driverSegments(orgId, driverId, new Date(Date.now() - 86_400_000), new Date());
    expect(segs.length).toBeGreaterThan(0);
    expect(segs.every((x) => x.to > x.from)).toBe(true);
    expect(await driverSegments("00000000-0000-4000-8000-000000000000", driverId, new Date(Date.now() - 86_400_000), new Date())).toEqual([]);
  });

  it("the company can ask the driver to turn location on, once every 15 minutes", async () => {
    const sentMsgs: PushMessage[] = [];
    setPushTransportForTests(async (m) => (sentMsgs.push(...m), m.map(() => ({ ok: true }))));
    // No push address yet: the company is told to call.
    expect((await askPOST(web("POST", `/api/drivers/${driverId}/ask-location`, {}), params(driverId))).status).toBe(400);
    expect((await pushPUT(app("PUT", "/api/driver-app/push", { token: "ExponentPushToken[abc123def456]" }))).status).toBe(204);
    const res = await askPOST(web("POST", `/api/drivers/${driverId}/ask-location`, { message: "Turn it on for L-2041" }), params(driverId));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { sent: number }).sent).toBe(1);
    expect(sentMsgs[0]).toMatchObject({ to: "ExponentPushToken[abc123def456]", body: "Turn it on for L-2041", data: { type: "location_request" } });
    expect((await askPOST(web("POST", `/api/drivers/${driverId}/ask-location`, {}), params(driverId))).status).toBe(429);
    const me = (await (await meGET(app("GET", "/api/driver-app/me"))).json()) as { locationRequest: { from: string } | null };
    expect(me.locationRequest?.from).toBe("Owner");
    const st = (await (await statusGET(web("GET", "/api/drivers/app-status"))).json()) as { drivers: { driverId: string; canNotify: boolean; locationAskedAt: string | null }[] };
    expect(st.drivers.find((d) => d.driverId === driverId)).toMatchObject({ canNotify: true });
    setPushTransportForTests(null);
  });

  it("location off shows as location off", async () => {
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "off", battery: { pct: 40 } }));
    const st = (await (await statusGET(web("GET", "/api/drivers/app-status"))).json()) as { drivers: { driverId: string; state: string }[] };
    expect(st.drivers.find((d) => d.driverId === driverId)!.state).toBe("location_off");
  });

  it("on a phone load, location off and a low battery alert the company once each", async () => {
    const db = getDb();
    const [l] = await db
      .insert(schema.loads)
      .values({ organizationId: orgId, reference: "PH-1", trackingMode: "phone", status: "in_transit", driverPhone: "+14165550101", acceptedAt: new Date(), pickupAddress: "Toronto", pickupLat: 43.65, pickupLon: -79.38, deliveryAddress: "Ottawa", deliveryLat: 45.42, deliveryLon: -75.69, driverTokenHash: "x".repeat(64) })
      .returning();
    const alerts = async () => (await db.select({ type: schema.alertEvents.type, details: schema.alertEvents.details }).from(schema.alertEvents).where(eq(schema.alertEvents.organizationId, orgId))).filter((a) => (a.details as { loadId?: string })?.loadId === l!.id);
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "always", locationEnabled: true, battery: { pct: 80, charging: false } }));
    expect(await alerts()).toEqual([]);
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "off", battery: { pct: 79 } }));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "off", battery: { pct: 78 } }));
    expect((await alerts()).map((a) => a.type)).toEqual(["load_location_off"]);
    expect((await alerts())[0]!.details).toMatchObject({ reference: "PH-1", driverName: "Priya Nair" });
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "always", battery: { pct: 12, charging: false } }));
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "always", battery: { pct: 11, charging: false } }));
    expect((await alerts()).map((a) => a.type).sort()).toEqual(["load_location_off", "load_low_battery"]);
    await db.update(schema.loads).set({ status: "delivered", endedAt: new Date() }).where(eq(schema.loads.id, l!.id));
  });

  it("signing out stops sharing; the company can sign a driver out too", async () => {
    expect((await signoutPOST(app("POST", "/api/driver-app/signout"))).status).toBe(204);
    expect((await meGET(app("GET", "/api/driver-app/me"))).status).toBe(401);
    const st = (await (await statusGET(web("GET", "/api/drivers/app-status"))).json()) as { drivers: { driverId: string; state: string }[] };
    expect(st.drivers.find((d) => d.driverId === driverId)!.state).toBe("signed_out");
    // New link, new sign-in, then the company signs them out.
    const { invite } = (await (await invitePOST(web("POST", `/api/drivers/${driverId}/app-invite`, {}), params(driverId))).json()) as { invite: { url: string } };
    token = ((await (await redeemPOST(app("POST", "/api/driver-app/invite", { token: new URL(invite.url).searchParams.get("t") }, ""))).json()) as { token: string }).token;
    expect((await meGET(app("GET", "/api/driver-app/me"))).status).toBe(200);
    const pushed: PushMessage[] = [];
    setPushTransportForTests(async (m) => (pushed.push(...m), m.map(() => ({ ok: true }))));
    await pushPUT(app("PUT", "/api/driver-app/push", { token: "ExponentPushToken[zzz999yyy888]" }));
    const out = await companySignoutPOST(web("POST", `/api/drivers/${driverId}/app-signout`), params(driverId));
    expect(pushed.map((p) => p.data.type)).toEqual(["driver_signed_out"]);
    setPushTransportForTests(null);
    expect(((await out.json()) as { signedOut: number }).signedOut).toBe(1);
    expect((await reportPOST(app("POST", "/api/driver-app/report", { points: [] }))).status).toBe(401);
  });
});

describe("phone sign-in without texts", () => {
  it("emails the code to the driver's address and signs in with it", async () => {
    const db = getDb();
    const [d] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Mail Driver", phone: "+14165557177", email: "mail.driver@phone.test" }).returning();
    await db.execute(sql`truncate phone_codes`);
    const mails: EmailMessage[] = [];
    setEmailTransportForTests(async (m) => {
      mails.push(m);
    });
    try {
      const start = await phoneStartPOST(app("POST", "/api/driver-app/phone/start", { phone: "(416) 555-7177" }, ""));
      expect(start.status).toBe(202);
      const sent = (await start.json()) as { sentTo: string | null; channel: string | null };
      expect(sent.channel).toBe("email");
      expect(sent.sentTo).toMatch(/@phone\.test$/);
      expect(mails).toHaveLength(1);
      const code = /\b(\d{6})\b/.exec(`${mails[0]!.subject} ${mails[0]!.text ?? ""} ${mails[0]!.html ?? ""}`)?.[1];
      expect(code).toBeTruthy();
      const ok = await phoneVerifyPOST(app("POST", "/api/driver-app/phone/verify", { phone: "(416) 555-7177", code, device: { platform: "ios" } }, ""));
      expect(ok.status).toBe(201);
      const s = (await ok.json()) as { token: string; driver: { id: string } };
      expect(s.driver.id).toBe(d!.id);
      // a new number can't sign up until texts work (test numbers aside); nothing is sent
      expect((await phoneStartPOST(app("POST", "/api/driver-app/phone/start", { phone: "(416) 555-7999" }, ""))).status).toBe(400);
      expect(mails).toHaveLength(1);
      // a driver with no email gets told to ask the company
      await db.insert(schema.drivers).values({ organizationId: orgId, name: "No Mail", phone: "+14165557178" });
      expect((await phoneStartPOST(app("POST", "/api/driver-app/phone/start", { phone: "(416) 555-7178" }, ""))).status).toBe(400);
    } finally {
      setEmailTransportForTests(null);
    }
  });
});

describe("driver deletes their account in the app", () => {
  it("needs DELETE typed; then every company stops seeing the phone and sign-ins end", async () => {
    const db = getDb();
    const [d] = await db.insert(schema.drivers).values({ organizationId: orgId, name: "Gone Driver", phone: "+14165557300", appLink: "active" }).returning();
    const { invite } = (await (await invitePOST(web("POST", `/api/drivers/${d!.id}/app-invite`, {}), params(d!.id))).json()) as { invite: { url: string } };
    const t = ((await (await redeemPOST(app("POST", "/api/driver-app/invite", { token: new URL(invite.url).searchParams.get("t") }, ""))).json()) as { token: string }).token;
    await reportPOST(app("POST", "/api/driver-app/report", { points: [], permission: "always", battery: { pct: 50 } }, t));
    expect((await accountDeletePOST(app("POST", "/api/driver-app/account/delete", { confirm: "yes" }, t))).status).toBe(400);
    const res = await accountDeletePOST(app("POST", "/api/driver-app/account/delete", { confirm: "DELETE" }, t));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: true, companiesLeft: 1 });
    // The company keeps its record of the driver, but the app link is gone and the phone is off its map.
    const [row] = await db.select({ appLink: schema.drivers.appLink }).from(schema.drivers).where(eq(schema.drivers.id, d!.id));
    expect(row!.appLink).toBe("left");
    expect(await db.select().from(schema.driverAppStatus).where(eq(schema.driverAppStatus.driverId, d!.id))).toHaveLength(0);
    // The sign-in no longer works.
    expect((await meGET(app("GET", "/api/driver-app/me", undefined, t))).status).toBe(401);
    expect((await reportPOST(app("POST", "/api/driver-app/report", { points: [] }, t))).status).toBe(401);
  });
});
