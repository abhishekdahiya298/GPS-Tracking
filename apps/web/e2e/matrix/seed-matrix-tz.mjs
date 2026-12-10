// LOCAL ONLY (test matrix): adds one realistic multi-time-zone company for the cross-surface tests.
//
//   Company "Matrix Pacific Freight": zone America/Los_Angeles, miles, plan RIO Complete.
//   Pickups in California (Pacific), deliveries in New Jersey / Pennsylvania (Eastern), one
//   multi-stop load through Nevada (Pacific) and Illinois (Central). Some appointments already
//   passed, some in the future, one ETA-late; truck-tracked and phone-tracked loads.
//
// Logins: matrix-tz-{admin,manager,dispatch,viewer}@example.com / Demo@2026.
// Writes e2e/matrix/.seed.json (ids and the exact appointment instants) for the specs.
// Re-run any time: it deletes and rebuilds only this company.
//
//   cd apps/web && node e2e/matrix/seed-matrix-tz.mjs
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import postgres from "postgres";
import { hashPassword } from "better-auth/crypto";

const url = process.env.RIO_DATABASE_URL;
if (!url || !/localhost|127\.0\.0\.1/.test(url)) {
  console.error("Refusing to run: RIO_DATABASE_URL is not a local database.");
  process.exit(1);
}
const sql = postgres(url, { max: 1, onnotice: () => {} });
const NOW = Date.now();
const H = 3_600_000;
const at = (h) => new Date(NOW + h * H);
const sha = (t) => createHash("sha256").update(t).digest("hex");
const tok = () => randomBytes(32).toString("base64url");
const TZ = "America/Los_Angeles";
const SLUG = "matrix-tz-pacific";
const PASSWORD = "Demo@2026";

/** The UTC instant of a wall-clock time in a zone ("2026-12-11", "10:30", "America/New_York"). */
function wallToUtc(day, hm, zone) {
  const guess = new Date(`${day}T${hm}:00Z`);
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(guess).map((p) => [p.type, p.value]));
    const seen = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
    const want = Date.parse(`${day}T${hm}:00Z`);
    guess.setTime(guess.getTime() + (want - seen));
  }
  return guess;
}
const dayIn = (ms, zone) => new Date(ms).toLocaleDateString("en-CA", { timeZone: zone });

const P = {
  fontana: { name: "Fontana Cross-dock", address: "13000 Santa Ana Ave, Fontana, CA 92337", pos: [34.0922, -117.435] },
  ontario: { name: "Ontario Produce", address: "1500 S Archibald Ave, Ontario, CA 91761", pos: [34.0436, -117.5737] },
  losAngeles: { name: "LA Port Terminal", address: "2500 Navy Way, San Pedro, CA 90731", pos: [33.7361, -118.2722] },
  stockton: { name: "Stockton Grain", address: "2201 W Washington St, Stockton, CA 95203", pos: [37.95, -121.3] },
  reno: { name: "Reno Hub", address: "555 Packer Way, Sparks, NV 89431", pos: [39.53, -119.74] },
  chicago: { name: "Chicago Rail Yard", address: "3500 S Kedzie Ave, Chicago, IL 60632", pos: [41.81, -87.68] },
  pittsburgh: { name: "Pittsburgh Supply", address: "400 Penn Ave, Pittsburgh, PA 15222", pos: [40.44, -79.99] },
  newark: { name: "Newark Receiving", address: "1 Port St, Newark, NJ 07114", pos: [40.6895, -74.1745] },
  philadelphia: { name: "Philly Foods DC", address: "3301 S Galloway St, Philadelphia, PA 19148", pos: [39.905, -75.155] },
  edison: { name: "Edison Market", address: "1000 Route 1, Edison, NJ 08817", pos: [40.52, -74.39] },
  allentown: { name: "Allentown Cold Storage", address: "7000 Snowdrift Rd, Allentown, PA 18106", pos: [40.57, -75.56] },
  trenton: { name: "Trenton Supply", address: "100 Lalor St, Trenton, NJ 08611", pos: [40.2, -74.76] }
};

