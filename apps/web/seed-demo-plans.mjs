// LOCAL ONLY: one demo company for EVERY plan in your local database, filled with realistic data
// (trucks moving on the map, 3 days of trip history, drivers, loads in every status, alerts, zones,
// maintenance, renewals, team members, billing usage). Each company respects its plan's limits and
// locked features, so you can check what each plan's customers see.
//
// Re-run any time: it deletes and rebuilds only the "demo-plan-*" companies and their logins.
// Run from VS Code: Terminal > Run Task > "RIO GPS: Load demo data (all plans)". Not part of the app.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import postgres from "postgres";
import { hashPassword } from "better-auth/crypto";

const PASSWORD = "Demo@2026";
const TZ = "America/Toronto";
const HISTORY_H = 72;

const url = process.env.RIO_DATABASE_URL;
if (!url || !/localhost|127\.0\.0\.1/.test(url)) {
  console.error("Refusing to run: RIO_DATABASE_URL is not a local database.");
  process.exit(1);
}
const ORIGIN = (process.env.AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
mkdirSync(new URL("../../Claude outputs/", import.meta.url), { recursive: true }); // local scratch, git-ignored
const sql = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} });
const outFile = (name) => new URL(`../../Claude outputs/${name}`, import.meta.url);
const logLines = [];
const say = (...a) => {
  const s = a.join(" ");
  console.log(s);
  logLines.push(s);
};

// ---------- helpers ----------
const NOW = Date.now();
const MIN = 60_000;
const H = 60 * MIN;
const at = (hours) => new Date(NOW + hours * H);
const newToken = () => randomBytes(32).toString("base64url");
const sha = (t) => createHash("sha256").update(t).digest("hex");
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const pad = (n, w) => String(n).padStart(w, "0");
const rad = (d) => (d * Math.PI) / 180;
function distM([la1, lo1], [la2, lo2]) {
  const a = Math.sin(rad(la2 - la1) / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(rad(lo2 - lo1) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}
function bearing([la1, lo1], [la2, lo2]) {
  const y = Math.sin(rad(lo2 - lo1)) * Math.cos(rad(la2));
  const x = Math.cos(rad(la1)) * Math.sin(rad(la2)) - Math.sin(rad(la1)) * Math.cos(rad(la2)) * Math.cos(rad(lo2 - lo1));
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}
/** A point along a leg, with a gentle curve so it looks like a road, not a ruler line. */
function along(a, b, f) {
  const k = Math.max(0, Math.min(1, f));
  return [a[0] + (b[0] - a[0]) * k + 0.012 * Math.sin(Math.PI * k) * Math.sin(5 * Math.PI * k), a[1] + (b[1] - a[1]) * k];
}
const dayKey = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ });
async function insert(tx, table, rows) {
  for (let i = 0; i < rows.length; i += 1000) await tx`insert into ${tx(table)} ${tx(rows.slice(i, i + 1000))}`;
}

// ---------- places ----------
const P = {
  brampton: [43.711, -79.737],
  buffalo: [42.8864, -78.8784],
  buffaloStop: [42.901, -78.972],
  cleveland: [41.4993, -81.6944],
  mississauga: [43.589, -79.6441],
  london: [42.9849, -81.2453],
  detroit: [42.3314, -83.0458],
  chicago: [41.8781, -87.6298],
  toronto: [43.6532, -79.3832],
  hamilton: [43.2557, -79.8711],
  kingston: [44.2312, -76.486]
};

// ---------- fleet (order matters: small plans get the first ones) ----------
const VEHICLES = [
  { key: "t101", name: "Truck 101", plate: "DEMO 101", type: "semi", make: "Freightliner", model: "Cascadia", year: 2022, vin: "3AKJHHDR7NSMN1234", unit: "101", odo: 293920, route: [P.brampton, P.buffalo], state: { kind: "moving", f: 0.55 }, kph: 96 },
  { key: "t104", name: "Truck 104", plate: "DEMO 104", type: "semi", make: "Peterbilt", model: "579", year: 2023, vin: "1XPBD49X3PD790921", unit: "104", odo: 155900, route: [P.detroit, P.chicago], state: { kind: "moving", f: 0.7 }, kph: 100 },
  { key: "t105", name: "Truck 105", plate: "DEMO 105", type: "semi", make: "International", model: "LT", year: 2020, vin: "3HSDZAPR8LN417755", unit: "105", odo: 611200, route: [P.brampton, P.buffaloStop], state: { kind: "idle", mins: 25 }, kph: 92 },
  { key: "t103", name: "Truck 103", plate: "DEMO 103", type: "semi", make: "Kenworth", model: "T680", year: 2019, vin: "1XKYD49X1KJ264410", unit: "103", odo: 388350, route: [P.mississauga, P.london], state: { kind: "parked", mins: 190 }, kph: 98 },
  { key: "t102", name: "Truck 102", plate: "DEMO 102", type: "semi", make: "Volvo", model: "VNL 760", year: 2021, vin: "4V4NC9EH5MN288820", unit: "102", odo: 502200, route: [P.buffalo, P.cleveland], state: { kind: "moving", f: 0.3 }, kph: 99 },
  { key: "t502", name: "Trailer 502", plate: "DEMO T502", type: "trailer", make: "Great Dane", model: "53' reefer", year: 2021, vin: "1GRAA0628MB703302", unit: "T502", follow: "t101" },
  { key: "t501", name: "Trailer 501", plate: "DEMO T501", type: "trailer", make: "Wabash", model: "53' dry van", year: 2018, vin: "1JJV532D8JL051187", unit: "T501", route: [P.brampton, P.brampton], state: { kind: "offline", hours: 6 } },
  { key: "t106", name: "Box Truck 106", plate: "DEMO 106", type: "truck", make: "Hino", model: "L6", year: 2024, vin: "5PVNJ8JV4R4S51006", unit: "106", odo: 41800, route: [P.toronto, P.hamilton], state: { kind: "moving", f: 0.4 }, kph: 82 }
];
const VBY = Object.fromEntries(VEHICLES.map((v) => [v.key, v]));

