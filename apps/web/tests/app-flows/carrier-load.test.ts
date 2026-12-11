/**
 * Carrier load, start to finish, as the two apps play it: the owner app creates a load with two
 * pickups and two deliveries for a driver of its own; the driver app signs in, chooses Today's
 * load, reports positions through every stop, sends paperwork and a fuel receipt; the owner edits
 * the load under way, previews and emails the packet, opens files and reads alerts. Every text the
 * app shows for the load (appointments, ETAs, late/missed) is made with the app's own functions and
 * compared with the server's answer and the website's page.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { appointmentStatus } from "@rio-gps/core/appointments";
import { reachedExtraStops } from "@rio-gps/core/loads";
import { stopTime, stopZone } from "@rio-gps/core/stop-time";
import { packetBody, packetCounts, packetFiles, packetOptions, packetQuery } from "../../../mobile/src/loads/packet";
import { draftsFrom, stopsPayload } from "../../../mobile/src/loads/stops";
import { apptWhen, etaText, isLoadLate, loadAppointment, loadState, missedText, type LoadDetail, type LoadSummary, type DriverItem } from "../../../mobile/src/loads/model";
import { apptClock, arrivalLine, currentLoad, driverAppointment, driverStop, loadPill, todayLoads, type DriverLoad } from "../../../mobile/src/driver/model";
import { alertTitle, type AlertsResponse } from "../../../mobile/src/alerts/model";
import { appClient, BASE, captured, driverCodeSignIn, expectApiError, fileForm, freeDriver, fix, hasZoneAbbr, northOf, ownerSignIn, pdf, PNG, waitForCaptured, webSession, type AppClient } from "./helpers";

const OWNER = "demo-plan-rio-fleet-admin@example.com";
const DRIVER_PHONE = "+19055550115"; // Harjit Singh, Demo · RIO Fleet
const REF = `AF-${Date.now().toString(36).toUpperCase()}`;
const H = 3_600_000;

const P1 = { name: "AF Mississauga DC", address: "6300 Kennedy Rd, Mississauga, ON L5T 2Z1, Canada", latitude: 43.6406, longitude: -79.6773 };
const P2 = { name: "AF Brampton Yard", address: "8 Wilkinson Rd, Brampton, ON L6T 4V1, Canada", latitude: 43.7365, longitude: -79.7062 };
const D1 = { name: "AF Hamilton Foods", address: "1 Barton St E, Hamilton, ON L8L 2W9, Canada", latitude: 43.2635, longitude: -79.8575 };
const D2 = { name: "AF Chicago Receiving", address: "3500 S Kedzie Ave, Chicago, IL 60632, USA", latitude: 41.81, longitude: -87.68 };
const DX = { name: "AF Oakville Cross-dock", address: "2000 Speers Rd, Oakville, ON L6L 2X8, Canada", latitude: 43.4338, longitude: -79.7062 };

let owner: AppClient;
let driver: Awaited<ReturnType<typeof driverCodeSignIn>>;
let loadId = "";
let driverRow: DriverItem;
const appt = { p1: new Date(Date.now() - 1 * H), p2: new Date(Date.now() + 2 * H), d1: new Date(Date.now() + 4 * H), d2: new Date(Date.now() + 28 * H) };

const ownerLoad = () => owner.api.get<LoadDetail & { appointment?: unknown }>(`loads/${loadId}`);
const myLoads = () => driver.api.get<{ loads: (DriverLoad & { appointment?: unknown })[] }>("driver-app/loads").then((r) => r.loads);
const myLoad = async () => (await myLoads()).find((l) => l.id === loadId)!;
const report = (points: ReturnType<typeof fix>[], extra: Record<string, unknown> = {}) =>
  driver.api.post<{ stored: number }>("driver-app/report", { points, battery: { pct: 80, charging: false }, permission: "always", locationEnabled: true, appVersion: "3.0.1", platform: "ios", ...extra });

/** Every place the app shows a stop time must carry that stop's zone, and agree with the server and the web. */
async function crossCheck(step: string) {
  const now = Date.now();
  const o = await ownerLoad();
  const d = await myLoad();
  // Owner app: appointment and ETA lines carry the stop's zone abbreviation.
  for (const s of [o.pickup, ...(o.intermediateStops ?? []), o.delivery]) {
    if (!s.appointmentAt) continue;
    const line = apptWhen("Appt", s, s.appointmentAt, "America/Toronto", now).split("\n")[0]!;
    expect.soft(hasZoneAbbr(line), `${step}: owner appt line has a zone: ${line}`).toBe(true);
    expect.soft(line).toContain(stopTime({ timeZone: stopZone(s) }, s.appointmentAt, "12h", false, now));
  }
  const eta = etaText(o, undefined, now);
  if (eta) expect.soft(hasZoneAbbr(eta.replace(/ · \d.*ago$/, "")) || /ago$/.test(eta), `${step}: owner ETA text has a zone: ${eta}`).toBe(true);
  // Driver app: appointment line for its next stop.
  const stop = driverStop(d);
  const line = arrivalLine(d, stop, now);
  if (stop?.appointmentAt) expect.soft(line?.text, `${step}: driver arrival line`).toContain(apptClock(stop, stop.appointmentAt, now));
  // Late / missed: the owner app, the driver app and the server agree.
  const ownerAppt = loadAppointment(o, now);
  const driverAppt = driverAppointment(d, now);
  expect.soft(ownerAppt?.state ?? null, `${step}: owner app vs server appointment state`).toBe((o.appointment as { state?: string } | null | undefined)?.state ?? null);
  expect.soft(driverAppt?.state ?? null, `${step}: driver app vs server appointment state`).toBe((d.appointment as { state?: string } | null | undefined)?.state ?? null);
  expect.soft(driverAppt?.state ?? null, `${step}: driver app vs owner app`).toBe(ownerAppt?.state ?? null);
  expect.soft(isLoadLate(o, now), `${step}: late in owner app = late pill in driver app`).toBe(loadPill(d, true, now).meaning === "late");
  return { o, d };
}

