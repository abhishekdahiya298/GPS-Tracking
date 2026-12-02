import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./redis", () => ({ getReadyRedisPublisher: async () => { throw new Error("no redis in unit tests"); } }));
const { fromPhoton, suggestPlaces } = await import("./geocode");

const photon = (features: unknown[]) => vi.fn(async () => new Response(JSON.stringify({ features }), { status: 200 })) as unknown as typeof fetch;

describe("suggestPlaces", () => {
  beforeEach(() => {
    delete process.env.RIO_GEOAPIFY_KEY;
  });
  it("answers towns from our own list at two letters, with no outside call", async () => {
    const f = photon([]);
    const r = await suggestPlaces("mi", f);
    expect(r.live).toBe(true);
    expect(f).not.toHaveBeenCalled();
    expect(r.results.every((x) => x.kind === "town")).toBe(true);
  });
  it("puts towns first, then streets and businesses, and drops the duplicate town", async () => {
    const f = photon([
      { geometry: { coordinates: [-79.65, 43.59] }, properties: { name: "Mississauga", type: "city", state: "Ontario", country: "Canada", countrycode: "CA" } },
      { geometry: { coordinates: [-79.7, 43.62] }, properties: { name: "Walmart Supercentre", street: "Erin Mills Parkway", housenumber: "5100", city: "Mississauga", state: "Ontario", postcode: "L5M 4Z5", country: "Canada", countrycode: "CA", type: "house", osm_key: "shop" } },
      { geometry: { coordinates: [2.3, 48.8] }, properties: { name: "Paris", type: "city", country: "France", countrycode: "FR" } }
    ]);
    const r = await suggestPlaces("mississ", f);
    expect(r.results[0]).toMatchObject({ kind: "town", label: "Mississauga, ON, Canada" });
    expect(r.results.filter((x) => x.label.startsWith("Mississauga, ON"))).toHaveLength(1);
    expect(r.results.some((x) => x.label.includes("France"))).toBe(false);
  });
  it("puts addresses first when the text starts with a street number", async () => {
    const f = photon([{ geometry: { coordinates: [-79.69, 43.66] }, properties: { street: "Kennedy Road", housenumber: "6300", city: "Mississauga", state: "Ontario", postcode: "L5T", country: "Canada", countrycode: "CA", type: "house" } }]);
    const r = await suggestPlaces("6300 kennedy", f);
    expect(r.results[0]).toMatchObject({ kind: "address", label: "6300 Kennedy Road, Mississauga, ON L5T, Canada" });
  });
  it("looks near the given spot first (rounded to ~10 km)", async () => {
    const f = photon([]);
    await suggestPlaces("6300 kennedy rd", f, 1_800, { latitude: 43.6789, longitude: -79.7123 });
    const url = String((f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0]);
    expect(url).toContain("lat=43.7");
    expect(url).toContain("lon=-79.7");
  });
  it("asks Photon when Geoapify finds nothing", async () => {
    process.env.RIO_GEOAPIFY_KEY = "test-key";
    const f = vi.fn(async (url: string) =>
      String(url).includes("geoapify")
        ? new Response(JSON.stringify({ results: [] }), { status: 200 })
        : new Response(JSON.stringify({ features: [{ geometry: { coordinates: [-79.68, 43.64] }, properties: { street: "Kennedy Road", housenumber: "6300", city: "Mississauga", state: "Ontario", country: "Canada", countrycode: "CA", type: "house" } }] }), { status: 200 })
    ) as unknown as typeof fetch;
    const r = await suggestPlaces("6300 kennedy", f);
    expect(r.results[0]!.label).toContain("6300 Kennedy Road");
    delete process.env.RIO_GEOAPIFY_KEY;
  });
  it("labels Geoapify buildings with their full address and businesses by name", async () => {
    process.env.RIO_GEOAPIFY_KEY = "test-key";
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ results: [
        { result_type: "building", address_line1: "100 Front Street West", address_line2: "Toronto, ON M5J 1E3, Canada", formatted: "100 Front Street West, Toronto, ON M5J 1E3, Canada", lat: 43.6, lon: -79.3 },
        { result_type: "amenity", name: "Fairmont Royal York", address_line1: "Fairmont Royal York", address_line2: "100 Front Street West, Toronto, ON M5J 1E3, Canada", formatted: "Fairmont Royal York, 100 Front Street West, Toronto", lat: 43.6, lon: -79.3 }
      ] }), { status: 200 })
    ) as unknown as typeof fetch;
    const r = await suggestPlaces("100 front st toronto", f);
    expect(r.results[0]).toMatchObject({ kind: "address", name: null, label: "100 Front Street West, Toronto, ON M5J 1E3, Canada" });
    expect(r.results[1]).toMatchObject({ kind: "place", name: "Fairmont Royal York", label: "100 Front Street West, Toronto, ON M5J 1E3, Canada" });
    delete process.env.RIO_GEOAPIFY_KEY;
  });
  it("a street number nobody's type-ahead knows: Geoapify's full search", async () => {
    process.env.RIO_GEOAPIFY_KEY = "test-key";
    const f = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("geocode/search")) return new Response(JSON.stringify({ results: [{ result_type: "building", address_line1: "6300 Kennedy Road", formatted: "6300 Kennedy Road, Mississauga, ON L5T 2Z1, Canada", lat: 43.64, lon: -79.68 }] }), { status: 200 });
      if (u.includes("geoapify")) return new Response(JSON.stringify({ results: [] }), { status: 200 });
      return new Response("blocked", { status: 403 });
    }) as unknown as typeof fetch;
    const r = await suggestPlaces("6300 kennedy rd", f);
    expect(r.results[0]!.label).toBe("6300 Kennedy Road, Mississauga, ON L5T 2Z1, Canada");
    delete process.env.RIO_GEOAPIFY_KEY;
  });
  it("keeps the towns when the address service fails", async () => {
    const f = vi.fn(async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
    const r = await suggestPlaces("toron", f);
    expect(r.results[0]!.label).toBe("Toronto, ON, Canada");
  });
  it("names a business and keeps its address", () => {
    expect(fromPhoton({ geometry: { coordinates: [-80, 43] }, properties: { name: "Costco", street: "Main St", housenumber: "1", city: "Guelph", state: "Ontario", country: "Canada", countrycode: "CA", type: "house", osm_key: "shop" } })).toMatchObject({ name: "Costco", kind: "place", label: "1 Main St, Guelph, ON, Canada" });
  });
});