const DRIVERS = [
  { name: "Harjit Singh", phone: "+19055550142", lic: "D1234-56789", exp: "2028-03-14", vehicle: "t101" },
  { name: "Gurpreet Kaur", phone: "+16475550119", lic: "K7712-33410", exp: "2027-06-30", vehicle: "t104" },
  { name: "Jason Miller", phone: "+12895550170", lic: "M4410-22871", exp: "2027-02-09", vehicle: "t105" },
  { name: "Daniel Brooks", phone: "+15195550133", lic: "B9921-11034", expDays: 12, vehicle: "t103" },
  { name: "Maria Lopez", phone: "+17165550188", lic: "L5521-00412", exp: "2027-11-30", vehicle: "t102" },
  { name: "Priya Nair", phone: "+14165550101", lic: "N3310-77120", exp: "2028-08-21", phoneRoute: { route: [P.toronto, P.kingston], state: { kind: "moving", f: 0.25 }, kph: 92 } },
  { name: "Tom Reid", phone: "+19055550177", lic: null, exp: "2027-01-05", inactive: true }
];

const TEAM = [
  { role: "ORG_ADMIN", tag: "admin", name: "Owner" },
  { role: "FLEET_MANAGER", tag: "manager", name: "Chris Walker" },
  { role: "DISPATCHER", tag: "dispatch", name: "Neha Sharma" },
  { role: "VIEWER", tag: "viewer", name: "Ava Thompson" }
];

const CARRIERS = ["Prairie Haul", "North Star Carriers", "Fast Lane Freight", "Maple Leaf Transport", "Great Lakes Express"];

const stop = (name, address, pos) => ({ name, address, pos });
const LOADS = [
  { st: "in_transit", pu: stop("Brampton DC", "8000 Airport Rd, Brampton, ON", P.brampton), de: stop("Buffalo DC", "100 Seneca St, Buffalo, NY", P.buffalo), f: 0.55, veh: "t101", drv: 0, acc: -3.5, puAt: -3, deAt: 2 },
  { st: "at_pickup", pu: stop("Mississauga Warehouse", "6300 Kennedy Rd, Mississauga, ON", [43.651, -79.69]), de: stop("Montreal DC", "9000 Blvd Langelier, Montreal, QC", [45.59, -73.59]), drv: 2, acc: -1, puAt: -0.5, deAt: 9 },
  { st: "invited", pu: stop("Hamilton Port", "605 James St N, Hamilton, ON", [43.27, -79.86]), de: stop("Ottawa Depot", "200 Coventry Rd, Ottawa, ON", [45.42, -75.65]), drv: 3, created: -1, puAt: 20, deAt: 30 },
  { st: "delivered", pu: stop("Toronto Plant", "1 Yonge St, Toronto, ON", [43.643, -79.374]), de: stop("Erie Market", "100 State St, Erie, PA", [42.13, -80.08]), drv: 4, acc: -52, puAt: -50, deAt: -44, ended: -44 },
  { st: "tracking", pu: stop("Kitchener Plant", "155 Frederick St, Kitchener, ON", [43.45, -80.49]), de: stop("Windsor Plant", "2500 Ouellette Ave, Windsor, ON", [42.3, -83.03]), drv: 5, acc: -0.5, puAt: 1.5, deAt: 6, noSignalMin: 42 },
  { st: "at_delivery", pu: stop("London Cold Storage", "800 Wellington Rd, London, ON", [42.98, -81.25]), de: stop("Columbus DC", "1500 Alum Creek Dr, Columbus, OH", [39.96, -82.99]), drv: 0, acc: -8, puAt: -7, deAt: -0.2 },
  { st: "in_transit", pu: stop("Detroit Steel", "2000 Rosa Parks Blvd, Detroit, MI", [42.337, -83.065]), de: stop("Chicago terminal", "3500 S Kedzie Ave, Chicago, IL", [41.81, -87.68]), f: 0.7, veh: "t104", drv: 1, acc: -4, puAt: -3.5, deAt: 0.5, late: 85 },
  { st: "delivered", pu: stop("Oshawa Assembly", "1000 Stevenson Rd S, Oshawa, ON", [43.9, -78.86]), de: stop("Pittsburgh Supply", "400 Penn Ave, Pittsburgh, PA", [40.44, -79.99]), drv: 1, acc: -30, puAt: -29, deAt: -22, ended: -22 },
  { st: "cancelled", pu: stop("Barrie Lumber", "50 Bayview Dr, Barrie, ON", [44.39, -79.69]), de: stop("Sudbury Hardware", "1200 Lasalle Blvd, Sudbury, ON", [46.49, -80.99]), drv: 2, created: -20, puAt: -10, deAt: 2, endedAt: -16 },
  { st: "declined", pu: stop("Niagara Winery", "4000 Victoria Ave, Niagara Falls, ON", [43.09, -79.07]), de: stop("Rochester Market", "280 N Union St, Rochester, NY", [43.16, -77.61]), drv: 3, created: -6, puAt: 18, deAt: 22, endedAt: -5 },
  { st: "invited", pu: stop("Guelph Foods", "300 Elmira Rd N, Guelph, ON", [43.55, -80.25]), de: stop("Indianapolis DC", "5300 W Raymond St, Indianapolis, IN", [39.77, -86.16]), drv: 4, created: -0.3, puAt: 48, deAt: 60 },
  { st: "delivered", pu: stop("Cambridge Parts", "75 Pinebush Rd, Cambridge, ON", [43.36, -80.31]), de: stop("Albany Depot", "50 Industrial Park Rd, Albany, NY", [42.65, -73.75]), drv: 0, acc: -80, puAt: -79, deAt: -70, ended: -70 }
];

