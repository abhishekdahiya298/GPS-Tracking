/**
 * Broker load to an outside driver, as the broker app and the driver app play it: the request
 * arrives in the driver's app, one is declined and one accepted, the driver reports through both
 * stops, a fuel receipt is refused on the broker's load, paperwork goes in, and the broker app's
 * list (filters, When), detail, packet and map points agree with the website.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { stopTime } from "@rio-gps/core/stop-time";
import { loadLook } from "../../src/lib/load-meta";
import { type LoadDetail, type LoadSummary } from "../../../mobile/src/loads/model";
import { BROKER_FILTERS, brokerChipsOf, brokerList, countBroker, inWindow, loadMapPoint, progressText, loadsWindow } from "../../../mobile/src/loads/brokerModel";
import { packetBody, packetFiles } from "../../../mobile/src/loads/packet";
import { apptClock, driverStop, type DriverLoad } from "../../../mobile/src/driver/model";
import { driverCodeSignIn, expectApiError, fileForm, fix, freeDriver, hasZoneAbbr, northOf, ownerSignIn, pdf, PNG, waitForCaptured, webSession, type AppClient } from "./helpers";

const BROKER = "demo-plan-rio-broker-admin@example.com";
const FLEET_OWNER = "demo-plan-rio-fleet-admin@example.com";
const DRIVER_PHONE = "+16475550116"; // Gurpreet Kaur: a driver of Demo · RIO Fleet, outside driver for the broker
const TAG = Date.now().toString(36).toUpperCase();
const H = 3_600_000;
const TOR = { name: "BF Toronto Terminal", address: "1 Front St W, Toronto, ON M5J 2X5, Canada", latitude: 43.6453, longitude: -79.3806 };
const WPG = { name: "BF Winnipeg DC", address: "1000 Waverley St, Winnipeg, MB R3T 0P3, Canada", latitude: 49.8228, longitude: -97.1647 };

let broker: AppClient;
let driver: Awaited<ReturnType<typeof driverCodeSignIn>>;
let accepted = "";
let declined = "";

const report = (lat: number, lon: number) => driver.api.post<{ stored: number }>("driver-app/report", { points: [fix(lat, lon)], permission: "always", locationEnabled: true, appVersion: "3.0.1", platform: "android" });
const mine = async (id: string) => (await driver.api.get<{ loads: DriverLoad[] }>("driver-app/loads")).loads.find((l) => l.id === id);

beforeAll(async () => {
  broker = await ownerSignIn(BROKER);
  // The driver's own company (Demo · RIO Fleet) has a load under way for them in the seed: finish
  // it first, or the broker's load waits its turn as "Starts later" (one phone, one load: W-7).
  await freeDriver(await ownerSignIn(FLEET_OWNER), DRIVER_PHONE);
  await freeDriver(broker, DRIVER_PHONE);
  driver = await driverCodeSignIn(DRIVER_PHONE);
});

describe("broker sends two loads to an outside driver", () => {
  it("plan: broker menu", async () => {
    const r = await broker.api.get<{ plan: { menu: string; lockedFeatures: string[] } | null; permissions?: string[] }>("plan");
    expect(r.plan?.menu).toBe("broker");
    expect(r.permissions).toContain("loads.write");
  });

  it("driver lookup says the number is on RIO", async () => {
    const r = await broker.api.get<{ onRio: boolean }>("drivers/lookup", { phone: DRIVER_PHONE });
    expect(r.onRio).toBe(true);
  });

  it("create two loads (Toronto → Winnipeg, Central time delivery)", async () => {
    const body = (ref: string) => ({
      reference: ref,
      customerName: "Broker Flows Inc",
      carrierName: "Maple Haul",
      driverName: "Gurpreet Kaur",
      driverPhone: DRIVER_PHONE,
      notes: null,
      pickup: { ...TOR, appointmentAt: new Date(Date.now() + 2 * H).toISOString(), timeZone: null, radiusM: 300 },
      delivery: { ...WPG, appointmentAt: new Date(Date.now() + 30 * H).toISOString(), timeZone: null, radiusM: 300 },
      trackingMode: "phone",
      vehicleId: null,
      sendInvite: true,
      driverConsent: true
    });
    accepted = (await broker.api.post<{ id: string }>("loads", body(`BF-${TAG}-A`))).id;
    declined = (await broker.api.post<{ id: string }>("loads", body(`BF-${TAG}-B`))).id;
    const l = await broker.api.get<LoadDetail>(`loads/${accepted}`);
    expect(l.status).toBe("invited");
  });
});

describe("driver: requests, decline, accept", () => {
  it("both loads wait as requests; their times carry the stop's zone", async () => {
    const r = await driver.api.get<{ loads?: { id: string; pickup: { appointmentAt: string | null; timeZone?: string }; delivery: { appointmentAt: string | null; timeZone?: string } }[] }>("driver-app/requests");
    const ids = (r.loads ?? []).map((l) => l.id);
    expect(ids).toContain(accepted);
    expect(ids).toContain(declined);
    const req = r.loads!.find((l) => l.id === accepted)!;
    // today.tsx: "Pickup " + stopTime(r.pickup, …)
    const pu = stopTime(req.pickup as never, req.pickup.appointmentAt!);
    const de = stopTime(req.delivery as never, req.delivery.appointmentAt!);
    expect(pu).toMatch(/E[SD]T$/);
    expect.soft(de, `request delivery time in Winnipeg's zone (got ${de})`).toMatch(/C[SD]T$/);
    // A request is not a load of the driver's yet.
    expect((await driver.api.get<{ loads: DriverLoad[] }>("driver-app/loads")).loads.some((l) => l.id === accepted && l.status !== "invited")).toBe(false);
  });

  it("decline one: the broker sees Declined", async () => {
    await driver.api.post(`driver-app/loads/${declined}`, { action: "decline" });
    expect((await broker.api.get<LoadDetail>(`loads/${declined}`)).status).toBe("declined");
    // Accepting after a decline is a conflict (E-08).
    expect((await expectApiError(driver.api.post(`driver-app/loads/${declined}`, { action: "accept" }))).status).toBe(409);
  });

  it("accept the other: tracking, an outside load", async () => {
    const r = await driver.api.post<{ loads: DriverLoad[] }>(`driver-app/loads/${accepted}`, { action: "accept" });
    const l = r.loads.find((x) => x.id === accepted)!;
    expect(l.status).toBe("tracking");
    expect(l.kind).toBe("outside");
    expect(l.from?.broker).toBe(true);
    expect(l.canAddFuelReceipt).toBe(false);
    const s = driverStop(l)!;
    expect(apptClock(s, s.appointmentAt!)).toMatch(/E[SD]T$/);
  });

  it("fuel receipt on the broker's load is refused; BOL is accepted", async () => {
    const fuel = await expectApiError(driver.api.upload(`driver-app/loads/${accepted}/paperwork`, fileForm({ itemKey: "fuel_receipt", method: "camera", capturedAt: new Date().toISOString() }, { data: PNG, name: "fuel.png", type: "image/png" })));
    expect(fuel.status).toBe(404);
    const pw = await driver.api.get<{ fuel?: unknown }>(`driver-app/loads/${accepted}/paperwork`);
    expect(pw.fuel).toBeUndefined();
    await report(northOf(TOR, 15).latitude, TOR.longitude);
    await report(TOR.latitude, TOR.longitude);
    expect((await mine(accepted))?.status).toBe("at_pickup");
    const r = await driver.api.upload<{ items: { key: string; count: number }[] }>(`driver-app/loads/${accepted}/paperwork`, fileForm({ itemKey: "pickup_bol", method: "scan", capturedAt: new Date().toISOString() }, { data: pdf("Broker BOL"), name: "bol.pdf", type: "application/pdf" }));
    expect(r.items.find((i) => i.key === "pickup_bol")?.count).toBe(1);
  });

  it("drive to Winnipeg, deliver with POD", async () => {
    await report(northOf(TOR, 8).latitude, TOR.longitude);
    expect((await mine(accepted))?.status).toBe("in_transit");
    await report(WPG.latitude, WPG.longitude);
    expect((await mine(accepted))?.status).toBe("at_delivery");
    await driver.api.upload(`driver-app/loads/${accepted}/paperwork`, fileForm({ itemKey: "delivery_pod", method: "scan", capturedAt: new Date().toISOString() }, { data: pdf("Broker POD"), name: "pod.pdf", type: "application/pdf" }));
    await driver.api.post(`driver-app/loads/${accepted}`, { action: "delivered", receivedBy: "Dock 4" });
    expect((await broker.api.get<LoadDetail>(`loads/${accepted}`)).status).toBe("delivered");
  });
});

describe("broker app: list, When, filters, detail, packet, map", () => {
  let list: LoadSummary[] = [];
  beforeAll(async () => {
    list = (await broker.api.get<{ loads: LoadSummary[] }>("loads", { filter: "all" })).loads;
  });

  it("filters and When: counts add up and agree with the website's grouping", async () => {
    // As FleetProvider: the company's zone from GET /organization.
    const tz = (await broker.api.get<{ timeZone?: string }>("organization")).timeZone ?? "America/Toronto";
    for (const when of ["today", "week", "any"] as const) {
      const window = loadsWindow(when, tz);
      const { scoped, counts } = brokerList(list, { filter: "all", q: "", window });
      expect(counts.all).toBe(scoped.length);
      for (const f of BROKER_FILTERS) expect(brokerList(list, { filter: f.key, q: "", window }).rows.length).toBe(counts[f.key]);
      if (when !== "any") expect(scoped.every((l) => inWindow(l, window))).toBe(true);
    }
    const ours = list.filter((l) => l.reference.startsWith(`BF-${TAG}`));
    expect(ours).toHaveLength(2);
    expect(brokerChipsOf(ours.find((l) => l.id === accepted)!)).toContain("done");
    // Search by reference.
    expect(brokerList(list, { filter: "all", q: `BF-${TAG}-A`, window: null }).rows.map((l) => l.id)).toEqual([accepted]);
    // Late chip = the website's Late (A45 grouping) over the open loads.
    const open = list.filter((l) => !["delivered", "cancelled", "declined"].includes(l.status));
    expect.soft(countBroker(open).late, "broker Late chip vs web Late").toBe(open.filter((l) => loadLook(l as never) === "late").length);
  });

  it("detail: progress text with the zone, events", async () => {
    const d = await broker.api.get<LoadDetail>(`loads/${accepted}`);
    expect(d.events.map((e) => e.type)).toEqual(expect.arrayContaining(["accepted", "arrived_pickup", "departed_pickup", "arrived_delivery", "delivered"]));
    const p = progressText(d, Date.now(), true);
    expect(p.text).toMatch(/C[SD]T/);
    const web = await webSession(broker.tokens.value!).get(`/loads/${accepted}`);
    expect(web.status).toBe(200);
    expect(web.text.replace(/<!-- -->/g, "").replace(/&amp;/g, "&")).toContain(stopTime(d.delivery, d.delivery.appointmentAt!, "12h"));
  });

  it("packet: the broker emails the delivery paperwork (no fuel receipts in it)", async () => {
    const pw = await broker.api.get<Parameters<typeof packetFiles>[0]>(`loads/${accepted}/paperwork`);
    expect(pw.fuelReceipts ?? []).toHaveLength(0);
    const since = Date.now();
    const to = [`broker-packet-${TAG.toLowerCase()}@example.com`];
    await broker.api.post(`loads/${accepted}/packet`, packetBody("delivery", [], to));
    const mails = await waitForCaptured((c) => c.host === "api.resend.com" && JSON.stringify(c.body.to) === JSON.stringify(to), since);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.body.attachments?.[0]?.pdf).toBe(true);
  });

  it("map points: each open load's dot is its last position, else its pickup when not started", async () => {
    const active = (await broker.api.get<{ loads: LoadSummary[] }>("loads", { filter: "active" })).loads;
    expect(active.length).toBeGreaterThan(0);
    for (const l of active) {
      const pt = loadMapPoint(l);
      if (l.lastPosition) expect(pt).toEqual([l.lastPosition.longitude, l.lastPosition.latitude]);
      else if (l.status === "invited") expect(pt).toEqual([l.pickup.longitude, l.pickup.latitude]);
      else expect(pt).toBeNull();
      if (pt && !l.lastPosition) expect(pt).not.toEqual([l.delivery.longitude, l.delivery.latitude]);
    }
  });

  it("appointment texts on the broker's cards carry the stop's zone", () => {
    for (const l of list.filter((x) => !["delivered", "cancelled", "declined"].includes(x.status))) {
      for (const s of [l.pickup, ...(l.intermediateStops ?? []), l.delivery]) if (s.appointmentAt) expect.soft(hasZoneAbbr(stopTime(s, s.appointmentAt)), `${l.reference}`).toBe(true);
    }
  });
});
