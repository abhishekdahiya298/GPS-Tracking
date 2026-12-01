// LOCAL ONLY: give an account a fresh password in your local database (RIO_DATABASE_URL from .env).
// Creates the account (admin of your first company + platform admin) if it does not exist yet.
// Not part of the app. Delete after use.
import { randomBytes } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import postgres from "postgres";
import { hashPassword } from "better-auth/crypto";

const email = (process.argv[2] || "riopanjeta@gmail.com").trim().toLowerCase();
const url = process.env.RIO_DATABASE_URL;
if (!url || !/localhost|127\.0\.0\.1/.test(url)) {
  console.error("Refusing to run: RIO_DATABASE_URL is not a local database.");
  process.exit(1);
}
mkdirSync(new URL("../../Claude outputs/", import.meta.url), { recursive: true }); // local scratch, git-ignored
const sql = postgres(url, { max: 1, connect_timeout: 10 });
try {
  const password = "Rio-" + randomBytes(6).toString("base64url");
  const hash = await hashPassword(password);
  let [user] = await sql`select id from users where lower(email) = ${email}`;
  if (!user) {
    [user] = await sql`insert into users (name, email, email_verified, is_super_admin) values ('Rio Admin', ${email}, true, true) returning id`;
    const [org] = await sql`select o.id from organizations o left join vehicles v on v.organization_id = o.id group by o.id order by count(v.id) desc limit 1`;
    if (org) await sql`insert into memberships (user_id, organization_id, role) values (${user.id}, ${org.id}, 'ORG_ADMIN') on conflict do nothing`;
    console.log("Created a new local account.");
  }
  const updated = await sql`update accounts set password = ${hash}, updated_at = now() where user_id = ${user.id} and provider_id = 'credential' returning id`;
  if (updated.length === 0) await sql`insert into accounts (user_id, account_id, provider_id, password) values (${user.id}, ${user.id}, 'credential', ${hash})`;
  // Local testing: no two-step prompt, no old sessions.
  await sql`update users set two_factor_enabled = false where id = ${user.id}`;
  await sql`delete from two_factors where user_id = ${user.id}`;
  await sql`delete from sessions where user_id = ${user.id}`;
  await sql`delete from rate_limits`.catch(() => undefined);
  const text = `LOCAL login (your laptop only)\nURL: http://localhost:3000\nEmail: ${email}\nPassword: ${password}\n`;
  writeFileSync(new URL("../../Claude outputs/local-login.txt", import.meta.url), text);
  console.log("\n" + text + "\nAlso saved to Claude outputs\\local-login.txt");
} catch (e) {
  console.error("\nFAILED:", e.message, "\nIs Docker Desktop running with the postgres container started?");
} finally {
  await sql.end();
}
