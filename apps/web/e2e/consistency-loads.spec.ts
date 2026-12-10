import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type APIRequestContext } from "@playwright/test";
import { stopClockText, stopDocTime, stopWhen, stopZone } from "@rio-gps/core/stop-time";
import { e2eDir } from "./base-url";
import { apiFor, contextFor, expect, finding, driverToken, freshenMatrixPositions, matrix, matrixSeed } from "./matrix/helpers";

/**
 * CROSS-SURFACE CONSISTENCY · the same load, the same instant, on every surface.
 *
 * Company "Matrix Pacific Freight" (America/Los_Angeles, miles) from e2e/matrix/seed-matrix-tz.mjs:
 * pickups in California, deliveries in New Jersey / Pennsylvania, a multi-stop load through
 * Nevada and Illinois, appointments past and future, one ETA-late, one missed, one delivered late.
 *
 * Surfaces: web loads list, web load page, web driver page, /api/loads (web), /api/v1/loads (owner
 * and broker apps), /api/driver-app/loads (driver app), the load packet PDF and its email.
 * Rule: a stop's time is shown in the stop's own zone with the zone named; the same instant reads
 * the same everywhere; late / on time agree. The API snapshot is written for the mobile harness
 * (apps/mobile/src/loads/zones.live.test.ts, MATRIX_LIVE=<file>).
 */
test.setTimeout(300_000);
const seed = matrixSeed();
test.skip(!seed, "Run e2e/matrix/seed-matrix-tz.mjs first");

type Stop = { name: string | null; address: string; latitude?: number; longitude?: number; lat?: number; lon?: number; appointmentAt: string | null; timeZone?: string | null };
type Load = { id: string; reference: string; status: string; pickup: Stop; delivery: Stop; intermediateStops: Stop[]; stopIndex: number; eta: { at: string; late: boolean; lateByMinutes: number | null; target: string } | null; stale: boolean; vehicle: { name: string } | null; driverName?: string | null; delivered?: { late: boolean; lateByMinutes: number } | null; endedAt?: string | null };

/**
 * The stop time as the web prints it since #188 (core stop-time): "Fri, Dec 11 · 10:30 AM EST" /
 * "Today · 10:30 AM EST" in the stop's own zone; `withDate = false` is the short form used for ETAs
 * ("10:30 AM EST" today at the stop, else the full form).
 */
function stopText(s: Stop, iso: string, withDate = true) {
  const place = { latitude: s.latitude ?? s.lat ?? null, longitude: s.longitude ?? s.lon ?? null, ...(s.timeZone ? { timeZone: s.timeZone } : {}) };
  const zone = stopZone(place);
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  const abbr = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")!.value;
  return { full: withDate ? stopWhen(place, iso) : stopClockText(place, iso), time, abbr, zone };
}
/** The same instant on the company's (Pacific) clock: the wrong reading reported on 2026-12-10. */
const companyClock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: seed!.companyZone, hour: "numeric", minute: "2-digit" });
/** Times printed without a zone after them ("10:30 AM" alone), which a reader takes as their own clock. */
const unzonedTimes = (text: string) => [...text.matchAll(/\b(\d{1,2}:\d{2}\s?[AP]M)(?!\s?(?:[A-Z]{2,5}\b|GMT|UTC))/g)].map((m) => m[1]!);

const state: { owner: Load[]; v1: Load[]; details: Record<string, Load>; driver: Record<string, Load[]>; driverTokens: Record<string, string> } = { owner: [], v1: [], details: {}, driver: {}, driverTokens: {} };
let admin: APIRequestContext;
const OPEN = ["L1", "L2", "L3", "L4", "L5", "L7"] as const;
const byRef = (list: Load[], ref: string) => list.find((l) => l.reference === ref);

