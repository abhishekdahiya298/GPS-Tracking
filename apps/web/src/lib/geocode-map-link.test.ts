import { describe, expect, it, vi } from "vitest";

vi.mock("./redis", () => ({ getReadyRedisPublisher: async () => { throw new Error("no redis in unit tests"); } }));
vi.mock("./reverse-geocode", () => ({ reverseGeocode: async () => ({ address: { line1: "8935 N Pecos Rd", line2: "Las Vegas, NV 89115", label: "8935 N Pecos Rd, Las Vegas, NV 89115" }, provider: "osm" }) }));
const { parseMapLink, suggestPlaces, geocode } = await import("./geocode");

describe("a pasted map link", () => {
  it("reads the pin and the place name from a full Google Maps link", () => {
    const r = parseMapLink("https://www.google.com/maps/place/Amazon+LAS7/@36.2401,-115.1052,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x1!8m2!3d36.2412345!4d-115.1098765!16s");
    // The pin (!3d!4d), not where the map was centred (@).
    expect(r).toMatchObject({ name: "Amazon LAS7", latitude: 36.2412345, longitude: -115.1098765, kind: "place" });
  });
  it("reads ?q= and @ forms, and gives a dropped pin no name", () => {
    expect(parseMapLink("https://maps.google.com/?q=41.4687,-75.6029")).toMatchObject({ latitude: 41.4687, longitude: -75.6029, name: null });
    expect(parseMapLink("https://www.google.com/maps/@43.6453,-79.3806,15z")).toMatchObject({ latitude: 43.6453, longitude: -79.3806 });
    expect(parseMapLink("https://www.google.com/maps/place/36.24,-115.10/@36.24,-115.10,17z")?.name).toBeNull();
  });
  it("ignores other sites, plain text and links without a position", () => {
    expect(parseMapLink("https://evil.example/maps/place/X/@36.2,-115.1,17z")).toBeNull();
    expect(parseMapLink("https://notgoogle.com.evil.example/@36.2,-115.1")).toBeNull();
    expect(parseMapLink("100 Front St W, Toronto")).toBeNull();
    expect(parseMapLink("https://www.google.com/maps/search/walmart")).toBeNull();
  });
  it("becomes the one suggestion, with a street address, without calling the search service", async () => {
    const f = vi.fn() as unknown as typeof fetch;
    const r = await suggestPlaces("https://www.google.com/maps/place/Amazon+LAS7/@36.24,-115.10,17z/data=!3d36.2412!4d-115.1098", f);
    expect(f).not.toHaveBeenCalled();
    expect(r.results).toEqual([{ label: "8935 N Pecos Rd, Las Vegas, NV 89115", name: "Amazon LAS7", latitude: 36.2412, longitude: -115.1098, kind: "place" }]);
  });
  it("follows a short share link, on Google's short-link hosts only", async () => {
    const f = vi.fn(async (u: URL | string) =>
      String(u).startsWith("https://maps.app.goo.gl/") ? new Response(null, { status: 302, headers: { location: "https://www.google.com/maps/place/Walmart+DC/@41.46,-75.60,17z/data=!3d41.4687!4d-75.6029" } }) : new Response("no", { status: 500 })
    ) as unknown as typeof fetch;
    expect(await geocode("https://maps.app.goo.gl/AbCdEf123", f)).toMatchObject([{ name: "Walmart DC", latitude: 41.4687, longitude: -75.6029 }]);
    expect(f).toHaveBeenCalledTimes(1);
    // A link to anywhere else is never fetched.
    const g = vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })) as unknown as typeof fetch;
    await geocode("https://internal.example/redirect", g).catch(() => undefined);
    expect((g as unknown as { mock: { calls: unknown[][] } }).mock.calls.every((c) => !String(c[0]).includes("internal.example/redirect"))).toBe(true);
  });
});