// The exact case reported on 2026-12-10: a delivery at 10:30 AM Eastern, company in Pacific.
const tomorrowEast = dayIn(NOW + 26 * H, "America/New_York");
const appt1030 = wallToUtc(tomorrowEast, "10:30", "America/New_York");
// Spring-forward day (Eastern): 2027-03-14, 10:30 AM EDT; and the day after fall-back (2027-11-08) for EST.
const dstAppt = wallToUtc("2027-03-14", "10:30", "America/New_York");

try {
  const [plan] = await sql`select id from plans where name = 'RIO Complete'`;
  if (!plan) throw new Error("Plan 'RIO Complete' not found: run migrations and the demo seed first.");
  await sql`delete from organizations where slug = ${SLUG}`;
  await sql`delete from users where email like 'matrix-tz-%@example.com'`;
  await sql`delete from rate_limits`.catch(() => undefined);
  const hash = await hashPassword(PASSWORD);
  const out = await sql.begin(async (tx) => {
    const orgId = randomUUID();
    await tx`insert into organizations ${tx({ id: orgId, name: "Matrix Pacific Freight", slug: SLUG, unit_system: "imperial", time_zone: TZ, is_demo: true, signup_role: "fleet", join_code: "MTZP-7001", contact_name: "Test matrix", contact_email: "matrix-tz@example.com" })}`;
    await tx`insert into subscriptions (organization_id, plan_id, plan_name, modules, included_loads, extra_load_cents, monthly_fee_cents, per_tracker_cents, locked_features, limits, started_at, note)
      select ${orgId}, id, name, modules, included_loads, extra_load_cents, monthly_fee_cents, per_tracker_cents, locked_features, limits, ${at(-24 * 30)}, 'Test matrix' from plans where id = ${plan.id}`;
    const providerId = randomUUID();
    await tx`insert into gps_providers ${tx({ id: providerId, organization_id: orgId, kind: "traccar", name: "Local", api_base_url: "http://localhost:8082" })}`;
    const roles = [["ORG_ADMIN", "admin", "Pacific Admin"], ["FLEET_MANAGER", "manager", "Morgan Lee"], ["DISPATCHER", "dispatch", "Riley Chen"], ["VIEWER", "viewer", "Sam Ortiz"]];
    const users = {};
    for (const [role, tag, name] of roles) {
      const id = randomUUID();
      users[tag] = id;
      const email = `matrix-tz-${tag}@example.com`;
      await tx`insert into users ${tx({ id, name, email, email_verified: true })}`;
      await tx`insert into accounts ${tx({ user_id: id, account_id: id, provider_id: "credential", password: hash })}`;
      await tx`insert into memberships ${tx({ user_id: id, organization_id: orgId, role })}`;
    }
    // Vehicles: 701 and 702 have trackers; 703 has none (its driver's phone follows it).
    const V = {
      t701: { id: randomUUID(), name: "Truck 701", plate: "MTZ 701", pos: [40.27, -76.88], kph: 97, hd: 80 }, // Harrisburg PA, eastbound
      t702: { id: randomUUID(), name: "Truck 702", plate: "MTZ 702", pos: [41.6, -93.6], kph: 99, hd: 85 }, // Des Moines IA, to Chicago
      t703: { id: randomUUID(), name: "Truck 703", plate: "MTZ 703", pos: null }
    };
    let sort = 1;
    for (const v of Object.values(V)) {
      await tx`insert into vehicles ${tx({ id: v.id, organization_id: orgId, name: v.name, license_plate: v.plate, type: "semi", make: "Freightliner", model: "Cascadia", model_year: 2023, plate_region: "CA", fuel_type: "diesel", unit_number: v.name.slice(-3), sort_order: sort++ })}`;
    }
    const devices = {};
    for (const [k, v] of Object.entries(V)) {
      if (!v.pos) continue;
      const id = randomUUID();
      devices[k] = id;
      const seen = at(-1 / 60);
      await tx`insert into gps_devices ${tx({ id, organization_id: orgId, provider_id: providerId, external_device_id: `matrix-${k}`, imei: `3599990700${k.slice(1)}0`, model: "FTM880", name: v.name, status: "active", kind: "tracker", last_seen_at: seen })}`;
      await tx`insert into device_assignments ${tx({ organization_id: orgId, device_id: id, vehicle_id: v.id, assigned_at: at(-24 * 60) })}`;
      await tx`insert into current_locations ${tx({ device_id: id, organization_id: orgId, latitude: v.pos[0], longitude: v.pos[1], speed_kph: v.kph, heading_deg: v.hd, recorded_at: seen, ignition: true, motion: true })}`;
      const hist = [];
      for (let m = 60; m >= 1; m--) hist.push({ organization_id: orgId, device_id: id, vehicle_id: v.id, recorded_at: at(-m / 60), latitude: v.pos[0] - m * 0.0008, longitude: v.pos[1] - m * 0.025, speed_kph: v.kph, heading_deg: v.hd, ignition: true, motion: true });
      await tx`insert into location_history ${tx(hist)}`;
    }
    // Drivers (+1 310 555-018x test numbers, unique to this company).
    const D = {
      carlos: { id: randomUUID(), name: "Carlos Mendez", phone: "+13105550181", vehicle: "t701" },
      aisha: { id: randomUUID(), name: "Aisha Khan", phone: "+13105550182", vehicle: "t703" },
      ben: { id: randomUUID(), name: "Ben Park", phone: "+13105550183", vehicle: null },
      dana: { id: randomUUID(), name: "Dana Wu", phone: "+13105550184", vehicle: "t702" }
    };
    for (const d of Object.values(D)) {
      const v = d.vehicle ? V[d.vehicle] : null;
      await tx`insert into drivers ${tx({ id: d.id, organization_id: orgId, name: d.name, phone: d.phone, license_number: `CA-${d.phone.slice(-4)}`, license_expires_on: "2028-06-30", vehicle_id: v ? v.id : null, assigned_at: v ? at(-24 * 20) : null, status: "active" })}`;
      if (v) await tx`insert into driver_assignments ${tx({ organization_id: orgId, driver_id: d.id, vehicle_id: v.id, assigned_at: at(-24 * 20), unassigned_at: null })}`;
    }
    // Phones for Aisha (Truck 703, no tracker) and Ben (no truck): driver app sharing.
    const phonePos = { aisha: [40.44, -80.2], ben: [39.96, -82.99] };
    for (const k of ["aisha", "ben"]) {
      const d = D[k];
      const devId = randomUUID();
      await tx`insert into gps_devices ${tx({ id: devId, organization_id: orgId, provider_id: providerId, external_device_id: `phone:${d.id}`, imei: `phone-${d.id}`, model: "Phone (driver app)", name: `${d.name}'s phone`, status: "active", kind: "phone", last_seen_at: at(-2 / 60) })}`;
      await tx`insert into current_locations ${tx({ device_id: devId, organization_id: orgId, latitude: phonePos[k][0], longitude: phonePos[k][1], speed_kph: 95, heading_deg: 90, recorded_at: at(-2 / 60), ignition: null, motion: true })}`;
      await tx`update drivers set phone_device_id = ${devId} where id = ${d.id}`;
      await tx`insert into driver_app_status ${tx({ driver_id: d.id, organization_id: orgId, battery_pct: 71, charging: false, permission: "always", location_enabled: true, platform: "android", app_version: "3.0.1", signed_in: true, last_report_at: at(-2 / 60), last_fix_at: at(-2 / 60) })}`;
    }

    const loads = [];
    const L = (o) => loads.push(o);
    // 1. Truck-tracked, in transit, delivery Newark tomorrow 10:30 AM Eastern (THE reported case).
    L({ key: "L1", ref: "MTZ-1001", status: "in_transit", mode: "vehicle", veh: "t701", drv: "carlos", pu: P.fontana, puAt: at(-40), de: P.newark, deAt: appt1030, stopIndex: 1, pos: V.t701.pos, kph: 97, posAt: at(-1 / 60), accepted: at(-42) });
    // 2. Phone-tracked (Truck 703 has no tracker), delivery Philadelphia in 1 h, truck ~300 mi away: ETA late.
    L({ key: "L2", ref: "MTZ-1002", status: "in_transit", mode: "phone", veh: "t703", drv: "aisha", pu: P.ontario, puAt: at(-44), de: P.philadelphia, deAt: at(1), stopIndex: 1, pos: phonePos.aisha, kph: 95, posAt: at(-2 / 60), accepted: at(-46) });
    // 3. Phone-tracked, delivery appointment 2 h ago, still in Ohio: missed / late.
    L({ key: "L3", ref: "MTZ-1003", status: "in_transit", mode: "phone", veh: null, drv: "ben", pu: P.losAngeles, puAt: at(-50), de: P.edison, deAt: at(-2), stopIndex: 1, pos: phonePos.ben, kph: 95, posAt: at(-2 / 60), accepted: at(-52) });
    // 4. Invited (not started): pickup LA tomorrow (Pacific), delivery Allentown in 3 days at 10:30 AM Eastern.
    L({ key: "L4", ref: "MTZ-1004", status: "invited", mode: "phone", veh: null, drv: "ben", pu: P.losAngeles, puAt: at(20), de: P.allentown, deAt: wallToUtc(dayIn(NOW + 72 * H, "America/New_York"), "10:30", "America/New_York"), stopIndex: 0 });
    // 5. Multi-stop (truck 702): Stockton → Reno (Pacific) → Chicago (Central) → Pittsburgh → Newark (Eastern). Heading to Chicago.
    L({ key: "L5", ref: "MTZ-1005", status: "in_transit", mode: "vehicle", veh: "t702", drv: "dana", pu: P.stockton, puAt: at(-30), de: P.newark, deAt: at(34), stopIndex: 2, pos: V.t702.pos, kph: 99, posAt: at(-1 / 60), accepted: at(-31),
      extra: [
        { kind: "pickup", ...P.reno, appointmentAt: at(-24).toISOString(), number: "RN-55", timeZone: null },
        { kind: "delivery", ...P.chicago, appointmentAt: at(6).toISOString(), number: "CH-12", timeZone: "America/Chicago" },
        { kind: "delivery", ...P.pittsburgh, appointmentAt: at(20).toISOString(), number: null, timeZone: null }
      ] });
    // 6. Delivered 1 h late (Trenton, appointment 30 h ago).
    L({ key: "L6", ref: "MTZ-1006", status: "delivered", mode: "vehicle", veh: "t701", drv: "carlos", pu: P.fontana, puAt: at(-90), de: P.trenton, deAt: at(-30), stopIndex: 1, ended: at(-29), pos: P.trenton.pos, kph: 0, posAt: at(-29), accepted: at(-92) });
    // 7. Invited, delivery on the US spring-forward day (2027-03-14 10:30 AM EDT).
    L({ key: "L7", ref: "MTZ-1007", status: "invited", mode: "phone", veh: null, drv: "aisha", pu: P.ontario, puAt: new Date(dstAppt.getTime() - 70 * H), de: P.newark, deAt: dstAppt, stopIndex: 0 });
    // 8. Cancelled.
    L({ key: "L8", ref: "MTZ-1008", status: "cancelled", mode: "phone", veh: null, drv: "ben", pu: P.losAngeles, puAt: at(-10), de: P.trenton, deAt: at(40), stopIndex: 0, ended: at(-9) });

    const ids = {};
    for (const l of loads) {
      const id = randomUUID();
      ids[l.key] = { id, ref: l.ref };
      const d = D[l.drv];
      const extra = (l.extra ?? []).map((s) => ({ kind: s.kind, name: s.name, address: s.address, latitude: s.pos[0], longitude: s.pos[1], radiusM: 500, appointmentAt: s.appointmentAt, number: s.number, timeZone: s.timeZone }));
      const created = new Date(Math.min(l.puAt.getTime(), NOW) - 3 * H);
      await tx`insert into loads ${tx({
        id, organization_id: orgId, reference: l.ref, status: l.status, carrier_name: "Matrix Pacific Freight", customer_name: "Acme Grocers",
        pickup_number: `PU-${l.ref.slice(-4)}`, delivery_number: `DL-${l.ref.slice(-4)}`, cancel_reason: l.status === "cancelled" ? "Customer cancelled" : null,
        driver_name: d.name, driver_phone: d.phone, tracking_mode: l.mode, vehicle_id: l.veh ? V[l.veh].id : null,
        intermediate_stops: tx.json(extra), stop_index: l.stopIndex,
        pickup_name: l.pu.name, pickup_address: l.pu.address, pickup_lat: l.pu.pos[0], pickup_lon: l.pu.pos[1], pickup_appointment_at: l.puAt,
        delivery_name: l.de.name, delivery_address: l.de.address, delivery_lat: l.de.pos[0], delivery_lon: l.de.pos[1], delivery_appointment_at: l.deAt,
        driver_token_hash: sha(tok()), shipper_token_hash: sha(tok()),
        invite_sent_at: l.mode === "phone" ? new Date(created.getTime() + 60_000) : null, accepted_at: l.accepted ?? null, consent_user_agent: l.accepted && l.mode === "phone" ? "Matrix phone" : null,
        ended_at: l.ended ?? null, last_lat: l.pos ? l.pos[0] : null, last_lon: l.pos ? l.pos[1] : null, last_accuracy_m: l.pos ? 10 : null, last_speed_kph: l.pos ? l.kph : null, last_position_at: l.posAt ?? null,
        created_by: users.admin, created_at: created, updated_at: l.posAt ?? created
      })}`;
      const ev = [["created", created, null]];
      if (l.mode === "phone") ev.push(["invite_sent", new Date(created.getTime() + 60_000), null]);
      if (l.accepted && l.mode === "phone") ev.push(["accepted", l.accepted, null]);
      if (["in_transit", "delivered"].includes(l.status)) {
        ev.push(["arrived_pickup", new Date(l.puAt.getTime() - 20 * 60_000), l.pu.pos]);
        ev.push(["departed_pickup", new Date(l.puAt.getTime() + 40 * 60_000), l.pu.pos]);
      }
      if (l.status === "delivered") {
        ev.push(["arrived_delivery", new Date(l.ended.getTime() - 15 * 60_000), l.de.pos]);
        ev.push(["delivered", l.ended, l.de.pos]);
      }
      if (l.status === "cancelled") ev.push(["cancelled", l.ended, null]);
      for (const [type, when, p] of ev) await tx`insert into load_events ${tx({ organization_id: orgId, load_id: id, type, at: when, actor_user_id: type === "created" || type === "cancelled" ? users.admin : null, latitude: p ? p[0] : null, longitude: p ? p[1] : null, detail: tx.json(type === "created" || type === "cancelled" ? {} : { automatic: true }) })}`;
      if (l.accepted) await tx`insert into billable_loads ${tx({ organization_id: orgId, load_id: id, reference: l.ref, period: dayIn(l.accepted.getTime(), TZ).slice(0, 7), counted_at: l.accepted })}`;
    }
    const appts = Object.fromEntries(loads.map((l) => [l.key, { pickup: l.puAt.toISOString(), delivery: l.deAt.toISOString(), extra: (l.extra ?? []).map((s) => s.appointmentAt) }]));
    return { orgId, users, drivers: Object.fromEntries(Object.entries(D).map(([k, d]) => [k, { id: d.id, name: d.name, phone: d.phone }])), vehicles: Object.fromEntries(Object.entries(V).map(([k, v]) => [k, { id: v.id, name: v.name }])), loads: ids, appts };
  });
  writeFileSync(new URL("./.seed.json", import.meta.url), JSON.stringify({ seededAt: new Date(NOW).toISOString(), companyZone: TZ, ...out }, null, 2));
  console.log(`OK  Matrix Pacific Freight (${TZ}, miles): ${Object.keys(out.loads).length} loads; logins matrix-tz-{admin,manager,dispatch,viewer}@example.com / ${PASSWORD}`);
} finally {
  await sql.end();
}