beforeAll(async () => {
  owner = await ownerSignIn(OWNER);
  // The seed's load under way for this driver would make the flow's load "Starts later" (W-7).
  await freeDriver(owner, DRIVER_PHONE);
  driver = await driverCodeSignIn(DRIVER_PHONE);
});

describe("driver sign-in", () => {
  it("code sign-in returns a session for the company's driver", () => {
    expect(driver.start.channel).toBe("test");
    expect(driver.session.driver.phone).toBe(DRIVER_PHONE);
    expect(driver.session.company.name).toBe("Demo · RIO Fleet");
  });

  it("me: driver, company, link, account", async () => {
    const me = await driver.api.get<{ driver: { id: string; phone: string }; company: { name: string }; link?: string; account?: { hasPassword: boolean } }>("driver-app/me");
    expect(me.driver.phone).toBe(DRIVER_PHONE);
    expect(me.company.name).toBe("Demo · RIO Fleet");
    expect(me.account).toBeDefined();
  });

  it("password set, sign out, password sign-in (phone and wrong password)", async () => {
    const set = await driver.api.post<{ hasPassword: boolean }>("driver-app/password", { password: "AppFlows#2026x" });
    expect(set.hasPassword).toBe(true);
    const old = driver.tokens.value;
    await driver.api.post("driver-app/signout");
    const after = appClient(old);
    expect((await expectApiError(after.api.get("driver-app/me"))).status).toBe(401);
    const wrong = await expectApiError(appClient().api.send("driver-app/password/signin", { method: "POST", anonymous: true, body: { login: DRIVER_PHONE, password: "nope-nope-1", device: { platform: "ios", appVersion: "3.0.1" } } }));
    expect([400, 401]).toContain(wrong.status);
    const ok = await appClient().api.send<{ token: string }>("driver-app/password/signin", { method: "POST", anonymous: true, body: { login: DRIVER_PHONE, password: "AppFlows#2026x", device: { platform: "ios", appVersion: "3.0.1" } } });
    await driver.tokens.set(ok.data.token);
    const me = await driver.api.get<{ account?: { hasPassword: boolean } }>("driver-app/me");
    expect(me.account?.hasPassword).toBe(true);
  });

  it("push token register and clear", async () => {
    await driver.api.send("driver-app/push", { method: "PUT", body: { token: "ExponentPushToken[appflows-0000000001]" } });
    const bad = await expectApiError(driver.api.send("driver-app/push", { method: "PUT", body: { token: "not-a-token" } }));
    expect(bad.status).toBe(400);
  });
});

