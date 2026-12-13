// LOCAL ONLY: load sample companies, vehicles, trips, alerts, zones, loads, maintenance... into your local database.
// Re-run any time: it resets the sample companies and makes positions "live" again. Not part of the app.
import { readFileSync } from "node:fs";
import postgres from "postgres";

const url = process.env.RIO_DATABASE_URL;
if (!url || !/localhost|127\.0\.0\.1/.test(url)) {
  console.error("Refusing to run: RIO_DATABASE_URL is not a local database.");
  process.exit(1);
}
const sql = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} });
try {
  const file = new URL("../../Claude outputs/local-sample-data.sql", import.meta.url);
  await sql.unsafe(readFileSync(file, "utf8"));
  const [c] = await sql`select (select count(*) from vehicles) v, (select count(*) from alert_events) a, (select count(*) from loads) l, (select count(*) from organizations) o`;
  console.log(`Sample data loaded: ${c.o} companies, ${c.v} vehicles, ${c.a} alerts, ${c.l} loads.`);
  console.log("Refresh http://localhost:3000 (sign out and in again if the menu looks empty).");
} catch (e) {
  console.error("\nFAILED:", e.message);
} finally {
  await sql.end();
}
