import { test, expect } from "@playwright/test";
import { ADMIN_STATE, e2eDir } from "./base-url";
import { writeFileSync } from "node:fs";
import { vehicleLiveState, VEHICLE_LIVE_LABEL } from "@rio-gps/core/vehicle-status";
import { driverStatus } from "@rio-gps/core/driver-status";

// Status correctness: the chip on /vehicles, /map and /drivers must match the core rules
// applied to the JSON APIs (same session), and agree across pages.
const OUT = e2eDir("fleet");
test.use({ storageState: ADMIN_STATE });

const VLABELS = ["Moving", "Idling", "Stopped", "Power cut", "Parked (unhooked)", "Unhooked", "No signal", "No GPS", "No data yet", "Parked"];
const DLABELS = ["Driving", "Stopped", "Location off", "No signal", "Signed out", "Waiting for app"];
function firstLabel(text: string, labels: string[]) {
  let best: { i: number; l: string } | null = null;
  for (const l of labels) {
    const m = new RegExp(`(^|\\n|\\s|,)${l.replace(/[()]/g, "\\$&")}(\\s|·|\\.|$|\\n)`).exec(text);
    if (m && (!best || m.index < best.i || (m.index === best.i && l.length > best.l.length))) best = { i: m.index, l };
  }
  return best?.l ?? `?? ${text.replace(/\s+/g, " ").slice(0, 80)}`;
}

for (const email of ["demo-plan-free-internal-testing-admin@example.com"]) {
  test(`status chips agree with core rules (${email})`, async ({ page }) => {
    const cur = await (await page.request.get("/api/locations/current")).json();
    const drv = await (await page.request.get("/api/drivers?pageSize=100")).json();
    const now = Date.now();
    const off = cur.offlineThresholdSeconds;
    const byDevice = new Map<string, any>(cur.devices.map((d: any) => [d.deviceId, d]));
    // Expected vehicle states
    const expV: Record<string, string> = {};
    const trucks: Record<string, { moving: boolean; at: string } | null> = {};
    for (const d of cur.devices) {
      if (d.kind !== "tracker" || !d.vehicle) continue;
      if (!d.lastSeenAt) { expV[d.vehicle.name] = "No data yet"; continue; }
      const fix = d.location ? { recordedAt: d.location.recordedAt, speedKph: d.location.speedKph, ignition: d.location.ignition } : null;
      const s = vehicleLiveState({ towed: d.vehicle.type === "trailer", lastSeenAt: d.lastSeenAt, fix, powerV: d.powerV }, now, off);
      expV[d.vehicle.name] = VEHICLE_LIVE_LABEL[s];
      const silent = s === "offline" || s === "parked" || (s === "power_cut" && false);
      trucks[d.vehicle.id] = silent ? null : { moving: s === "moving", at: fix?.recordedAt ?? d.lastSeenAt };
    }
    // Expected driver states
    const expD: Record<string, string> = {};
    for (const r of drv.items) {
      if (r.status !== "active") continue;
      const ph = r.app.phoneDeviceId ? byDevice.get(r.app.phoneDeviceId) : null;
      const pos = ph?.location ? { at: ph.location.recordedAt, speedKph: ph.location.speedKph } : null;
      expD[r.name] = driverStatus({ appState: r.app.state, lastReportAt: r.app.lastReportAt, position: pos, truck: r.vehicle ? trucks[r.vehicle.id] ?? null : null }, now).label;
    }
    // Vehicles page
    await page.goto("/vehicles?pageSize=100");
    await page.locator("tbody tr").first().waitFor();
    const vRows = await page.locator("tbody tr").allInnerTexts();
    const shownV: Record<string, string> = {};
    for (const t of vRows) { const name = t.trim().split("\n")[0]!.trim(); shownV[name] = firstLabel(t, VLABELS); }
    // Live map list
    await page.goto("/map");
    await page.locator('ul[aria-label="Vehicles"] li').first().waitFor({ timeout: 30_000 });
    const mapRows = await page.locator('ul[aria-label="Vehicles"] li').allInnerTexts();
    const shownM: Record<string, string> = {};
    for (const t of mapRows) { const name = t.trim().split("\n")[0]!.trim(); shownM[name] = firstLabel(t.split("\n").slice(1).join("\n"), VLABELS); }
    // Drivers page
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    const dRows = await page.locator("tbody tr").allInnerTexts();
    const shownD: Record<string, string> = {};
    for (const t of dRows) { const lines = t.split("\n").map((s) => s.trim()).filter(Boolean); const name = lines.find((l) => !/^[A-Z]{1,3}$/.test(l)) ?? lines[0]!; shownD[name] = firstLabel(t, DLABELS); }
    const table: string[] = [];
    const norm = (s: string) => (s === "Unhooked" ? "Parked (unhooked)" : s);
    for (const name of Object.keys(expV)) {
      const row = `${name}\texpected=${expV[name]}\tvehicles=${shownV[name]}\tmap=${shownM[name]}`;
      table.push(row);
      expect.soft(shownV[name], `vehicles ${row}`).toBe(expV[name]);
      expect.soft(norm(shownM[name] ?? "missing"), `map ${row}`).toBe(expV[name]);
    }
    for (const name of Object.keys(expD)) {
      const row = `${name}\texpected=${expD[name]}\tdrivers=${shownD[name]}`;
      table.push(row);
      expect.soft(shownD[name], `drivers ${row}`).toBe(expD[name]);
    }
    // Drivers "Driving" tile vs rows shown as Driving
    const drivingRows = Object.values(shownD).filter((s) => s === "Driving").length;
    table.push(`drivers tile driving=${drv.counts.driving} rows driving=${drivingRows}`);
    expect.soft(drv.counts.driving, "Drivers 'Driving' tile count equals drivers shown Driving").toBe(drivingRows);
    const stamp = new Date(now).toISOString();
    writeFileSync(`${OUT}/status-${stamp}.txt`, `${stamp}\n${table.join("\n")}\nraw vehicles=${JSON.stringify(shownV)}\nmap=${JSON.stringify(shownM)}\ndrivers=${JSON.stringify(shownD)}\n`);
  });
}

