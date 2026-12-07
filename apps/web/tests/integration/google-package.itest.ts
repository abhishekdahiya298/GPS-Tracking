import "./setup-env";
import { closeDb, getDb, schema } from "@rio-gps/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUserWithMembership } from "@/lib/admin-users";
import { getAuth } from "@/lib/auth";
import { POST as createLoadPOST } from "@/app/api/loads/route";
import { GET as geocodeGET } from "@/app/api/geocode/route";
import { GET as placeGET } from "@/app/api/geocode/place/route";
import { GET as styleGET } from "@/app/api/maps/style/[id]/route";
import { POST as usagePOST } from "@/app/api/maps/usage/route";
import { GET as configGET } from "@/app/api/maps/config/route";
import { PUT as adminMapsPUT } from "@/app/api/admin/customers/[id]/maps/route";
import { scrubGooglePositions } from "@/lib/google-place-refs";
import { clearMapsSettingsCache } from "@/lib/maps-settings";
import { flushMapUsage } from "@/lib/map-usage";
import { getReadyRedisPublisher } from "@/lib/redis";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery-staple";
const cookies: Record<string, string> = {};
let ipN = 1;
const PLACE_ID = "ChIJpTvG15DL1IkRd8S0KlBVNTI";

async function signIn(email: string) {
  const res = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `198.18.12.${ipN++}` }, body: JSON.stringify({ email, password: PASSWORD }) })
  );
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const req = (method: string, path: string, who: string, body?: unknown) =>
  new Request(`${BASE}${path}`, { method, headers: { cookie: cookies[who]!, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });

/** Fake Google: tile sessions, autocomplete and place details. Everything else goes to the real fetch. */
const realFetch = globalThis.fetch;
const calls: string[] = [];
let detailsAt = { latitude: 43.7001, longitude: -79.4001 };
function fakeGoogle(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://tile.googleapis.com/v1/createSession")) {
    calls.push("session");
    return Promise.resolve(new Response(JSON.stringify({ session: "sess-123", expiry: String(Math.floor(Date.now() / 1000) + 14 * 86_400) }), { status: 200 }));
  }
  if (url.startsWith("https://places.googleapis.com/v1/places:autocomplete")) {
    calls.push("autocomplete");
    return Promise.resolve(new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: PLACE_ID, structuredFormat: { mainText: { text: "Walmart Distribution Center 6094" }, secondaryText: { text: "Brampton, ON, Canada" } }, types: ["establishment"] } }] }), { status: 200 }));
  }
  if (url.startsWith("https://places.googleapis.com/v1/places/")) {
    calls.push("details");
    return Promise.resolve(new Response(JSON.stringify({ id: PLACE_ID, formattedAddress: "8000 Airport Rd, Brampton, ON L6T 5T7, Canada", location: detailsAt }), { status: 200 }));
  }
  return realFetch(input, init);
}

let orgA = "";
let orgB = "";

beforeAll(async () => {
  globalThis.fetch = fakeGoogle as typeof fetch;
  process.env.RIO_GOOGLE_MAPS_KEY = "server-key";
  process.env.RIO_GOOGLE_MAPS_BROWSER_KEY = "browser-key";
  const db = getDb();
  await db.execute(sql`truncate audit_logs, rate_limits, sessions, accounts, memberships, users, organizations, platform_settings, map_usage restart identity cascade`);
  clearMapsSettingsCache();
  const redis = await getReadyRedisPublisher();
  for (const k of await redis.keys("mapuse:*")) await redis.del(k);
  const [a, b] = await db.insert(schema.organizations).values([{ name: "Google Co", slug: "google-co" }, { name: "Standard Co", slug: "standard-co" }]).returning();
  orgA = a!.id;
  orgB = b!.id;
  await createUserWithMembership({ email: "admin@g.test", name: "G Admin", password: PASSWORD, organizationSlug: "google-co", role: "ORG_ADMIN" });
  await createUserWithMembership({ email: "admin@s.test", name: "S Admin", password: PASSWORD, organizationSlug: "standard-co", role: "ORG_ADMIN" });
  await createUserWithMembership({ email: "root@rio.test", name: "Root", password: PASSWORD, organizationSlug: "standard-co", role: "VIEWER" });
  await db.update(schema.users).set({ isSuperAdmin: true }).where(eq(schema.users.email, "root@rio.test"));
  for (const [k, e] of [["g", "admin@g.test"], ["s", "admin@s.test"], ["root", "root@rio.test"]] as const) cookies[k] = await signIn(e);
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  delete process.env.RIO_GOOGLE_MAPS_KEY;
  delete process.env.RIO_GOOGLE_MAPS_BROWSER_KEY;
  await closeDb();
});