describe("owner creates a load with 2 pickups and 2 deliveries", () => {
  it("drivers list has the driver with the app", async () => {
    const r = await owner.api.get<{ items: DriverItem[]; total: number }>("drivers", { pageSize: 100, page: 1, state: "active" });
    driverRow = r.items.find((d) => d.phone === DRIVER_PHONE)!;
    expect(driverRow).toBeTruthy();
    expect(r.total).toBeGreaterThanOrEqual(r.items.length);
    const single = await owner.api.get<{ driver: DriverItem }>(`drivers/${driverRow.id}`);
    expect(single.driver.id).toBe(driverRow.id);
  });

  it("create", async () => {
    const stop = (p: typeof P1, at: Date) => ({ ...p, appointmentAt: at.toISOString(), timeZone: null });
    const created = await owner.api.post<{ id: string; hasApp?: boolean }>("loads", {
      reference: REF,
      customerName: "App Flows Co",
      pickupNumber: "PU-1",
      deliveryNumber: "DL-2",
      carrierName: null,
      driverName: driverRow.name,
      driverPhone: DRIVER_PHONE,
      notes: "app-flows test load",
      intermediateStops: [
        { ...stop(P2, appt.p2), kind: "pickup", number: "PU-2", radiusM: 300 },
        { ...stop(D1, appt.d1), kind: "delivery", number: "DL-1", radiusM: 300 }
      ],
      pickup: { ...stop(P1, appt.p1), radiusM: 300 },
      delivery: { ...stop(D2, appt.d2), radiusM: 300 },
      trackingMode: "phone",
      vehicleId: null,
      sendInvite: true,
      driverConsent: true
    });
    loadId = created.id;
    expect(loadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.hasApp).toBe(true);
  });

  it("loads list and detail", async () => {
    const list = await owner.api.get<{ loads: LoadSummary[] }>("loads", { filter: "active" });
    const row = list.loads.find((l) => l.id === loadId)!;
    expect(row.reference).toBe(REF);
    expect(row.intermediateStops).toHaveLength(2);
    const d = await ownerLoad();
    expect(d.intermediateStops?.map((s) => s.kind)).toEqual(["pickup", "delivery"]);
    expect(d.delivery.timeZone ?? stopZone(d.delivery)).toBe("America/Chicago");
    expect(Array.isArray(d.events)).toBe(true);
  });
});