// ---------- movement ----------
function timeline(src) {
  if (src.cache) return src.cache;
  const start = NOW - HISTORY_H * H;
  const [A, B] = src.route;
  const kph = src.kph ?? 95;
  const legMs = Math.max(25 * MIN, (distM(A, B) / (kph / 3.6)) * 1000);
  const st = src.state;
  let segs = [];
  if (st.kind === "offline") {
    segs.push({ kind: "park", at: A, t0: start, t1: NOW - st.hours * H });
  } else {
    let end;
    if (st.kind === "moving") {
      const t0 = NOW - st.f * legMs;
      segs.push({ kind: "drive", from: A, to: B, t0, t1: t0 + legMs });
      end = t0;
    } else {
      const m = st.mins * MIN;
      segs.push({ kind: st.kind === "idle" ? "idle" : "park", at: B, t0: NOW - m, t1: NOW });
      segs.push({ kind: "drive", from: A, to: B, t0: NOW - m - legMs, t1: NOW - m });
      end = NOW - m - legMs;
    }
    let place = A;
    let other = B;
    for (let n = 0; end > start; n++) {
      const rest = n % 2 === 0 ? 50 * MIN : 9 * H;
      segs.push({ kind: "rest", at: place, t0: end - rest, t1: end });
      end -= rest;
      segs.push({ kind: "drive", from: other, to: place, t0: end - legMs, t1: end });
      end -= legMs;
      [place, other] = [other, place];
    }
    segs = segs.reverse();
  }
  const pts = [];
  let last = -Infinity;
  const push = (p) => {
    if (p.t > last && p.t >= start && p.t <= NOW) {
      pts.push(p);
      last = p.t;
    }
  };
  for (const s of segs) {
    const endT = Math.min(s.t1, NOW);
    if (s.kind === "drive") {
      const hd = bearing(s.from, s.to);
      const point = (t) => {
        const [la, lo] = along(s.from, s.to, (t - s.t0) / (s.t1 - s.t0));
        return { t, la, lo, kph: Math.round(kph - 5 + 9 * Math.sin(t / 437_000)), hd, ign: true, mot: true };
      };
      for (let t = s.t0; t < endT; t += MIN) push(point(t));
      push(point(endT));
    } else {
      const idleFor = s.kind === "idle" ? Infinity : s.kind === "rest" ? 8 * MIN : 0;
      const step = st.kind === "offline" ? 60 * MIN : 15 * MIN;
      const point = (t) => ({ t, la: s.at[0], lo: s.at[1], kph: 0, hd: 0, ign: t - s.t0 < idleFor, mot: false });
      for (let t = s.t0; t < endT; t += t - s.t0 < idleFor ? 2 * MIN : step) push(point(t));
      push(point(endT));
    }
  }
  src.cache = pts;
  return pts;
}
function vehicleTimeline(v) {
  if (v.follow) {
    if (!v.cache) v.cache = timeline(VBY[v.follow]).map((p) => ({ ...p, la: p.la + 0.0003, lo: p.lo + 0.0003, ign: null }));
    return v.cache;
  }
  return timeline(v);
}
function dailyStats(pts, moves) {
  const days = new Map();
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const k = dayKey(b.t);
    const d = days.get(k) ?? { distance: 0, driving: 0, idle: 0, trips: 0, max: 0 };
    const dt = (b.t - a.t) / 1000;
    if (a.mot && b.mot) {
      d.distance += distM([a.la, a.lo], [b.la, b.lo]);
      d.driving += dt;
      d.max = Math.max(d.max, b.kph);
    } else if (a.ign && !a.mot) d.idle += dt;
    if (!a.mot && b.mot) d.trips += 1;
    days.set(k, d);
  }
  const out = [];
  for (let g = 0; g <= 60; g++) {
    const k = dayKey(NOW - g * 24 * H);
    const d = days.get(k);
    if (d) out.push({ day: k, ...d });
    else if (moves && new Date(k + "T12:00:00Z").getUTCDay() !== 0) out.push({ day: k, distance: 380000 + ((g * 7919) % 160000), driving: 16000 + ((g * 131) % 4000), idle: 1800, trips: 3, max: 103 });
    else out.push({ day: k, distance: 0, driving: 0, idle: 0, trips: 0, max: 0 });
  }
  return out;
}

/**
 * A demo driver's number at company `idx`: the first company keeps the listed numbers; every other
 * company gets its own, still +1 NPA 555-01xx (test numbers: the app fills in the code), so one
 * number is a driver at one demo company only. Skips the numbers kept for hand testing.
 */
const RESERVED_SUFFIXES = new Set(["90", "98", "99", ...DRIVERS.map((d) => d.phone.slice(-2))]);
const SUFFIX_POOL = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, "0")).filter((x) => !RESERVED_SUFFIXES.has(x));
function demoDriverPhone(base, idx, k) {
  if (idx === 0) return base;
  return `${base.slice(0, -2)}${SUFFIX_POOL[((idx - 1) * DRIVERS.length + k) % SUFFIX_POOL.length]}`;
}