test.beforeAll(async () => {
  await freshenMatrixPositions(1);
  admin = await apiFor(matrix("admin"));
  // Driver app sessions through the personal invite link (no SMS needed).
  for (const [key, d] of Object.entries(seed!.drivers)) {
    const token = await driverToken(admin, d.id);
    state.driverTokens[key] = token;
    state.driver[key] = (await (await admin.get("/api/driver-app/loads", { headers: { Authorization: `Bearer ${token}` } })).json()).loads;
  }
  // Owner lists AFTER the drivers' apps were opened: opening the app starts the driver's own phone loads.
  state.owner = (await (await admin.get("/api/loads?filter=all")).json()).loads;
  state.v1 = (await (await admin.get("/api/v1/loads?filter=all")).json()).loads;
  for (const k of Object.keys(seed!.loads) as (keyof NonNullable<typeof seed>["loads"])[]) {
    const r = await admin.get(`/api/loads/${seed!.loads[k]!.id}`);
    const j = await r.json();
    state.details[k] = (j.load ?? j) as Load;
  }
  writeFileSync(path.join(e2eDir("matrix"), "live-snapshot.json"), JSON.stringify({ seed, ...state, driverTokens: undefined, takenAt: new Date().toISOString() }, null, 2));
});
test.afterAll(async () => admin?.dispose());

test.describe("API · owner (web), owner/broker app (/api/v1) and driver app agree", () => {
  for (const key of OPEN) {
    // eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures object
    test(`${key}: appointments, status, ETA, late, vehicle, driver`, async ({}, info) => {
      // W-7: opening the driver app used to start every phone load (L4 tomorrow, L7 in March 2027); the owner then
      // showed an ETA / "late to pickup" from the driver's other load. Only the driver's current load starts now.
      if (key === "L4" || key === "L7") expect(byRef(state.owner, seed!.loads[key]!.ref)!.status, "a future phone load stays not started").toBe("invited");
      const ref = seed!.loads[key]!.ref;
      const o = byRef(state.owner, ref)!;
      const v = byRef(state.v1, ref)!;
      const d = state.details[key]!;
      expect(o, "in the web list").toBeTruthy();
      expect(v, "in the app list (/api/v1)").toBeTruthy();
      for (const [name, x] of [["v1 list", v], ["detail", d]] as const) {
        expect(x.status, `${name} status`).toBe(o.status);
        expect(x.pickup.appointmentAt, `${name} pickup`).toBe(o.pickup.appointmentAt);
        expect(x.delivery.appointmentAt, `${name} delivery`).toBe(o.delivery.appointmentAt);
        expect(!!x.eta?.late, `${name} late`).toBe(!!o.eta?.late);
        expect(x.vehicle?.name ?? null, `${name} vehicle`).toBe(o.vehicle?.name ?? null);
      }
      // The driver app (the load's driver).
      const who = Object.entries(seed!.drivers).find(([, dr]) => dr.name === o.driverName)?.[0];
      const dl = who ? byRef(state.driver[who] ?? [], ref) : undefined;
      if (o.status === "cancelled") return;
      expect(dl, `${ref} in ${o.driverName}'s driver app`).toBeTruthy();
      expect(dl!.pickup.appointmentAt).toBe(o.pickup.appointmentAt);
      expect(dl!.delivery.appointmentAt).toBe(o.delivery.appointmentAt);
      expect((dl!.intermediateStops ?? []).map((s) => s.appointmentAt)).toEqual((o.intermediateStops ?? []).map((s) => s.appointmentAt));
      expect(dl!.pickup.timeZone ?? null).toBe(o.pickup.timeZone ?? null);
      expect(!!dl!.eta?.late, "driver app and owner agree on late").toBe(!!o.eta?.late);
      if (o.eta && dl!.eta) expect(Math.abs(Date.parse(dl!.eta.at) - Date.parse(o.eta.at)), "same ETA (±3 min)").toBeLessThan(180_000);
      expect(!!dl!.eta, "both have an ETA or neither").toBe(!!o.eta);
      if (dl!.status !== o.status) finding(info, { area: "driver-app API", severity: "S3", title: `${ref} status differs`, detail: `driver app ${dl!.status} vs owner ${o.status}` });
      expect(dl!.status, "status").toBe(o.status);
    });
  }

  test("seeded appointments are what the API returns (no shift on the way in or out)", () => {
    for (const key of OPEN) {
      const o = byRef(state.owner, seed!.loads[key]!.ref)!;
      expect(o.delivery.appointmentAt).toBe(seed!.appts[key]!.delivery);
      expect(o.pickup.appointmentAt).toBe(seed!.appts[key]!.pickup);
    }
  });

  test("late agrees with the appointment: ETA after the appointment = late, passed appointment = late", () => {
    for (const key of ["L1", "L2", "L3", "L5"] as const) {
      const o = byRef(state.owner, seed!.loads[key]!.ref)!;
      const target = (o.intermediateStops?.[o.stopIndex - 1] ?? o.delivery) as Stop;
      if (!o.eta || !target.appointmentAt) continue;
      const by = (Date.parse(o.eta.at) - Date.parse(target.appointmentAt)) / 60_000;
      expect(o.eta.late, `${o.reference}: ETA ${o.eta.at} vs appt ${target.appointmentAt} (${Math.round(by)} min)`).toBe(by > 15);
    }
  });
});