describe("driver: Today, the load, every stop", () => {
  it("the load is in the driver's list and is Today's current load (own company: no accept needed)", async () => {
    const loads = await myLoads();
    const l = loads.find((x) => x.id === loadId)!;
    expect(l, "new load reaches the app").toBeTruthy();
    expect(l.kind).toBe("own");
    expect(l.byPhone).toBe(true);
    expect(["tracking", "invited"]).toContain(l.status);
    const today = todayLoads(loads);
    expect([today.now?.id, ...today.upNext.map((u) => u.id)]).toContain(loadId);
    expect(currentLoad(loads)).not.toBeNull();
    await crossCheck("before pickup");
  });

  it("before the phone's first report: owner app and driver app agree on the load's signal", async () => {
    const o = await ownerLoad();
    const d = await myLoad();
    // The owner sees "Location off" (stale) while the driver's own app shows the load as live.
    expect.soft(o.stale, "owner stale vs driver stale before the first report").toBe(Boolean(d.stale));
  });

  it("the first pickup's appointment passed unreached: missed in both apps and on the server", async () => {
    await report([fix(northOf(P1, 40).latitude, P1.longitude, { speedKph: 90 })]);
    const { o, d } = await crossCheck("missed first pickup");
    expect.soft(loadAppointment(o)?.state).toBe("missed");
    expect.soft(loadState(o).label).toBe("Late");
    expect.soft(missedText(o)).toMatch(/^Missed .* appt/);
    expect.soft(loadPill(d, true).meaning).toBe("late");
  });

  it("start (accept) is a no-op for the company's own load; decline is refused once accepted", async () => {
    const r = await driver.api.post<{ loads: DriverLoad[] }>(`driver-app/loads/${loadId}`, { action: "accept" });
    expect(r.loads.find((l) => l.id === loadId)?.status).toBe("tracking");
    const e = await expectApiError(driver.api.post(`driver-app/loads/${loadId}`, { action: "decline" }));
    // Answering a load that's already answered is a conflict (E-08), with a plain message.
    expect(e.status).toBe(409);
  });

  it("drive to and arrive at the first pickup", async () => {
    await report([fix(northOf(P1, 20).latitude, P1.longitude, { speedKph: 80 })]);
    await report([fix(P1.latitude, P1.longitude, { speedKph: 3 })]);
    const l = await myLoad();
    expect(l.status).toBe("at_pickup");
    expect(l.stopIndex).toBe(0);
    await crossCheck("at pickup 1");
  });

  it("paperwork at pickup 1: BOL (PDF), seal photo (PNG)", async () => {
    const pw0 = await driver.api.get<{ items: { key: string; count: number; missing: boolean }[]; missing: number; fuel?: unknown }>(`driver-app/loads/${loadId}/paperwork`);
    expect(pw0.items.map((i) => i.key)).toContain("pickup_bol");
    const up = (itemKey: string, data: Buffer, name: string, type: string) =>
      driver.api.upload<{ items: { key: string; count: number }[] }>(`driver-app/loads/${loadId}/paperwork`, fileForm({ itemKey, method: "scan", lat: String(P1.latitude), lon: String(P1.longitude), capturedAt: new Date().toISOString() }, { data, name, type }));
    const a = await up("pickup_bol", pdf("BOL"), "bol.pdf", "application/pdf");
    expect(a.items.find((i) => i.key === "pickup_bol")?.count).toBe(1);
    const b = await up("pickup_seal", PNG, "seal.png", "image/png");
    expect(b.items.find((i) => i.key === "pickup_seal")?.count).toBe(1);
    const bad = await expectApiError(up("pickup_bol", Buffer.from("not a pdf at all"), "x.exe", "application/octet-stream"));
    expect(bad.status).toBe(400);
  });

  it("fuel receipt on the carrier's own load is allowed", async () => {
    const r = await driver.api.upload<{ fuel?: { count: number } }>(`driver-app/loads/${loadId}/paperwork`, fileForm({ itemKey: "fuel_receipt", method: "camera", capturedAt: new Date().toISOString() }, { data: PNG, name: "fuel.png", type: "image/png" }));
    expect(r.fuel?.count).toBe(1);
    const l = await myLoad();
    expect(l.canAddFuelReceipt).toBe(true);
  });

  it("leave pickup 1, arrive at pickup 2", async () => {
    await report([fix(northOf(P1, 5).latitude, P1.longitude, { speedKph: 60 })]);
    let l = await myLoad();
    expect(l.status).toBe("in_transit");
    expect(l.stopIndex).toBe(1);
    await report([fix(P2.latitude, P2.longitude, { speedKph: 2 })]);
    l = await myLoad();
    expect(l.status).toBe("at_pickup");
    expect(l.stopIndex).toBe(1);
    await crossCheck("at pickup 2");
  });

  it("owner edits under way: reached stops locked, a stop ahead added then removed (as the app's edit screen sends)", async () => {
    const o = await ownerLoad();
    const reached = reachedExtraStops(o.status, o.stopIndex, o.intermediateStops!.length);
    expect(reached).toBe(1);
    const drafts = draftsFrom(o.intermediateStops!, o.status, o.stopIndex);
    expect(drafts[0]!.fixed).toBe(true);
    // Add Oakville ahead (a delivery before Hamilton is fine: deliveries ahead keep their order).
    const added = [...drafts, { id: 99, kind: "delivery" as const, place: { ...DX, timeZone: null }, at: new Date(Date.now() + 3 * H), number: "DX-1", radiusM: 300, fixed: false }];
    await owner.api.send(`loads/${loadId}`, { method: "PATCH", body: { intermediateStops: stopsPayload(added) } });
    let after = await ownerLoad();
    expect(after.intermediateStops?.map((s) => s.name)).toEqual([P2.name, D1.name, DX.name]);
    expect((await myLoad()).intermediateStops).toHaveLength(3);
    // Remove it again.
    await owner.api.send(`loads/${loadId}`, { method: "PATCH", body: { intermediateStops: stopsPayload(draftsFrom(after.intermediateStops!, after.status, after.stopIndex).filter((d) => d.place?.name !== DX.name)) } });
    after = await ownerLoad();
    expect(after.intermediateStops?.map((s) => s.name)).toEqual([P2.name, D1.name]);
    // A reached stop can't move or go.
    const moved = stopsPayload(drafts).map((s, i) => (i === 0 ? { ...s, latitude: s.latitude + 0.05 } : s));
    expect((await expectApiError(owner.api.send(`loads/${loadId}`, { method: "PATCH", body: { intermediateStops: moved } }))).status).toBe(409);
    expect((await expectApiError(owner.api.send(`loads/${loadId}`, { method: "PATCH", body: { intermediateStops: stopsPayload(drafts).slice(1) } }))).status).toBe(409);
    // The first pickup can't change after pickup.
    expect((await expectApiError(owner.api.send(`loads/${loadId}`, { method: "PATCH", body: { pickup: { ...P1, latitude: 43.7, appointmentAt: null, timeZone: null } } }))).status).toBe(400);
  });

  it("owner edit: a reached stop's appointment and name are locked too", async () => {
    const o = await ownerLoad();
    const payload = stopsPayload(draftsFrom(o.intermediateStops!, o.status, o.stopIndex));
    payload[0] = { ...payload[0]!, name: "Renamed after arrival", appointmentAt: new Date(Date.now() - 5 * H).toISOString() };
    const e = await expectApiError(owner.api.send(`loads/${loadId}`, { method: "PATCH", body: { intermediateStops: payload } })).catch(async (err) => {
      // Accepted: put it back so the rest of the flow keeps the real stop, then fail this check.
      await owner.api.send(`loads/${loadId}`, { method: "PATCH", body: { intermediateStops: stopsPayload(draftsFrom(o.intermediateStops!, o.status, o.stopIndex)) } });
      throw err;
    });
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/already reached can't change/i);
  });

  it("stale (queued, older) points are kept out of the status; paused sharing ignores points", async () => {
    const before = await myLoad();
    // A point older than the load's last position (a dead-zone queue) never moves the status back.
    const old = fix(northOf(P2, 30).latitude, P2.longitude, { at: new Date(Date.parse(before.lastPosition!.at) - 60_000) });
    await report([old]);
    expect((await myLoad()).status).toBe("at_pickup");
    // Pause: points are not applied to the load, the owner sees "Sharing stopped" and an alert.
    await driver.api.post(`driver-app/loads/${loadId}`, { action: "stop" });
    const paused = await myLoad();
    expect(paused.paused).toBe(true);
    expect(loadPill(paused, true).meaning).toBe("location_off");
    const o = await ownerLoad();
    expect(o.sharingStopped).toBe(true);
    expect(loadState(o).label).toBe("Sharing stopped");
    await report([fix(northOf(P2, 6).latitude, P2.longitude)]);
    expect((await myLoad()).status).toBe("at_pickup");
    await driver.api.post(`driver-app/loads/${loadId}`, { action: "resume" });
    expect((await myLoad()).paused).toBe(false);
    // Location off is reported (no points): the company hears it once.
    await report([], { permission: "off", locationEnabled: false });
    await report([], { permission: "always", locationEnabled: true });
  });

  it("leave pickup 2, deliver at Hamilton (delivery 1), leave", async () => {
    await report([fix(northOf(P2, 5).latitude, P2.longitude, { speedKph: 70 })]);
    let l = await myLoad();
    expect(l.status).toBe("in_transit");
    expect(l.stopIndex).toBe(2);
    await report([fix(D1.latitude, D1.longitude, { speedKph: 2 })]);
    l = await myLoad();
    expect(l.status).toBe("at_delivery");
    await crossCheck("at delivery 1");
    const pod = await driver.api.upload<{ items: { key: string; count: number }[] }>(`driver-app/loads/${loadId}/paperwork`, fileForm({ itemKey: "delivery_pod", method: "upload", capturedAt: new Date().toISOString() }, { data: pdf("POD 1"), name: "pod1.pdf", type: "application/pdf" }));
    expect(pod.items.find((i) => i.key === "delivery_pod")?.count).toBe(1);
    // Finishing the load from the app is refused while a stop is left.
    expect((await expectApiError(driver.api.post(`driver-app/loads/${loadId}`, { action: "delivered", receivedBy: "X" }))).status).toBe(400);
    await report([fix(northOf(D1, -6).latitude, D1.longitude, { speedKph: 70 })]);
    l = await myLoad();
    expect(l.status).toBe("in_transit");
    expect(l.stopIndex).toBe(3);
    await crossCheck("to final delivery");
  });

  it("arrive at the final delivery (Chicago, Central time): texts carry CST", async () => {
    await report([fix(D2.latitude, D2.longitude, { speedKph: 1 })]);
    const l = await myLoad();
    expect(l.status).toBe("at_delivery");
    const line = arrivalLine(l, driverStop(l))?.text ?? "";
    expect.soft(line).toMatch(/C[SD]T/);
    const o = await ownerLoad();
    expect.soft(apptWhen("Appt", o.delivery, o.delivery.appointmentAt!, "America/Toronto")).toMatch(/C[SD]T/);
    await crossCheck("at final delivery");
  });

  it("delivery photo and POD at the final delivery, then delivered with who signed", async () => {
    await driver.api.upload(`driver-app/loads/${loadId}/paperwork`, fileForm({ itemKey: "delivery_empty", method: "camera", capturedAt: new Date().toISOString() }, { data: PNG, name: "empty.png", type: "image/png" }));
    await driver.api.upload(`driver-app/loads/${loadId}/paperwork`, fileForm({ itemKey: "delivery_pod", method: "scan", capturedAt: new Date().toISOString() }, { data: pdf("POD 2"), name: "pod2.pdf", type: "application/pdf" }));
    const r = await driver.api.post<{ loads: DriverLoad[] }>(`driver-app/loads/${loadId}`, { action: "delivered", receivedBy: "Pat Receiver" });
    const l = r.loads.find((x) => x.id === loadId)!;
    expect(l.status).toBe("delivered");
    expect(l.deliveredAt).toBeTruthy();
    const o = await ownerLoad();
    expect(o.status).toBe("delivered");
    expect(etaText(o)).toMatch(/^Delivered .*C[SD]T$/);
    // Paperwork stays open (24 h) after delivery.
    const pw = await driver.api.get<{ missing: number }>(`driver-app/loads/${loadId}/paperwork`);
    expect(pw.missing).toBe(0);
  });
});

