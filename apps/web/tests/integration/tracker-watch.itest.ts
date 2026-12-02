import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setEmailTransportForTests, type EmailMessage } from "@/lib/email";
import { getReadyRedisPublisher } from "@/lib/redis";
import { checkTrackerSilence, trackerSnapshot } from "@/lib/tracker-watch";

const sent: EmailMessage[] = [];
const now = new Date();
const ago = (m: number) => new Date(now.getTime() - m * 60_000);
let orgId = "";
const devices: string[] = [];

async function position(deviceId: string, at: Date) {
  await getDb()
    .insert(schema.currentLocations)
    .values({ deviceId, organizationId: orgId, latitude: 43.6, longitude: -79.6, recordedAt: at, receivedAt: at })
    .onConflictDoUpdate({ target: schema.currentLocations.deviceId, set: { recordedAt: at, receivedAt: at } });
}

beforeAll(async () => {
  const db = getDb();
  await db.execute(sql`truncate audit_logs, sessions, accounts, memberships, users, organizations restart identity cascade`);
  await (await getReadyRedisPublisher()).del("ops:trackers:silent-since");
  const [o] = await db.insert(schema.organizations).values({ name: "Watch Co", slug: "watch-co" }).returning();
  const [demo] = await db.insert(schema.organizations).values({ name: "Demo Co", slug: "demo-co", isDemo: true }).returning();
  orgId = o!.id;
  const [p] = await db.insert(schema.gpsProviders).values({ organizationId: orgId, name: "T", apiBaseUrl: "http://t" }).returning();
  const [pd] = await db.insert(schema.gpsProviders).values({ organizationId: demo!.id, name: "T", apiBaseUrl: "http://t" }).returning();
  for (const imei of ["861000000000001", "861000000000002"]) devices.push((await db.insert(schema.gpsDevices).values({ organizationId: orgId, providerId: p!.id, externalDeviceId: imei, imei }).returning())[0]!.id);
  // A demo tracker and a driver's phone that keep reporting must not hide the outage.
  const demoDev = (await db.insert(schema.gpsDevices).values({ organizationId: demo!.id, providerId: pd!.id, externalDeviceId: "861000000000009", imei: "861000000000009" }).returning())[0]!.id;
  const phone = (await db.insert(schema.gpsDevices).values({ organizationId: orgId, providerId: p!.id, externalDeviceId: "phone-1", imei: "phone-1", kind: "phone" }).returning())[0]!.id;
  await db.insert(schema.currentLocations).values({ deviceId: demoDev, organizationId: demo!.id, latitude: 1, longitude: 1, recordedAt: now, receivedAt: now });
  await position(phone, now);
  for (const d of devices) await position(d, ago(25));
  await db.insert(schema.users).values({ email: "ops@riogps.test", name: "Ops", isSuperAdmin: true, emailVerified: true });
  setEmailTransportForTests(async (m) => void sent.push(m));
});

afterAll(async () => {
  setEmailTransportForTests(null);
  await (await getReadyRedisPublisher()).del("ops:trackers:silent-since");
  await closeDb();
});

describe("tracker silence watch", () => {
  it("counts only real customers' trackers", async () => {
    const s = await trackerSnapshot(now);
    expect(s.activeTrackers).toBe(2);
    expect(s.lastAt!.getTime()).toBe(ago(25).getTime());
  });

  it("emails platform admins once when every tracker is silent, and once when they are back", async () => {
    expect((await checkTrackerSilence(now))?.kind).toBe("down");
    expect(sent.map((m) => [m.to, m.subject])).toEqual([["ops@riogps.test", "RIO GPS: all trackers silent"]]);
    expect(await checkTrackerSilence(now)).toBeNull(); // still down: no second email
    expect(sent).toHaveLength(1);
    await position(devices[0]!, now);
    expect((await checkTrackerSilence(now))?.kind).toBe("up");
    expect(sent.map((m) => m.subject)).toEqual(["RIO GPS: all trackers silent", "RIO GPS: trackers reporting again"]);
  });
});