test("dashboard tiles, vehicle page chip and devices page agree with /vehicles", async ({ page }) => {
  test.setTimeout(180_000);
  const cur = await (await page.request.get("/api/locations/current")).json();
  const vehicles = (await (await page.request.get("/api/vehicles")).json()).vehicles;
  const now = Date.now();
  const exp: Record<string, string> = {};
  for (const d of cur.devices) {
    if (d.kind !== "tracker" || !d.vehicle) continue;
    const fix = d.location ? { recordedAt: d.location.recordedAt, speedKph: d.location.speedKph, ignition: d.location.ignition } : null;
    exp[d.vehicle.name] = VEHICLE_LIVE_LABEL[vehicleLiveState({ towed: d.vehicle.type === "trailer", lastSeenAt: d.lastSeenAt, fix, powerV: d.powerV }, now, cur.offlineThresholdSeconds)];
  }
  const lines: string[] = [];
  // Dashboard
  await page.goto("/dashboard");
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  // Each tile's label and number (the number sits beside a "38%" pill, so read the elements).
  await page.locator('section[aria-label="Fleet summary"] a').first().waitFor();
  const tiles = await page.locator('section[aria-label="Fleet summary"] a').evaluateAll((as) =>
    as.map((a) => [a.querySelector(".text-ui")?.textContent?.trim() ?? "", a.querySelector('[class*="text-[28px]"]')?.textContent?.trim() ?? ""] as const)
  );
  const tileMap = new Map(tiles.map(([l, v]) => [l, Number(v)]));
  const tile = (l: string) => tileMap.get(l) ?? -1;
  const vals = Object.values(exp);
  const cnt = (l: string) => vals.filter((v) => v === l).length;
  const pairs: [string, number, number][] = [
    ["Total vehicles", tile("Total vehicles"), vehicles.length],
    ["Moving", tile("Moving"), cnt("Moving")],
    ["Idling", tile("Idling"), cnt("Idling")],
    ["Stopped", tile("Stopped"), cnt("Stopped") + cnt("Parked (unhooked)")],
    ["No signal", tile("No signal"), cnt("No signal")]
  ];
  if (cnt("Power cut") > 0) pairs.push(["Power cut", tile("Power cut"), cnt("Power cut")]);
  for (const [l, shown, want] of pairs) { lines.push(`dashboard ${l}: shown=${shown} vehicles-rule=${want}`); expect.soft(shown, `dashboard tile ${l}`).toBe(want); }
  // Every vehicle is in exactly one tile, and the map chips show the same numbers (2026-12-10).
  const statusTiles = ["Moving", "Idling", "Stopped", "Power cut", "No signal"].map((l) => Math.max(0, tile(l)));
  expect.soft(statusTiles.reduce((a, b) => a + b, 0), "tiles add up to Total vehicles").toBe(tile("Total vehicles"));
  const chips = await page.getByRole("group", { name: "Show on the map" }).getByRole("button").allInnerTexts();
  for (const c of chips) {
    const m = /^(All|Moving|Idling|Stopped|Power cut|No signal)\s+(\d+)$/.exec(c.trim());
    if (!m) continue;
    const want = m[1] === "All" ? tile("Total vehicles") : tile(m[1]!);
    lines.push(`map chip ${m[1]}: ${m[2]} tile=${want}`);
    expect.soft(Number(m[2]), `map chip ${m[1]} = tile`).toBe(want);
  }
  // Vehicle page chip
  for (const v of vehicles) {
    await page.goto(`/vehicles/${v.id}`);
    await page.locator("main h1, main h2").first().waitFor();
    const t = (await page.locator("main").innerText()).split("\n").slice(0, 6).join("\n");
    const shown = firstLabel(t, VLABELS);
    lines.push(`vehicle page ${v.name}: shown=${shown} expected=${exp[v.name] ?? "(no tracker)"}`);
    if (exp[v.name]) expect.soft(shown === "Unhooked" ? "Parked (unhooked)" : shown, `vehicle page ${v.name}`).toBe(exp[v.name]);
  }
  // Devices page
  await page.goto("/devices");
  await page.locator("tbody tr").first().waitFor();
  for (const t of await page.locator("tbody tr").allInnerTexts()) lines.push(`devices row: ${t.replace(/\s+/g, " ").slice(0, 90)}`);
  writeFileSync(`${OUT}/status2-${new Date(now).toISOString()}.txt`, lines.join("\n"));
});