describe("owner after delivery: paperwork, packet, files, alerts", () => {
  it("paperwork lists the driver's files, the packet preview works for each part", async () => {
    const pw = await owner.api.get<Parameters<typeof packetFiles>[0]>(`loads/${loadId}/paperwork`);
    const files = packetFiles(pw);
    expect(files.length).toBeGreaterThanOrEqual(5);
    const counts = packetCounts(files);
    expect(counts.pickup).toBeGreaterThanOrEqual(2);
    expect(counts.delivery).toBeGreaterThanOrEqual(3);
    // Fuel receipts never go in the shipper's packet.
    expect(files.some((f) => /fuel/i.test(JSON.stringify(f)))).toBe(false);
    expect(packetOptions(counts).every((o) => !o.disabled)).toBe(true);
    for (const part of ["all", "pickup", "delivery", "custom"] as const) {
      const chosen = part === "custom" ? [files[0]!.id] : [];
      const q = new URLSearchParams(packetQuery(part, chosen)).toString();
      const r = await fetch(`${BASE}/api/v1/loads/${loadId}/packet${q ? `?${q}` : ""}`, { headers: { authorization: `Bearer ${owner.tokens.value}`, accept: "application/pdf" } });
      expect.soft(r.status, `preview ${part}`).toBe(200);
      const buf = Buffer.from(await r.arrayBuffer());
      expect.soft(buf.subarray(0, 5).toString(), `preview ${part} is a PDF`).toBe("%PDF-");
    }
  });

  it("send each packet part by email (captured)", async () => {
    const pw = await owner.api.get<Parameters<typeof packetFiles>[0]>(`loads/${loadId}/paperwork`);
    const files = packetFiles(pw);
    for (const part of ["all", "pickup", "delivery", "custom"] as const) {
      const since = Date.now();
      const to = [`packet-${part}@example.com`];
      const r = await owner.api.post<{ sentTo: string[] }>(`loads/${loadId}/packet`, packetBody(part, part === "custom" ? [files[0]!.id, files.at(-1)!.id] : [], to));
      expect(r.sentTo).toEqual(to);
      const mails = await waitForCaptured((c) => c.host === "api.resend.com" && JSON.stringify(c.body.to) === JSON.stringify(to), since);
      expect.soft(mails.length, `email for ${part}`).toBe(1);
      const att = mails[0]?.body.attachments ?? [];
      expect.soft(att.length, `${part} has a PDF attached`).toBe(1);
      expect.soft(att[0]?.pdf, `${part} attachment is a PDF`).toBe(true);
      expect.soft(String(mails[0]?.body.subject ?? ""), `${part} subject names the load`).toContain(REF);
    }
    const after = await owner.api.get<{ packet: { sentAt: string | null } }>(`loads/${loadId}/paperwork`);
    expect(after.packet.sentAt).toBeTruthy();
    // No address: refused, nothing sent.
    expect((await expectApiError(owner.api.post(`loads/${loadId}/packet`, { to: ["not-an-email"], part: "all" }))).status).toBe(400);
  });

  it("document tickets: a load file and a driver file open with a ticket only", async () => {
    const pw = await owner.api.get<{ items: { docs: { id: string }[] }[] }>(`loads/${loadId}/paperwork`);
    const docId = pw.items.flatMap((i) => i.docs)[0]!.id;
    const path = `loads/${loadId}/documents/${docId}`;
    const { ticket } = await owner.api.post<{ ticket: string }>(path, {});
    const ok = await fetch(`${BASE}/api/v1/${path}?ticket=${encodeURIComponent(ticket)}`);
    expect(ok.status).toBe(200);
    const none = await fetch(`${BASE}/api/v1/${path}`);
    expect([401, 403, 404]).toContain(none.status);
    const forged = await fetch(`${BASE}/api/v1/${path}?ticket=AAAA${encodeURIComponent(ticket.slice(4))}`);
    expect([401, 403, 404]).toContain(forged.status);
  });

  it("alerts: the load's arrival and pause alerts are listed and can be acknowledged", async () => {
    const r = await owner.api.get<AlertsResponse>("alerts", { limit: 50, unacknowledged: 0 });
    const mine = r.events.filter((e) => JSON.stringify(e).includes(REF));
    expect.soft(mine.length, "alerts for the load").toBeGreaterThan(0);
    for (const e of mine) expect.soft(alertTitle(e)).toBeTruthy();
    const types = new Set(mine.map((e) => e.type));
    expect.soft(types.has("load_arrived"), `arrival alert (${[...types]})`).toBe(true);
    expect.soft(types.has("load_paused"), `paused alert (${[...types]})`).toBe(true);
    const ids = mine.filter((e) => !(e as { acknowledgedAt?: string | null }).acknowledgedAt).map((e) => e.id);
    if (ids.length) {
      await owner.api.post("alerts/acknowledge", { ids });
      const after = await owner.api.get<AlertsResponse>("alerts", { limit: 50, unacknowledged: 1 });
      expect(after.events.filter((e) => ids.includes(e.id))).toHaveLength(0);
    }
  });

  it("the website's load page shows the same stop times (stop's zone) as the apps", async () => {
    const web = webSession(owner.tokens.value!);
    const page = await web.get(`/loads/${loadId}`);
    expect(page.status).toBe(200);
    const o = await ownerLoad();
    const html = page.text.replace(/&amp;/g, "&").replace(/<!-- -->/g, "");
    for (const s of [o.pickup, ...(o.intermediateStops ?? []), o.delivery]) {
      const t = stopTime(s, s.appointmentAt!, "12h");
      expect.soft(html, `web shows ${s.name} appointment as ${t}`).toContain(t);
    }
    // The server's own appointment state matches core with the same input.
    const a = appointmentStatus({ status: o.status, stopIndex: o.stopIndex, pickup: o.pickup, delivery: o.delivery, intermediateStops: o.intermediateStops, eta: o.eta });
    expect(a?.state ?? null).toBe((o.appointment as { state?: string } | null | undefined)?.state ?? null);
  });

  it("no message went out to the real world (all captured)", () => {
    expect(captured(0).every((c) => ["api.resend.com", "exp.host", "fcm.googleapis.com", "api.twilio.com", "identitytoolkit.googleapis.com"].includes(c.host))).toBe(true);
  });
});