test.describe("Web UI shows each stop time in the stop's zone, named, and the same instant everywhere", () => {
  test("loads list: every row's appointments and ETA", async ({ browser }, info) => {
    const ctx = await contextFor(browser, matrix("admin"), { timezoneId: "America/Los_Angeles" });
    const page = await ctx.newPage();
    await page.goto("/loads");
    await page.getByText("All time", { exact: true }).first().click({ timeout: 3_000 }).catch(() => undefined);
    for (const key of OPEN) {
      const o = byRef(state.owner, seed!.loads[key]!.ref)!;
      const row = page.locator("tr", { hasText: o.reference }).first();
      await expect(row).toBeVisible();
      const text = (await row.innerText()).replace(/\s+/g, " ");
      if (o.pickup.appointmentAt) expect(text, `${o.reference} pickup`).toContain(stopText(o.pickup, o.pickup.appointmentAt).full);
      if (o.delivery.appointmentAt) expect(text, `${o.reference} delivery`).toContain(stopText(o.delivery, o.delivery.appointmentAt).full);
      if (o.eta) {
        const target = (o.eta.target === "pickup" ? o.pickup : (o.intermediateStops?.[o.stopIndex - 1] ?? o.delivery)) as Stop;
        // A missed appointment takes the ETA's place in the list (#188): "Late · Missed 10:30 AM EST appt · 2 h ago".
        if ((o as unknown as { appointment?: { state: string } }).appointment?.state === "missed") expect(text, `${o.reference} says missed`).toMatch(/Missed .*appt/);
        else expect(text, `${o.reference} ETA`).toContain(stopText(target, o.eta.at, false).full);
        if (o.eta.late) expect(text, `${o.reference} says late`).toMatch(/late/i);
      }
      // A future phone load the driver isn't on yet reads "Starts later", like the driver app (W-7).
      if (key === "L4" || key === "L7") expect(text, `${o.reference} starts later`).toContain("Starts later");
      const bare = unzonedTimes(text);
      if (bare.length) finding(info, { area: "web loads list", severity: "S3", title: `${o.reference}: time(s) without a zone`, detail: bare.join(", ") });
    }
    await ctx.close();
  });

  for (const key of ["L1", "L2", "L3", "L5", "L6", "L7"] as const) {
    test(`load page ${key}: Appt lines, ETA, deliver-by, late`, async ({ browser }, info) => {
      const ctx = await contextFor(browser, matrix("admin"), { timezoneId: "America/Los_Angeles" });
      const page = await ctx.newPage();
      const d = state.details[key]!;
      await page.goto(`/loads/${d.id}`);
      const main = page.locator("main");
      await expect(main).toContainText(d.reference);
      const text = (await main.innerText()).replace(/\s+/g, " ");
      const bare0 = unzonedTimes(text);
      if (bare0.length) finding(info, { area: "web load page", severity: "S3", title: `${d.reference}: time(s) without a zone`, detail: [...new Set(bare0)].join(", ") });
      if (d.pickup.appointmentAt) expect(text).toContain(`Appt ${stopText(d.pickup, d.pickup.appointmentAt).full}`);
      if (d.delivery.appointmentAt) expect(text).toContain(`Appt ${stopText(d.delivery, d.delivery.appointmentAt).full}`);
      for (const s of d.intermediateStops ?? []) if (s.appointmentAt) expect(text, `extra stop ${s.name}`).toContain(stopText(s, s.appointmentAt).full);
      // W-6: the load page says late like the list and the apps (late ETA, missed appointment, delivered late).
      if (d.eta?.late) expect(text).toMatch(/late/i);
      if (d.status === "delivered" && d.delivered?.late) expect(text, "delivered late is said").toMatch(/late/i);
      // The reported mistake: the company-clock reading of an Eastern appointment, unlabelled.
      if (d.delivery.appointmentAt && stopText(d.delivery, d.delivery.appointmentAt).zone !== seed!.companyZone) {
        expect(text).not.toMatch(new RegExp(`${companyClock(d.delivery.appointmentAt).replace(/\s/, "\\s?")}(?! ?P[SD]T)(?! ?[A-Z]{2,4})`));
      }
      await ctx.close();
    });
  }

  test("driver pages: the load's times match the load page", async ({ browser }, info) => {
    const ctx = await contextFor(browser, matrix("admin"), { timezoneId: "America/Los_Angeles" });
    const page = await ctx.newPage();
    for (const [key, dr] of Object.entries(seed!.drivers)) {
      await page.goto(`/drivers/${dr.id}`);
      const main = page.locator("main");
      await expect(main).toContainText(dr.name);
      await page.waitForTimeout(1500);
      const text = (await main.innerText()).replace(/\s+/g, " ");
      const mine = state.owner.filter((l) => l.driverName === dr.name && !["cancelled", "declined", "delivered"].includes(l.status));
      for (const l of mine) {
        if (!text.includes(l.reference)) continue;
        if (l.delivery.appointmentAt) {
          const wrong = companyClock(l.delivery.appointmentAt);
          const right = stopText(l.delivery, l.delivery.appointmentAt).time;
          if (wrong !== right && new RegExp(`\\b${wrong}(?! ?[A-Z]{2,4})`).test(text)) finding(info, { area: "web driver page", severity: "S2", title: `${l.reference} appointment in the company clock`, detail: `${wrong} shown, stop time ${right}` });
        }
      }
      const bare = unzonedTimes(text);
      if (bare.length) finding(info, { area: "web driver page", severity: "S3", title: `${dr.name}: time(s) without a zone`, detail: [...new Set(bare)].join(", ") });
      // A speed shown as "Driving · NN mph" must come from a fresh fix (the driver app uses 10 min).
      const m = text.match(/Driving · (\d+) mph/);
      const ago = text.match(/Location (\d+) min ago/);
      if (m && ago && Number(ago[1]) > 10) finding(info, { area: "web driver page", severity: "S3", title: `${dr.name}: "Driving · ${m[1]} mph" from a ${ago[1]}-minute-old fix`, detail: "the driver app stops showing speed after 10 min (LIVE_SPEED_MAX_AGE_MIN); the web keeps calling the driver Driving" });
      void key;
    }
    await ctx.close();
  });

  test("live loads map popups use the same times", async ({ browser }, info) => {
    const ctx = await contextFor(browser, matrix("admin"), { timezoneId: "America/Los_Angeles" });
    const page = await ctx.newPage();
    await page.goto("/loads/map");
    await page.waitForTimeout(3000);
    const text = (await page.locator("main").innerText()).replace(/\s+/g, " ");
    for (const key of ["L1", "L2", "L3"] as const) {
      const o = byRef(state.owner, seed!.loads[key]!.ref)!;
      if (!text.includes(o.reference)) continue;
      if (o.eta) {
        const target = (o.eta.target === "pickup" ? o.pickup : (o.intermediateStops?.[o.stopIndex - 1] ?? o.delivery)) as Stop;
        const want = stopText(target, o.eta.at, false);
        if (!text.includes(want.full) && text.includes(want.time)) finding(info, { area: "web loads map", severity: "S3", title: `${o.reference} ETA without zone`, detail: want.time });
      }
    }
    const bare = unzonedTimes(text);
    if (bare.length) finding(info, { area: "web loads map", severity: "S3", title: "time(s) without a zone", detail: [...new Set(bare)].slice(0, 8).join(", ") });
    await ctx.close();
  });
});