// ---------- one company ----------
async function buildCompany(tx, plan, idx, hash, monthStart) {
  const locked = new Set(plan.locked_features ?? []);
  const L = plan.limits ?? {};
  const has = (f) => !locked.has(f);
  const gps = plan.modules.includes("gps");
  const loadsOn = plan.modules.includes("loads") && has("loads");
  const short = slugify(plan.name);
  const slug = `demo-plan-${short}`;
  const orgId = randomUUID();
  const orgName = `Demo · ${plan.name}`;
  const report = { plan: plan.name, company: orgName, logins: [], links: [], counts: {}, notes: [] };

  await insert(tx, "organizations", [
    {
      id: orgId,
      name: orgName,
      slug,
      unit_system: "imperial",
      time_zone: TZ,
      is_demo: true,
      signup_role: gps ? "fleet" : "broker",
      join_code: `DEMO${String.fromCharCode(65 + (idx % 26))}-${4821 + idx}`,
      contact_name: "Demo data",
      contact_email: `${slug}@example.com`,
      platform_notes: "Local demo company created by seed-demo-plans.mjs"
    }
  ]);
  const providerId = randomUUID();
  await insert(tx, "gps_providers", [{ id: providerId, organization_id: orgId, kind: "traccar", name: "Local", api_base_url: "http://localhost:8082" }]);

  // Plan (terms copied from the catalog, like the console does)
  await tx`insert into subscriptions (organization_id, plan_id, plan_name, modules, included_loads, extra_load_cents, monthly_fee_cents, per_tracker_cents, locked_features, limits, started_at, note)
    select ${orgId}, id, name, modules, included_loads, extra_load_cents, monthly_fee_cents, per_tracker_cents, locked_features, limits, ${at(-24 * 60)}, 'Demo data'
    from plans where id = ${plan.id}`;

  // Team logins
  const nMembers = Math.min(L.members ?? TEAM.length, TEAM.length);
  const users = [];
  for (const m of TEAM.slice(0, Math.max(1, nMembers))) {
    const id = randomUUID();
    const email = `demo-plan-${short}-${m.tag}@example.com`;
    users.push({ id, role: m.role, email, name: m.tag === "admin" ? `${plan.name} Admin` : m.name });
  }
  await insert(tx, "users", users.map((u) => ({ id: u.id, name: u.name, email: u.email, email_verified: true })));
  await insert(tx, "accounts", users.map((u) => ({ user_id: u.id, account_id: u.id, provider_id: "credential", password: hash })));
  await insert(tx, "memberships", users.map((u, i) => ({ user_id: u.id, organization_id: orgId, role: u.role, created_at: new Date(NOW - (100 - i) * MIN) })));
  report.logins = users.map((u) => `${u.role.padEnd(13)} ${u.email}`);
  const adminId = users[0].id;

  // Vehicles + trackers
  const nV = gps ? Math.min(L.vehicles ?? VEHICLES.length, VEHICLES.length) : 0;
  const vehicles = VEHICLES.slice(0, nV).map((v, i) => ({ ...v, id: randomUUID(), sort: i + 1 }));
  const nT = gps && has("gps_trackers") ? Math.min(L.trackers ?? nV, nV) : 0;
  const tracked = new Map();
  if (vehicles.length) {
    await insert(tx, "vehicles", vehicles.map((v) => ({
      id: v.id, organization_id: orgId, name: v.name, license_plate: v.plate, type: v.type, vin: v.vin, model_year: v.year, make: v.make, model: v.model,
      plate_region: "ON", fuel_type: v.type === "trailer" ? null : "diesel", unit_number: v.unit, odometer_km: v.odo ?? null, odometer_set_at: v.odo ? at(-1) : null, sort_order: v.sort
    })));
  }
  const devices = [];
  const assignments = [];
  const current = [];
  const history = [];
  const stats = [];
  vehicles.slice(0, nT).forEach((v, i) => {
    const id = randomUUID();
    const pts = vehicleTimeline(VBY[v.key]);
    const last = pts[pts.length - 1];
    tracked.set(v.key, { deviceId: id, vehicleId: v.id, last });
    devices.push({ id, organization_id: orgId, provider_id: providerId, external_device_id: `demo-${idx}-${v.key}`, imei: `35999${pad(idx, 2)}${pad(i, 2)}${pad(1015 + i * 8, 6)}`, model: v.type === "trailer" ? "NT28E" : "FTM880", name: v.name, status: "active", kind: "tracker", last_seen_at: new Date(last.t) });
    assignments.push({ organization_id: orgId, device_id: id, vehicle_id: v.id, assigned_at: at(-24 * 90) });
    current.push({ device_id: id, organization_id: orgId, latitude: last.la, longitude: last.lo, speed_kph: last.kph, heading_deg: last.hd, recorded_at: new Date(last.t), ignition: last.ign, motion: last.mot });
    for (const p of pts) history.push({ organization_id: orgId, device_id: id, vehicle_id: v.id, recorded_at: new Date(p.t), latitude: p.la, longitude: p.lo, speed_kph: p.kph, heading_deg: p.hd, ignition: p.ign, motion: p.mot });
    for (const d of dailyStats(pts, VBY[v.key].state?.kind !== "offline")) stats.push({ organization_id: orgId, device_id: id, day: d.day, time_zone: TZ, distance_m: Math.round(d.distance), driving_s: Math.round(d.driving), idle_s: Math.round(d.idle), trips: d.trips, max_speed_kph: Math.round(d.max) });
  });
  if (gps && !has("gps_trackers")) report.notes.push("GPS trackers are not in this plan: trucks show where the driver's phone is.");
  else if (gps && nT < nV) report.notes.push(`Only ${nT} tracker(s) allowed: ${nV - nT} vehicle(s) have no tracker.`);

  // Drivers (+ driver-app phones when a truck has no tracker). Each company gets its own demo
  // numbers (all in the 555-01xx test range), so a demo driver signs in to one company only.
  // Broker companies (no fleet) have no drivers of their own: their loads go to outside drivers.
  const nD = Math.min(L.drivers ?? DRIVERS.length, DRIVERS.length);
  const people = DRIVERS.slice(0, nD).map((d, k) => ({ ...d, phone: demoDriverPhone(d.phone, idx, k), id: randomUUID() }));
  const drivers = gps ? people : [];
  if (people.length) report.notes.push(`Driver app numbers (code fills in by itself): ${people.filter((d) => !d.inactive).map((d) => `${d.name} ${d.phone}`).join(", ")}${gps ? "" : " (outside drivers of this broker)"}`);
  const vById = Object.fromEntries(vehicles.map((v) => [v.key, v]));
  if (drivers.length) {
    await insert(tx, "drivers", drivers.map((d) => {
      const v = d.vehicle && vById[d.vehicle];
      return {
        id: d.id, organization_id: orgId, name: d.name, phone: d.phone, email: null, license_number: d.lic,
        license_expires_on: d.exp ?? new Date(NOW + (d.expDays ?? 365) * 24 * H).toISOString().slice(0, 10),
        vehicle_id: v ? v.id : null, assigned_at: v ? at(-24 * 17) : null, status: d.inactive ? "inactive" : "active", notes: null
      };
    }));
    const da = [];
    for (const d of drivers) {
      const v = d.vehicle && vById[d.vehicle];
      if (v) da.push({ organization_id: orgId, driver_id: d.id, vehicle_id: v.id, assigned_at: at(-24 * 17), unassigned_at: null });
    }
    if (vehicles.length > 1 && drivers.length > 1) {
      // Earlier truck swaps, so driver history has something to show.
      da.push({ organization_id: orgId, driver_id: drivers[0].id, vehicle_id: vehicles[1].id, assigned_at: at(-24 * 69), unassigned_at: at(-24 * 17) });
      da.push({ organization_id: orgId, driver_id: drivers[1].id, vehicle_id: vehicles[0].id, assigned_at: at(-24 * 69), unassigned_at: at(-24 * 17) });
    }
    if (da.length) await insert(tx, "driver_assignments", da);
  }
  if (gps && has("live_map")) {
    const phones = [];
    const status = [];
    for (const d of drivers) {
      if (d.inactive) continue;
      const v = d.vehicle && vById[d.vehicle];
      let src = null;
      if (v && !tracked.has(v.key)) src = VBY[v.key];
      else if (!v && d.phoneRoute) src = d.phoneRoute;
      if (!src) continue;
      const pts = timeline(src);
      const last = pts[pts.length - 1];
      const devId = randomUUID();
      phones.push({ d, devId, pts, last, vehicleId: v ? v.id : null });
      devices.push({ id: devId, organization_id: orgId, provider_id: providerId, external_device_id: `phone:${d.id}`, imei: `phone-${d.id}`, model: "Phone (driver app)", name: `${d.name}'s phone`, status: "active", kind: "phone", last_seen_at: new Date(last.t) });
      current.push({ device_id: devId, organization_id: orgId, latitude: last.la, longitude: last.lo, speed_kph: last.kph, heading_deg: last.hd, recorded_at: new Date(last.t), ignition: null, motion: last.mot });
      for (const p of pts) history.push({ organization_id: orgId, device_id: devId, vehicle_id: v ? v.id : null, recorded_at: new Date(p.t), latitude: p.la, longitude: p.lo, speed_kph: p.kph, heading_deg: p.hd, ignition: null, motion: p.mot });
      status.push({ driver_id: d.id, organization_id: orgId, battery_pct: 40 + ((d.name.length * 7) % 55), charging: d.name.length % 2 === 0, permission: "always", location_enabled: true, platform: d.name.length % 2 ? "android" : "ios", app_version: "2.2.0", signed_in: true, last_report_at: new Date(last.t), last_fix_at: new Date(last.t) });
    }
    if (phones.length) {
      report.notes.push(`${phones.length} driver(s) tracked by the driver app on their phone.`);
      await insert(tx, "gps_devices", devices.splice(0));
      for (const p of phones) await tx`update drivers set phone_device_id = ${p.devId} where id = ${p.d.id}`;
      await insert(tx, "driver_app_status", status);
    }
  }
  if (devices.length) await insert(tx, "gps_devices", devices);
  if (assignments.length) await insert(tx, "device_assignments", assignments);
  if (current.length) await insert(tx, "current_locations", current);
  if (history.length) await insert(tx, "location_history", history);
  if (stats.length) await insert(tx, "device_daily_stats", stats);
  if (nT) {
    await tx`insert into billable_trackers (organization_id, device_id, imei, period, first_seen_at)
      select d.organization_id, d.id, d.imei, to_char((now() - make_interval(months => g)) at time zone ${TZ}, 'YYYY-MM'), now() - make_interval(months => g)
      from gps_devices d, generate_series(0, 2) g where d.organization_id = ${orgId} and d.kind = 'tracker'`;
  }

  // Groups, zones, alerts, maintenance, renewals, reports, share link
  if (vehicles.length >= 3) {
    const groups = [
      { id: randomUUID(), name: "Long haul", members: ["t101", "t104", "t102", "t103"] },
      { id: randomUUID(), name: "Local delivery", members: ["t105", "t106"] },
      { id: randomUUID(), name: "Yard & trailers", members: ["t501", "t502"] }
    ];
    await insert(tx, "vehicle_groups", groups.map((g) => ({ id: g.id, organization_id: orgId, name: g.name })));
    const gm = groups.flatMap((g) => g.members.filter((k) => vById[k]).map((k) => ({ group_id: g.id, vehicle_id: vById[k].id, organization_id: orgId })));
    if (gm.length) await insert(tx, "vehicle_group_members", gm);
  }
  const zones = {};
  if (gps && has("zones")) {
    zones.yard = randomUUID();
    zones.dock = randomUUID();
    zones.chicago = randomUUID();
    await insert(tx, "geofences", [
      { id: zones.yard, organization_id: orgId, name: "Brampton Yard", kind: "circle", center_lat: 43.711, center_lon: -79.737, radius_m: 400, polygon: null, color: "#7c3aed" },
      { id: zones.dock, organization_id: orgId, name: "Buffalo cross-dock", kind: "circle", center_lat: 42.901, center_lon: -78.972, radius_m: 300, polygon: null, color: "#15803d" }
    ]);
    await insert(tx, "geofences", [{ id: zones.chicago, organization_id: orgId, name: "Chicago terminal", kind: "polygon", polygon: tx.json([[-87.7, 41.8], [-87.66, 41.8], [-87.66, 41.83], [-87.7, 41.83]]), color: "#0891b2" }]);
  }
  const alertRows = [];
  if (gps && has("alerts") && nT) {
    const rules = { speed: randomUUID(), offline: randomUUID(), ign: randomUUID(), enter: randomUUID(), exit: randomUUID() };
    const r = [
      { id: rules.speed, name: "Highway speed limit", type: "speeding", speed_kph: 105, offline_minutes: null, geofence_id: null, notify_email: true, active: true },
      { id: rules.offline, name: "Tracker offline", type: "device_offline", speed_kph: null, offline_minutes: 90, geofence_id: null, notify_email: false, active: true },
      { id: rules.ign, name: "Engine started", type: "ignition_on", speed_kph: null, offline_minutes: null, geofence_id: null, notify_email: false, active: false }
    ];
    if (zones.yard) {
      r.push({ id: rules.enter, name: "Yard entry", type: "geofence_enter", speed_kph: null, offline_minutes: null, geofence_id: zones.yard, notify_email: false, active: true });
      r.push({ id: rules.exit, name: "Yard exit", type: "geofence_exit", speed_kph: null, offline_minutes: null, geofence_id: zones.yard, notify_email: true, active: true });
    }
    await insert(tx, "alert_rules", r.map((x) => ({ ...x, organization_id: orgId, vehicle_id: null })));
    const ev = (rule, name, type, key, hours, lat, lon, details, ack) => {
      const t = tracked.get(key);
      if (!t || (rule === rules.enter || rule === rules.exit) && !zones.yard) return;
      alertRows.push({ organization_id: orgId, rule_id: rule, rule_name: name, type, device_id: t.deviceId, vehicle_id: t.vehicleId, occurred_at: at(hours), latitude: lat, longitude: lon, details: tx.json(details), acknowledged_at: ack ? at(hours + 1) : null });
    };
    ev(rules.speed, "Highway speed limit", "speeding", "t101", -0.1, 42.44, -79.33, { speedKph: 116, limitKph: 105 }, false);
    ev(rules.exit, "Yard exit", "geofence_exit", "t104", -0.8, 43.711, -79.737, { geofenceName: "Brampton Yard" }, false);
    ev(rules.offline, "Tracker offline", "device_offline", "t501", -3, 43.711, -79.737, { offlineMinutes: 95 }, false);
    ev(rules.enter, "Yard entry", "geofence_enter", "t103", -5, 43.711, -79.737, { geofenceName: "Brampton Yard" }, true);
    ev(rules.speed, "Highway speed limit", "speeding", "t102", -26, 41.9, -80.6, { speedKph: 112, limitKph: 105 }, true);
    ev(rules.ign, "Engine started", "ignition_on", "t105", -27, 42.9, -78.97, {}, true);
    ev(rules.speed, "Highway speed limit", "speeding", "t104", -50, 42.3, -84.9, { speedKph: 121, limitKph: 105 }, true);
  }
  if (gps && has("maintenance") && vehicles.length) {
    const items = [
      ["t101", "Oil change", 25000, 90, 95, 270000, "Synthetic 15W-40"],
      ["t101", "Tire rotation", 40000, null, 60, 262000, null],
      ["t101", "Annual safety inspection", null, 365, 300, null, "MTO annual"],
      ["t104", "Oil change", 25000, 90, 20, 150000, null],
      ["t102", "Brake inspection", 50000, 180, 200, 440000, "Check pads and drums"],
      ["t103", "DPF cleaning", null, 365, 340, null, null],
      ["t105", "Oil change", 25000, 90, 88, 590000, null],
      ["t502", "Reefer unit service", null, 180, 150, null, null]
    ].filter((x) => vById[x[0]]).map(([k, name, km, days, ago, odo, note]) => ({ id: randomUUID(), organization_id: orgId, vehicle_id: vById[k].id, name, interval_km: km, interval_days: days, last_service_at: at(-24 * ago), last_service_odometer_km: odo, note }));
    await insert(tx, "maintenance_items", items);
    const recs = items.filter((i) => i.name === "Oil change").flatMap((i) => [
      { organization_id: orgId, item_id: i.id, vehicle_id: i.vehicle_id, serviced_at: i.last_service_at, odometer_km: i.last_service_odometer_km, km_since_previous: 24800, note: "Done at Brampton shop" },
      { organization_id: orgId, item_id: i.id, vehicle_id: i.vehicle_id, serviced_at: new Date(i.last_service_at.getTime() - 90 * 24 * H), odometer_km: i.last_service_odometer_km ? i.last_service_odometer_km - 24800 : null, km_since_previous: 25100, note: null }
    ]);
    if (recs.length) await insert(tx, "maintenance_records", recs);
    const ren = [
      { organization_id: orgId, vehicle_id: vehicles[0].id, type: "registration", title: "Plate sticker renewal", due_date: new Date(NOW + 9 * 24 * H).toISOString().slice(0, 10), remind_days: 30, note: null },
      { organization_id: orgId, vehicle_id: (vehicles[1] ?? vehicles[0]).id, type: "insurance", title: "Truck insurance", due_date: new Date(NOW + 45 * 24 * H).toISOString().slice(0, 10), remind_days: 30, note: null },
      { organization_id: orgId, vehicle_id: null, type: "permit", title: "IFTA licence", due_date: new Date(NOW - 3 * 24 * H).toISOString().slice(0, 10), remind_days: 30, note: "Company-wide" }
    ];
    await insert(tx, "renewal_reminders", ren);
  }
  if (gps && has("reports") && has("emailed_reports")) {
    await insert(tx, "report_schedules", [{ organization_id: orgId, name: "Weekly fleet summary", frequency: "weekly", time_zone: TZ, send_hour: 7, weekday: 1, device_ids: null, recipient_user_ids: tx.json([adminId]), attach_csv: true, active: true, created_by: adminId }]);
  }
  if (tracked.has("t101")) {
    const t = newToken();
    await insert(tx, "share_links", [{ organization_id: orgId, vehicle_id: tracked.get("t101").vehicleId, token_hash: sha(t), label: "Customer: Buffalo DC", expires_at: at(24), created_by: adminId, view_count: 3, last_viewed_at: at(-0.5) }]);
    report.links.push(`Live link for Truck 101 (24 h): ${ORIGIN}/share#${t}`);
  }

  // Loads
  let nLoads = 0;
  if (loadsOn) {
    const max = L.loadsPerMonth;
    const thisMonth = LOADS.slice(0, max === undefined ? LOADS.length : Math.max(0, max - 1));
    const prev = [3, 7, 11].map((k, j) => ({ ...LOADS[k], st: "delivered", prevMonth: j }));
    const activeDrivers = people.filter((d) => !d.inactive);
    const loadRows = [];
    const events = [];
    const pings = [];
    const prefix = gps ? "PO" : "LD";
    const all = [...thisMonth.map((t, k) => ({ ...t, ref: `${prefix}-${4460 + k}` })), ...prev.map((t, j) => ({ ...t, ref: `${prefix}-${4390 + j}` }))];
    for (const t of all) {
      const id = randomUUID();
      // Times (hours from now). Previous-month loads are moved back to before this month started.
      let shift = 0;
      if (t.prevMonth !== undefined) shift = (monthStart - NOW) / H - 24 * (4 + t.prevMonth * 6) - (t.deAt ?? 0);
      const h = (x) => (x === undefined || x === null ? null : at(x + shift));
      const created = t.created ?? Math.min(t.acc ?? 0, t.puAt ?? 0) - 1.5;
      let createdAt = h(created);
      if (t.prevMonth === undefined && createdAt.getTime() < monthStart) createdAt = new Date(monthStart + H);
      const tv = t.veh && tracked.get(t.veh);
      const mode = tv ? "vehicle" : "phone";
      const accepted = ["tracking", "at_pickup", "in_transit", "at_delivery", "delivered"].includes(t.st);
      let acceptedAt = accepted ? (mode === "vehicle" ? createdAt : h(t.acc)) : null;
      if (acceptedAt && acceptedAt < createdAt) acceptedAt = new Date(createdAt.getTime() + 5 * MIN);
      const ended = t.st === "delivered" ? h(t.ended ?? t.deAt) : t.st === "cancelled" || t.st === "declined" ? h(t.endedAt) : null;
      // Where the load is now
      let pos = null;
      if (t.st === "in_transit") pos = tv ? [tv.last.la, tv.last.lo] : along(t.pu.pos, t.de.pos, t.f ?? 0.5);
      else if (t.st === "at_pickup") pos = t.pu.pos;
      else if (t.st === "tracking") pos = [t.pu.pos[0] + 0.12, t.pu.pos[1] + 0.18];
      else if (t.st === "at_delivery" || t.st === "delivered") pos = t.de.pos;
      const posAt = pos ? (t.st === "delivered" ? ended : t.noSignalMin ? at(-t.noSignalMin / 60) : tv ? new Date(tv.last.t) : at(-1 / 60)) : null;
      const drv = activeDrivers[(t.drv ?? 0) % Math.max(1, activeDrivers.length)];
      const driverToken = newToken();
      const shipperToken = has("shipper_links") && !["cancelled", "declined"].includes(t.st) ? newToken() : null;
      const carrier = gps ? orgName : CARRIERS[(t.drv ?? 0) % CARRIERS.length];
      loadRows.push({
        id, organization_id: orgId, reference: t.ref, status: t.st, carrier_name: carrier, driver_name: drv?.name ?? "Sam Patel", driver_phone: drv?.phone ?? "+14165550190",
        // Under way: past the pickup, heading to stop 1 (the delivery), as tracking sets it (advanceRoute).
        stop_index: ["in_transit", "at_delivery", "delivered"].includes(t.st) ? 1 : 0,
        tracking_mode: mode, vehicle_id: tv ? tv.vehicleId : null, notes: t.st === "invited" ? "Driver gets a text with the tracking link." : null,
        pickup_name: t.pu.name, pickup_address: t.pu.address, pickup_lat: t.pu.pos[0], pickup_lon: t.pu.pos[1], pickup_appointment_at: h(t.puAt),
        delivery_name: t.de.name, delivery_address: t.de.address, delivery_lat: t.de.pos[0], delivery_lon: t.de.pos[1], delivery_appointment_at: h(t.deAt),
        driver_token_hash: sha(driverToken), shipper_token_hash: shipperToken ? sha(shipperToken) : null,
        invite_sent_at: mode === "phone" ? new Date(createdAt.getTime() + MIN) : null, accepted_at: acceptedAt, consent_user_agent: acceptedAt && mode === "phone" ? "Demo phone" : null,
        ended_at: ended, last_lat: pos ? pos[0] : null, last_lon: pos ? pos[1] : null, last_accuracy_m: pos ? 12 : null,
        last_speed_kph: t.st === "in_transit" ? (tv ? tv.last.kph : 94) : pos ? 0 : null, last_position_at: posAt,
        late_alert_target: null, created_by: adminId, created_at: createdAt, updated_at: posAt ?? createdAt
      });
      if (t.prevMonth === undefined && ["in_transit", "at_pickup", "invited"].includes(t.st) && report.links.length < 6) {
        if (mode === "phone") report.links.push(`${t.ref} driver link (${t.st}): ${ORIGIN}/d#${driverToken}`);
        if (shipperToken) report.links.push(`${t.ref} shipper link (${t.st}): ${ORIGIN}/track#${shipperToken}`);
      }
      // Timeline
      const evs = [["created", createdAt, null]];
      if (mode === "phone") evs.push(["invite_sent", new Date(createdAt.getTime() + MIN), null]);
      if (t.st === "declined") evs.push(["declined", ended, null]);
      if (t.st === "cancelled") evs.push(["cancelled", ended, null]);
      if (acceptedAt && mode === "phone") evs.push(["accepted", acceptedAt, null]);
      const order = ["tracking", "at_pickup", "in_transit", "at_delivery", "delivered"];
      const reached = order.indexOf(t.st);
      const puT = h(t.puAt);
      const deT = h(t.deAt);
      if (reached >= 1) evs.push(["arrived_pickup", reached === 1 ? at(-0.4 + shift) : new Date(Math.min(puT.getTime(), NOW)), t.pu.pos]);
      if (reached >= 2) evs.push(["departed_pickup", reached === 2 ? new Date(Math.min(puT.getTime() + 0.8 * H, NOW - 10 * MIN)) : new Date(puT.getTime() + 0.8 * H), t.pu.pos]);
      if (reached >= 3) evs.push(["arrived_delivery", reached === 3 ? at(-0.3 + shift) : deT, t.de.pos]);
      if (reached >= 4) evs.push(["delivered", ended, t.de.pos]);
      for (const [type, when, p] of evs) events.push({ organization_id: orgId, load_id: id, type, at: when, actor_user_id: type === "created" || type === "cancelled" ? adminId : null, latitude: p ? p[0] : null, longitude: p ? p[1] : null, detail: tx.json(type === "created" || type === "cancelled" ? {} : { automatic: true }) });
      // Phone positions (vehicle loads use the truck's own history)
      if (mode === "phone" && acceptedAt && pos) {
        const endT = (ended ?? posAt ?? at(0)).getTime();
        const startT = acceptedAt.getTime();
        const n = Math.min(120, Math.max(2, Math.round((endT - startT) / (5 * MIN))));
        const from = t.st === "tracking" ? [t.pu.pos[0] + 0.3, t.pu.pos[1] + 0.4] : t.pu.pos;
        for (let i = 0; i <= n; i++) {
          const f = i / n;
          const atPickup = t.st === "at_pickup";
          const [la, lo] = atPickup ? [t.pu.pos[0] + 0.0004 * Math.sin(i), t.pu.pos[1] + 0.0004 * Math.cos(i)] : along(from, pos, f);
          pings.push({ organization_id: orgId, load_id: id, recorded_at: new Date(startT + (endT - startT) * f), latitude: la, longitude: lo, accuracy_m: 10 + (i % 7), speed_kph: atPickup || i === n && t.st !== "in_transit" ? 0 : 88 + (i % 9), heading_deg: bearing(from, pos), source: "app" });
        }
      }
      // Load alerts
      if (has("alerts") && t.prevMonth === undefined) {
        const la = (type, when, p, details) => alertRows.push({ organization_id: orgId, rule_id: null, rule_name: `Load ${t.ref}`, type, device_id: null, vehicle_id: tv ? tv.vehicleId : null, occurred_at: when, latitude: p ? p[0] : null, longitude: p ? p[1] : null, details: tx.json({ loadId: id, reference: t.ref, ...details }), acknowledged_at: null });
        if (t.late) la("load_late", at(-0.25), pos, { target: "delivery", lateByMinutes: t.late, etaAt: at(0.5 + t.late / 60).toISOString() });
        if (t.st === "at_pickup") la("load_arrived", at(-0.4), t.pu.pos, { stop: "pickup" });
        if (t.st === "at_delivery") la("load_arrived", at(-0.3), t.de.pos, { stop: "delivery" });
        if (t.st === "delivered" && t.ended > -48) la("load_delivered", ended, t.de.pos, {});
        if (t.noSignalMin) la("load_no_signal", at(-0.05), pos, { minutes: t.noSignalMin });
      }
    }
    await insert(tx, "loads", loadRows);
    await insert(tx, "load_events", events);
    if (pings.length) await insert(tx, "load_pings", pings);
    await tx`insert into billable_loads (organization_id, load_id, reference, period, counted_at)
      select organization_id, id, reference, to_char(accepted_at at time zone ${TZ}, 'YYYY-MM'), accepted_at from loads where organization_id = ${orgId} and accepted_at is not null`;
    // Two invoices to the company's customers (made-up details), so the Invoices page isn't empty: one paid, one unpaid.
    if (has("invoicing")) {
      const from = { name: orgName, address: "100 Example Road\nSpringfield, ON N0N 0N0", phone: "555-0100", email: "billing@example.com" };
      const pay = "E-transfer: billing@example.com\nDemo Bank, account 0000000 (sample only)";
      await tx`insert into company_invoice_settings (organization_id, prefix, next_number, address, phone, email, payment_instructions)
        values (${orgId}, 'DEMO', 3, ${from.address}, ${from.phone}, ${from.email}, ${pay})`;
      await tx`insert into company_invoices (organization_id, load_id, load_reference, number, status, issue_date, due_date, currency, bill_to_name, bill_to_address, from_company, line_items, subtotal_cents, total_cents, payment_instructions, paid_at, created_by)
        select l.organization_id, l.id, l.reference, 'DEMO-' || lpad(l.n::text, 4, '0'), case when l.n = 1 then 'paid' else 'unpaid' end,
          (now() at time zone ${TZ})::date - 12, (now() at time zone ${TZ})::date + 18, 'CAD', coalesce(l.customer_name, 'Sample Logistics Ltd.'), E'PO Box 1\nExampleville, ON N0N 0N0', ${tx.json(from)},
          jsonb_build_array(jsonb_build_object('description', 'Freight: ' || coalesce(l.pickup_name, 'Pickup') || ' → ' || coalesce(l.delivery_name, 'Delivery'), 'reference', l.reference, 'date', to_char((l.created_at at time zone ${TZ})::date, 'YYYY-MM-DD'), 'quantity', 1, 'unitCents', 185000 + l.n * 20000, 'amountCents', 185000 + l.n * 20000)),
          185000 + l.n * 20000, 185000 + l.n * 20000, ${pay}, case when l.n = 1 then now() - interval '3 days' end, ${adminId}
        from (select *, row_number() over (order by created_at, id) as n from loads where organization_id = ${orgId} order by created_at, id limit 2) l`;
    }
    nLoads = thisMonth.length;
    if (max !== undefined) report.notes.push(`${nLoads} of ${max} loads used this month (one left to try the limit).`);
  } else if (plan.modules.includes("loads")) report.notes.push("Loads are locked in this plan.");
  if (alertRows.length) await insert(tx, "alert_events", alertRows);

  report.counts = { vehicles: vehicles.length, trackers: nT, drivers: drivers.length, members: users.length, loadsThisMonth: nLoads, alerts: alertRows.length, historyPoints: history.length };
  if (locked.size) report.notes.push(`Locked in this plan: ${[...locked].join(", ")}`);
  const lim = Object.entries(L).map(([k, v]) => `${k} ${v}`).join(", ");
  if (lim) report.notes.push(`Limits: ${lim}`);
  return report;
}