describe("change driver and truck on a load that hasn't started", () => {
  let id2 = "";
  it("create a phone load, change its driver, assign a truck, unassign it", async () => {
    const drivers = await owner.api.get<{ items: DriverItem[] }>("drivers", { pageSize: 100, page: 1, state: "active" });
    const other = drivers.items.find((d) => d.phone && d.phone !== DRIVER_PHONE)!;
    const truck = drivers.items.find((d) => d.vehicle)!.vehicle!;
    const created = await owner.api.post<{ id: string }>("loads", {
      reference: `${REF}-B`,
      customerName: null,
      carrierName: null,
      driverName: driverRow.name,
      driverPhone: DRIVER_PHONE,
      notes: null,
      pickup: { ...P1, appointmentAt: new Date(Date.now() + 30 * H).toISOString(), timeZone: null },
      delivery: { ...D1, appointmentAt: new Date(Date.now() + 34 * H).toISOString(), timeZone: null },
      trackingMode: "phone",
      vehicleId: null,
      sendInvite: false
    });
    id2 = created.id;
    expect((await myLoads()).some((l) => l.id === id2)).toBe(true);
    // Change driver (U8 Change driver): the old driver's app loses it.
    await owner.api.send(`loads/${id2}`, { method: "PATCH", body: { driverName: other.name, driverPhone: other.phone } });
    let d = await owner.api.get<LoadDetail>(`loads/${id2}`);
    expect(d.driverPhone).toBe(other.phone);
    expect.soft((await myLoads()).some((l) => l.id === id2), "old driver no longer sees the load").toBe(false);
    // Assign a truck: tracked by the truck, starts.
    await owner.api.send(`loads/${id2}`, { method: "PATCH", body: { trackingMode: "vehicle", vehicleId: truck.id } });
    d = await owner.api.get<LoadDetail>(`loads/${id2}`);
    expect(d.trackingMode).toBe("vehicle");
    expect(d.vehicle?.id).toBe(truck.id);
    // Unassign: back to the driver's phone, waiting.
    await owner.api.send(`loads/${id2}`, { method: "PATCH", body: { trackingMode: "phone" } });
    d = await owner.api.get<LoadDetail>(`loads/${id2}`);
    expect(d.trackingMode).toBe("phone");
    expect(d.vehicle).toBeNull();
    expect(d.status).toBe("invited");
  });

  it("cancel it (app outcome)", async () => {
    await owner.api.post(`loads/${id2}/status`, { action: "cancel" });
    expect((await owner.api.get<LoadDetail>(`loads/${id2}`)).status).toBe("cancelled");
  });
});