test.describe("Packet PDF and email", () => {
  test("packet PDF prints each appointment in its stop's zone", async () => {
    const d = state.details.L5!;
    const r = await admin.get(`/api/loads/${d.id}/packet`);
    expect(r.status()).toBe(200);
    const file = path.join(e2eDir("matrix"), "packet-L5.pdf");
    writeFileSync(file, await r.body());
    const text = execFileSync("pdftotext", ["-layout", file, "-"]).toString().replace(/\s+/g, " ")
      // The packet prints the separator as " - ": "Wed, Dec 9, 2026 - 8:11 AM PST".
      .replace(/ - /g, " · ");
    // Documents read later print the full date with the year in the stop's zone (E-05).
    for (const s of [d.pickup, ...(d.intermediateStops ?? []), d.delivery]) if (s.appointmentAt) expect(text, `${s.name}`).toContain(stopDocTime(s, s.appointmentAt));
  });

  // eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures object
  test("packet email (captured) names the load and has no unzoned stop times", async ({}, info) => {
    const outbox = process.env.MATRIX_OUTBOX ?? "/tmp/tmatrix-outbox.jsonl";
    const before = existsSync(outbox) ? readFileSync(outbox, "utf8").split("\n").length : 0;
    const d = state.details.L1!;
    const r = await admin.post(`/api/loads/${d.id}/packet`, { data: { to: ["matrix-receiver@example.com"] } });
    expect(r.status(), await r.text()).toBeLessThan(300);
    await new Promise((res) => setTimeout(res, 1500));
    test.skip(!existsSync(outbox), "no outbound capture on this server");
    const lines = readFileSync(outbox, "utf8").split("\n").slice(before - 1).filter(Boolean);
    const mail = lines.map((l) => JSON.parse(l)).reverse().find((m) => JSON.stringify(m.body ?? "").includes(d.reference));
    expect(mail, "an email for the load was sent").toBeTruthy();
    const body = `${mail.body?.subject ?? ""} ${mail.body?.text ?? ""}`;
    expect(body).toContain(d.reference);
    const bare = unzonedTimes(body);
    if (bare.length) finding(info, { area: "packet email", severity: "S3", title: "time(s) without a zone", detail: bare.join(", ") });
    expect(mail.body?.attachments?.[0]?.head ?? "%PDF").toContain("%PDF");
  });
});