// ---------- run ----------
try {
  const plans = await sql`select id, name, modules::text[] as modules, locked_features, limits, active, visibility from plans order by sort_order, name`;
  if (!plans.length) throw new Error("No plans found. Run the app's migrations first (pnpm db:migrate).");
  const [{ ms }] = await sql`select (date_trunc('month', now() at time zone ${TZ}) at time zone ${TZ}) as ms`;
  const monthStart = new Date(ms).getTime();
  const hash = await hashPassword(PASSWORD);

  say(`Building ${plans.length} demo companies (one per plan)...`);
  await sql`delete from organizations where slug like 'demo-plan-%'`;
  await sql`delete from users where email like 'demo-plan-%@example.com'`;
  await sql`delete from rate_limits`.catch(() => undefined);

  const reports = [];
  for (const [i, plan] of plans.entries()) {
    const r = await sql.begin((tx) => buildCompany(tx, plan, i, hash, monthStart));
    reports.push(r);
    say(`  OK  ${r.company.padEnd(34)} ${r.counts.vehicles} vehicles, ${r.counts.trackers} trackers, ${r.counts.drivers} drivers, ${r.counts.loadsThisMonth} loads, ${r.counts.alerts} alerts`);
  }

  // Local platform super admin (Platform console: customers, plans, devices, billing...).
  const SUPER = "demo-plan-superadmin@example.com";
  await sql.begin(async (tx) => {
    const [u] = await tx`insert into users (name, email, email_verified, is_super_admin) values ('Super Admin (local)', ${SUPER}, true, true) returning id`;
    await tx`insert into accounts (user_id, account_id, provider_id, password) values (${u.id}, ${u.id}, 'credential', ${hash})`;
  });
  say(`  OK  Super admin                         ${SUPER}`);

  const lines = [
    "RIO GPS - LOCAL DEMO LOGINS (your laptop only, never production)",
    `Open: ${ORIGIN}`,
    `Password for EVERY demo login: ${PASSWORD}`,
    "",
    `SUPER ADMIN (platform console): ${SUPER}`,
    `Made: ${new Date().toLocaleString("en-CA", { timeZone: TZ })} (re-run "RIO GPS: Load demo data (all plans)" to refresh positions)`,
    "Sign out first, then sign in with the login of the plan you want to check. Each company shows that plan's menu, locks and limits.",
    ""
  ];
  for (const r of reports) {
    lines.push("=".repeat(78), `PLAN: ${r.plan}`, `Company: ${r.company}`, "Logins:");
    for (const l of r.logins) lines.push(`  ${l}`);
    lines.push(`Inside: ${r.counts.vehicles} vehicles, ${r.counts.trackers} GPS trackers, ${r.counts.drivers} drivers, ${r.counts.members} team members, ${r.counts.loadsThisMonth} loads this month, ${r.counts.alerts} alerts`);
    for (const n of r.notes) lines.push(`  - ${n}`);
    if (r.links.length) {
      lines.push("Links to try:");
      for (const l of r.links) lines.push(`  ${l}`);
    }
    lines.push("");
  }
  writeFileSync(outFile("demo-logins.txt"), lines.join("\n"));
  say("");
  say(`Done. Every demo login uses the password: ${PASSWORD}`);
  say("All logins and links: Claude outputs\\demo-logins.txt");
} catch (e) {
  say("\nFAILED:", e.message, e.detail ?? "", e.where ?? "");
  say("Is Docker Desktop running and did 'RIO GPS: Start local' finish?");
  process.exitCode = 1;
} finally {
  await sql.end();
  writeFileSync(outFile("seed-demo-log.txt"), logLines.join("\n"));
}
