/**
 * The apps and the website must say the same thing about the same load and the same fleet:
 * - the multi-time-zone company (Matrix Pacific Freight, Pacific, loads into Central and Eastern):
 *   every appointment / ETA text the owner app and the driver app show carries the stop's own zone,
 *   equals the website's text, and late / missed agree everywhere (app functions, server, web rules);
 * - load counts: the app's chips and the website's dashboard rules over the same list;
 * - Overview: the app's fleet counts and the website's countFleet over /locations/current.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { countFleet } from "@rio-gps/core/vehicle-status";
import { stopTime } from "@rio-gps/core/stop-time";
import { isLoadLate as webIsLate, loadLook, needsAttention } from "../../src/lib/load-meta";
import { fleetState as webFleetState } from "../../src/lib/fleet-status";
import { apptWhen, countLoads, etaText, isLoadLate, loadAppointment, loadState, missedText, type LoadDetail, type LoadSummary } from "../../../mobile/src/loads/model";
import { countBroker } from "../../../mobile/src/loads/brokerModel";
import { apptClock, arrivalLine, driverAppointment, driverStop, etaWords, type DriverLoad } from "../../../mobile/src/driver/model";
import { countByFilter, type CurrentLocationsResponse } from "../../../mobile/src/fleet/model";
import { fleetSummary } from "../../../mobile/src/home/model";
import { driverCodeSignIn, hasZoneAbbr, ownerSignIn, webSession, type AppClient } from "./helpers";

type ServerLoad = LoadSummary & { appointment?: { state: string } | null };
const MATRIX = "matrix-tz-admin@example.com";
const DRIVERS = { carlos: "+13105550181", aisha: "+13105550182", ben: "+13105550183", dana: "+13105550184" };

let owner: AppClient;
let loads: ServerLoad[] = [];
const byRef = (r: string) => loads.find((l) => l.reference === r)!;

beforeAll(async () => {
  owner = await ownerSignIn(MATRIX);
  loads = (await owner.api.get<{ loads: ServerLoad[] }>("loads", { filter: "all" })).loads;
});

describe("multi-time-zone company: owner app vs server vs website", () => {
  it("has the seeded loads", () => {
    expect(loads.filter((l) => l.reference.startsWith("MTZ-")).length).toBe(8);
  });

  it("late / missed: the app's own rule = the server's appointment = the website's rule, for every load", () => {
    const now = Date.now();
    for (const l of loads) {
      const app = loadAppointment(l, now);
      expect.soft(app?.state ?? null, `${l.reference} appointment state app vs server`).toBe(l.appointment?.state ?? null);
      expect.soft(isLoadLate(l, now), `${l.reference} late app vs web`).toBe(webIsLate(l as never));
      expect.soft(loadState(l, now).attention, `${l.reference} needs-you app vs web needsAttention`).toBe(["delivered", "cancelled", "declined"].includes(l.status) ? false : needsAttention(l as never));
    }
  });

  it("a late load reads Late in the owner app and in the broker chips, as on the website", () => {
    const now = Date.now();
    for (const l of loads.filter((x) => loadLook(x as never) === "late" && !["delivered", "cancelled", "declined"].includes(x.status))) {
      expect.soft(loadState(l, now).label, `${l.reference} owner app label (web: Late; stale=${l.stale})`).toMatch(/Late|late/);
      expect.soft(countBroker([l]).late, `${l.reference} under the broker Late chip (web: Late; stale=${l.stale})`).toBe(1);
    }
  });

  it("load counts: app chips = website dashboard rules", () => {
    const active = loads.filter((l) => !["delivered", "cancelled", "declined"].includes(l.status));
    const app = countLoads(loads);
    const broker = countBroker(loads);
    const web = { late: active.filter((l) => loadLook(l as never) === "late").length, attention: active.filter((l) => needsAttention(l as never)).length, waiting: active.filter((l) => l.status === "invited").length };
    expect.soft(app.waiting, "Not started").toBe(web.waiting);
    expect.soft(app.attention, "Needs you vs web attention").toBe(web.attention);
    expect.soft(app.late, "owner app Late vs web Late").toBe(web.late);
    expect.soft(broker.late, "broker chip Late vs web Late").toBe(web.late);
  });

  it("each load: appointment lines carry the stop's zone and equal the website's page", async () => {
    const web = webSession(owner.tokens.value!);
    const now = Date.now();
    for (const s of loads.filter((l) => l.reference.startsWith("MTZ-"))) {
      const d = await owner.api.get<LoadDetail & { appointment?: { state: string } | null }>(`loads/${s.id}`);
      const page = await web.get(`/loads/${s.id}`);
      expect(page.status).toBe(200);
      const html = page.text.replace(/&amp;/g, "&").replace(/<!-- -->/g, "");
      for (const stop of [d.pickup, ...(d.intermediateStops ?? []), d.delivery]) {
        if (!stop.appointmentAt) continue;
        const line = apptWhen("Appt", stop, stop.appointmentAt, "America/Los_Angeles", now).split("\n")[0]!;
        expect.soft(hasZoneAbbr(line), `${d.reference} ${stop.name}: ${line}`).toBe(true);
        expect.soft(html, `${d.reference} ${stop.name} web shows ${line}`).toContain(stopTime(stop, stop.appointmentAt, "12h", false, now));
      }
      const eta = etaText(d, undefined, now);
      if (d.eta && !missedText(d, now)) expect.soft(hasZoneAbbr(eta), `${d.reference} ETA ${eta}`).toBe(true);
    }
  });

  it("the reported case: Newark 10:30 AM Eastern reads 10:30 AM EST in the owner app (company in Pacific)", async () => {
    const l = byRef("MTZ-1001");
    expect(apptWhen("Appt", l.delivery, l.delivery.appointmentAt!, "America/Los_Angeles")).toMatch(/10:30 AM EST\n7:30 AM PST your time$/);
    const dst = byRef("MTZ-1007");
    expect(apptWhen("", dst.delivery, dst.delivery.appointmentAt!)).toMatch(/Sun, Mar 14, 2027 · 10:30 AM EDT/);
  });
});

describe("multi-time-zone company: driver app vs owner app for the same load", () => {
  for (const [who, phone] of Object.entries(DRIVERS)) {
    it(`${who}: every stop time in the driver app = the owner app, with the zone; late/missed agree`, async () => {
      const drv = await driverCodeSignIn(phone);
      const mine = (await drv.api.get<{ loads: (DriverLoad & { appointment?: { state: string } | null })[] }>("driver-app/loads")).loads;
      expect(mine.length, `${who} has loads`).toBeGreaterThan(0);
      const now = Date.now();
      for (const dl of mine.filter((l) => l.reference.startsWith("MTZ-"))) {
        const o = await owner.api.get<LoadDetail & { appointment?: { state: string } | null }>(`loads/${dl.id}`);
        const ownerStops = [o.pickup, ...(o.intermediateStops ?? []), o.delivery];
        const driverStops = [dl.pickup, ...(dl.intermediateStops ?? []), dl.delivery] as ({ appointmentAt: string | null; name: string | null } & Record<string, unknown>)[];
        expect(driverStops.length).toBe(ownerStops.length);
        driverStops.forEach((ds, i) => {
          const os = ownerStops[i]!;
          if (!os.appointmentAt) return;
          // As app/driver/load.tsx draws its stop lines: core stopTime on the stop as the API sends it.
          const driverText = stopTime(ds as never, ds.appointmentAt!, "12h", false, now);
          const ownerText = stopTime(os, os.appointmentAt, "12h", false, now);
          expect.soft(driverText, `${dl.reference} stop ${i} (${os.name}) driver vs owner`).toBe(ownerText);
          expect.soft(hasZoneAbbr(driverText), `${dl.reference} stop ${i} driver text has zone: ${driverText}`).toBe(true);
        });
        const dA = driverAppointment(dl, now);
        expect.soft(dA?.state ?? null, `${dl.reference} driver app vs owner server appointment`).toBe(o.appointment?.state ?? null);
        expect.soft(dA?.state ?? null, `${dl.reference} driver app vs owner app`).toBe(loadAppointment(o, now)?.state ?? null);
        const stop = driverStop(dl);
        const line = arrivalLine(dl, stop, now);
        if (stop?.appointmentAt) expect.soft(line?.text ?? "", `${dl.reference} arrival line`).toContain(apptClock(stop, stop.appointmentAt, now));
        const e = etaWords(dl, stop, now);
        if (e?.eta) expect.soft(hasZoneAbbr(e.eta), `${dl.reference} ETA ${e.eta}`).toBe(true);
        if (o.eta && dl.eta) expect.soft(dl.eta.late, `${dl.reference} ETA late driver vs owner`).toBe(o.eta.late);
      }
      await drv.api.post("driver-app/signout");
    });
  }

  it("multi-stop MTZ-1005: the Chicago stop reads Central time in both apps", async () => {
    const drv = await driverCodeSignIn(DRIVERS.dana);
    const dl = (await drv.api.get<{ loads: DriverLoad[] }>("driver-app/loads")).loads.find((l) => l.reference === "MTZ-1005")!;
    const chicago = dl.intermediateStops![1]!;
    expect(stopTime(chicago, chicago.appointmentAt!)).toMatch(/C[SD]T$/);
    // The card's next-stop line (driverStop maps the stop for apptClock).
    expect(apptClock(driverStop({ ...dl, status: "in_transit", stopIndex: 2 })!, chicago.appointmentAt!)).toMatch(/C[SD]T$/);
    const reno = driverStop({ ...dl, status: "in_transit", stopIndex: 1 })!;
    expect(apptClock(reno, reno.appointmentAt!)).toMatch(/P[SD]T$/);
    const o = byRef("MTZ-1005");
    expect(stopTime(o.intermediateStops![1]!, o.intermediateStops![1]!.appointmentAt!)).toMatch(/C[SD]T$/);
    await drv.api.post("driver-app/signout");
  });
});

describe("Overview counts: app = website countFleet", () => {
  for (const email of ["demo-plan-rio-fleet-admin@example.com", MATRIX, "demo-plan-gps-admin@example.com", "demo-plan-rio-complete-admin@example.com"]) {
    it(email, async () => {
      const c = email === MATRIX ? owner : await ownerSignIn(email);
      const r = await c.api.get<CurrentLocationsResponse>("locations/current");
      const now = Date.now();
      const app = countByFilter(r.devices, now);
      const web = countFleet(r.devices.map((d) => ({ kind: d.kind ?? null, state: webFleetState(d as never, { nowMs: now, offlineSeconds: r.offlineThresholdSeconds }) })));
      expect.soft(app.all, "vehicles").toBe(web.all);
      expect.soft(app.moving, "moving").toBe(web.moving);
      expect.soft(app.idle, "idle").toBe(web.idle);
      expect.soft(app.stopped, "stopped (+power cut)").toBe(web.stopped + web.power_cut);
      expect.soft(app.offline, "no signal").toBe(web.offline);
      const sum = fleetSummary(r.devices);
      expect.soft(sum.total, "Overview total = web vehicles").toBe(web.all);
      // The website's own dashboard tiles (server-rendered) show the same numbers.
      const page = await webSession(c.tokens.value!).get("/dashboard");
      expect(page.status).toBe(200);
      const tile = (label: string) => {
        const m = new RegExp(`>${label}<[\\s\\S]{0,600}?>(\\d+)<`).exec(page.text);
        return m ? Number(m[1]) : null;
      };
      const moving = tile("Moving");
      if (moving !== null) expect.soft(moving, "web dashboard Moving tile").toBe(app.moving);
      const nosig = tile("No signal");
      if (nosig !== null) expect.soft(nosig, "web dashboard No signal tile").toBe(app.offline);
    });
  }
});