describe("Google package", () => {
  it("only platform admins set a customer's maps", async () => {
    const body = { mapPackage: "google", truckRouting: "inherit", freeUntil: "2027-03-31", monthlyCaps: { "google.place_details": 1000 }, prices: { googleMonthly: 2500 } };
    expect((await adminMapsPUT(req("PUT", `/api/admin/customers/${orgA}/maps`, "g", body), p(orgA))).status).toBe(403);
    expect((await adminMapsPUT(req("PUT", `/api/admin/customers/${orgA}/maps`, "root", body), p(orgA))).status).toBe(200);
    const [row] = await getDb().select().from(schema.organizationMapSettings).where(eq(schema.organizationMapSettings.organizationId, orgA));
    expect(row).toMatchObject({ mapPackage: "google", freeUntil: "2027-03-31", prices: { googleMonthly: 2500 } });
  });

  it("gives Google maps on both phones and the Google web style to that customer only", async () => {
    const g = (await (await configGET(req("GET", "/api/maps/config", "g"))).json()) as Record<string, unknown>;
    expect(g).toMatchObject({ google: true, mapPackage: "google", iosMap: "google", androidMap: "google" });
    const s = (await (await configGET(req("GET", "/api/maps/config", "s"))).json()) as Record<string, unknown>;
    expect(s).toMatchObject({ google: false, mapPackage: "standard" });

    const style = await styleGET(req("GET", "/api/maps/style/google_roadmap", "g"), p("google_roadmap"));
    expect(style.status).toBe(200);
    const j = (await style.json()) as { sources: { google: { tiles: string[] } }; metadata: Record<string, unknown> };
    expect(j.sources.google.tiles[0]).toBe("riogoogle://2dtiles/{z}/{x}/{y}?session=sess-123&key=browser-key");
    expect(j.metadata["rio:google"]).toBeTruthy();
    // Without the package (or an unknown style): the free Streets style.
    const fallback = await styleGET(req("GET", "/api/maps/style/google_roadmap", "s"), p("google_roadmap"));
    expect(fallback.status).toBe(302);
    expect(fallback.headers.get("location")).toContain("openfreemap");
    expect((await styleGET(req("GET", "/api/maps/style/bing", "g"), p("bing"))).status).toBe(302);
  });

  it("searches Google only for the Google customer, and picks give a position", async () => {
    const g = (await (await geocodeGET(req("GET", "/api/geocode?suggest=1&q=walmart%20dc&session=abcdef12-3456", "g"))).json()) as { google?: { googlePlaceId: string; name: string | null }[] };
    expect(g.google?.[0]).toMatchObject({ googlePlaceId: PLACE_ID, name: "Walmart Distribution Center 6094" });
    const before = calls.filter((c) => c === "autocomplete").length;
    await geocodeGET(req("GET", "/api/geocode?suggest=1&q=walmart%20dc2&session=abcdef12-3456", "s"));
    expect(calls.filter((c) => c === "autocomplete").length).toBe(before);
    expect((await placeGET(req("GET", `/api/geocode/place?id=${PLACE_ID}&session=abcdef12-3456`, "s"))).status).toBe(403);
    const picked = (await (await placeGET(req("GET", `/api/geocode/place?id=${PLACE_ID}&session=abcdef12-3456`, "g"))).json()) as { place: { latitude: number; label: string } };
    expect(picked.place).toMatchObject({ latitude: 43.7001, label: "8000 Airport Rd, Brampton, ON L6T 5T7, Canada" });
  });

  it("keeps Google positions at most 30 days: refreshes them by place id, or uses the truck's own stop", async () => {
    const db = getDb();
    const stop = (lat: number, lon: number, googlePlaceId: string | null) => ({ name: "Walmart DC 6094", address: "8000 Airport Rd, Brampton, ON", latitude: lat, longitude: lon, radiusM: 500, appointmentAt: null, googlePlaceId });
    const res = await createLoadPOST(
      req("POST", "/api/loads", "g", { reference: "G-1", carrierName: "Fast", driverName: "Sam", driverPhone: "(416) 555-0155", sendInvite: false, pickup: stop(43.7001, -79.4001, PLACE_ID), delivery: { ...stop(45.5, -73.55, null), name: null, address: "1 Rue Notre-Dame, Montreal, QC" } })
    );
    expect(res.status).toBe(201);
    const loadId = ((await res.json()) as { id: string }).id;
    const refs = await db.select().from(schema.googlePlaceRefs);
    // The load's pickup and the new saved place came from Google; the delivery didn't.
    expect(refs.map((r) => `${r.entity}:${r.stop}`).sort()).toEqual(["load:pickup", "place:place"]);

    // 31 days later, no visit yet: refreshed from Google by place id.
    detailsAt = { latitude: 43.7005, longitude: -79.4005 };
    const later = new Date(Date.now() + 31 * 86_400_000);
    const r1 = await scrubGooglePositions(later);
    expect(r1).toMatchObject({ refreshed: 2, replaced: 0 });
    const [l1] = await db.select().from(schema.loads).where(eq(schema.loads.id, loadId));
    expect(l1!.pickupLat).toBe(43.7005);

    // After a visit, the truck's own stop spot replaces Google's and the reference is dropped.
    const [place] = await db.select().from(schema.savedPlaces).where(and(eq(schema.savedPlaces.organizationId, orgA), eq(schema.savedPlaces.id, refs.find(r => r.entity === "place")!.entityId)));
    await db.insert(schema.savedPlaceVisits).values({ organizationId: orgA, placeId: place!.id, loadId, stop: "pickup", latitude: 43.71, longitude: -79.41, points: 5, at: new Date() });
    await db.update(schema.savedPlaces).set({ source: "visit" }).where(eq(schema.savedPlaces.id, place!.id));
    const r2 = await scrubGooglePositions(new Date(later.getTime() + 31 * 86_400_000));
    expect(r2).toMatchObject({ replaced: 2, refreshed: 0 });
    const [l2] = await db.select().from(schema.loads).where(eq(schema.loads.id, loadId));
    expect(l2!.pickupLat).toBe(43.71);
    expect(await db.select().from(schema.googlePlaceRefs)).toHaveLength(0);
  });

  it("counts Google tiles the browser reports, and nothing else", async () => {
    expect((await usagePOST(req("POST", "/api/maps/usage", "g", { provider: "google", item: "map_tiles", count: 42 }))).status).toBe(204);
    expect((await usagePOST(req("POST", "/api/maps/usage", "g", { provider: "here", item: "truck_route", count: 1 }))).status).toBe(400);
    expect((await usagePOST(req("POST", "/api/maps/usage", "g", { provider: "google", item: "map_tiles", count: 100_000 }))).status).toBe(400);
    await new Promise((r) => setTimeout(r, 50));
    await flushMapUsage();
    const rows = await getDb().select().from(schema.mapUsage).where(eq(schema.mapUsage.organizationId, orgA));
    const by = Object.fromEntries(rows.map((r) => [`${r.provider}.${r.item}`, r.count]));
    expect(by["google.map_tiles"]).toBe(42);
    expect(by["google.web_map_load"]).toBe(1);
    expect(by["google.place_search"]).toBe(1);
    expect(by["google.place_details"]).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.organizationId !== orgB)).toBe(true);
  });
});
