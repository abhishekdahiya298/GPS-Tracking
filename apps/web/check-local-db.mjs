// LOCAL ONLY diagnostics for the billing query error. Not part of the app.
import postgres from "postgres";
const sql = postgres(process.env.RIO_DATABASE_URL, { max: 1, connect_timeout: 10, onnotice: () => {} });
const out = [];
const log = (...a) => { console.log(...a); out.push(a.join(" ")); };
try {
  const mig = await sql`select count(*)::int n, max(created_at) last from drizzle.__drizzle_migrations`.catch((e) => [{ n: "?", last: e.message }]);
  log("Migrations applied:", mig[0].n);
  for (const t of ["billable_loads", "billable_trackers", "subscriptions", "driver_assignments"]) {
    const [r] = await sql`select to_regclass(${t}) is not null as ok`;
    log("table", t, r.ok ? "OK" : "MISSING");
  }
  const tz = await sql`select name, time_zone from organizations`;
  for (const o of tz) {
    const ok = await sql`select now() at time zone ${o.time_zone} as t`.then(() => "OK").catch((e) => "BAD: " + e.message);
    log("org", o.name, o.time_zone, ok);
  }
  const period = new Date().toISOString().slice(0, 7);
  const now = new Date().toISOString();
  await sql.unsafe(`
    select o.id,
      (o.status = 'archived' and coalesce(o.status_changed_at, o.created_at) < (($1 || '-01')::date + interval '1 month')::timestamp at time zone o.time_zone) as archived,
      s.plan_name, s.modules::text[] as modules,
      (select count(*)::int from billable_loads b where b.organization_id = o.id and b.period = $2) as loads_used,
      (select count(*)::int from billable_trackers t where t.organization_id = o.id and t.period = $3) as trackers,
      (select count(*)::int from billable_loads b join loads l on l.id = b.load_id
        where b.organization_id = o.id and b.period = $4 and l.accepted_at is not null
          and coalesce(l.ended_at, $5::timestamptz) - l.accepted_at > make_interval(days => $6)) as long_loads
    from organizations o
    left join lateral (select * from subscriptions s where s.organization_id = o.id
      and s.started_at <= least($7::timestamptz, (($8 || '-01')::date + interval '1 month')::timestamp at time zone o.time_zone)
      order by s.started_at desc limit 1) s on true`, [period, period, period, period, now, 30, now, period]);
  log("Billing query: OK");
} catch (e) {
  log("Billing query FAILED:", e.code, e.message, e.detail ?? "", e.hint ?? "");
} finally {
  await sql.end();
  (await import("node:fs")).writeFileSync(new URL("../../Claude outputs/check-local-db.txt", import.meta.url), out.join("\n"));
}