test.describe("Driver app and owner app say the same words about late", () => {
  test("missed appointment (L3, in Ohio, Edison NJ appointment passed) is late on every API", () => {
    const ref = seed!.loads.L3!.ref;
    const o = byRef(state.owner, ref)!;
    const dl = byRef(state.driver.ben ?? [], ref)!;
    expect(Date.parse(o.delivery.appointmentAt!)).toBeLessThan(Date.now());
    expect(o.eta?.late).toBe(true);
    expect(dl.eta?.late).toBe(true);
  });

  test("a stale load keeps saying late when its appointment has passed (no ETA)", async () => {
    // L3 with its position made 2 h old: no ETA any more; the appointment still passed.
    // W-5: late is part of the load (the `late` field and the missed appointment), not only of a fresh ETA.
    // Since #187 a phone load's signal is the driver's phone (core loadSignal), so Ben's phone goes quiet too.
    const sql = (await import("postgres")).default(process.env.RIO_DATABASE_URL!, { max: 1 });
    try {
      await sql`update loads set last_position_at = now() - interval '2 hours' where id = ${seed!.loads.L3!.id}`;
      await sql`update driver_app_status set last_report_at = now() - interval '2 hours', last_fix_at = now() - interval '2 hours' where driver_id = ${seed!.drivers.ben.id}`;
      await sql`update current_locations set recorded_at = now() - interval '2 hours' where device_id = (select phone_device_id from drivers where id = ${seed!.drivers.ben.id})`;
      const o = byRef((await (await admin.get("/api/loads?filter=all")).json()).loads, seed!.loads.L3!.ref)!;
      expect(o.stale).toBe(true);
      // Late is part of the load's state, not only of a fresh ETA.
      expect(o.eta?.late ?? (o as unknown as { late?: boolean }).late, "API still says late").toBe(true);
      expect((o as unknown as { appointment?: { state: string } }).appointment?.state).toBe("missed");
    } finally {
      await sql.end();
      await freshenMatrixPositions(1);
    }
  });
});
