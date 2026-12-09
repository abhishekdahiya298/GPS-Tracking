/**
 * One demo set for TestFlight / Play testing and app review: a fleet with its drivers, a broker that
 * sends loads to the same drivers, and one password for every demo login. Safe to run again.
 *
 *   echo 'THE-PASSWORD' | docker compose ... exec -T web pnpm admin:demo-accounts
 *
 * What it does is in src/lib/demo-accounts.ts. The password is read from stdin (never a CLI flag,
 * so it stays out of shell history and `ps`).
 */
import { closeDb } from "@rio-gps/db";
import { setupDemoAccounts } from "../src/lib/demo-accounts";

async function readStdinPassword(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0] ?? "";
}

async function main() {
  const r = await setupDemoAccounts(await readStdinPassword());
  console.log("\nDemo companies:", r.companies);
  console.log("\nPlans:\n  " + r.plans.join("\n  "));
  console.log("\nWebsite and app sign-in (email + password):\n  " + r.logins.join("\n  "));
  console.log("\nDriver app sign-in (mobile number or email + password):\n  " + r.drivers.join("\n  "));
  console.log("\nLoads:\n  " + r.loads.join("\n  "));
  console.log("\nAll demo logins now use the password you piped in.");
}

main()
  .catch((err) => {
    console.error("demo-accounts failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
