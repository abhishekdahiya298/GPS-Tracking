import { describe, expect, it, vi } from "vitest";

vi.mock("./redis", () => ({ getReadyRedisPublisher: async () => { throw new Error("no redis in unit tests"); } }));
const { splitStopText, rankStopResults, usCensusLookup, suggestPlaces } = await import("./geocode");

describe("a stop pasted from a rate confirmation", () => {
  it("splits the site name from the street (one line or several)", () => {
    expect(splitStopText("TEB3 2651 Oldmans Crk Rd Swedesboro, NJ, 08085")).toMatchObject({ name: "TEB3", address: "2651 Oldmans Crk Rd Swedesboro, NJ, 08085", number: "2651", us: true, place: "Swedesboro, NJ, 08085" });
    expect(splitStopText("ABE8 Amazon\n309 Cedar Ln\nFlorence, NJ, 08518")).toMatchObject({ name: "ABE8 Amazon", address: "309 Cedar Ln, Florence, NJ, 08518", number: "309", place: "Florence, NJ, 08518" });
    expect(splitStopText("LongBang 1 18175 Rowland St City of Industry, CA, 91748")).toMatchObject({ name: "LongBang 1", number: "18175", place: "City of Industry, CA, 91748" });
  });
  it("leaves plain addresses, road numbers and Canadian addresses alone", () => {
    expect(splitStopText("6300 Kennedy Rd, Mississauga, ON")).toMatchObject({ name: null, number: "6300", us: false });
    expect(splitStopText("Highway 7 East, Markham, ON")).toMatchObject({ name: null });
    expect(splitStopText("County Road 42, Windsor, ON")).toMatchObject({ name: null });
    expect(splitStopText("toronto")).toMatchObject({ name: null, number: null, us: false });
    expect(splitStopText("Acme 100 Front St W, Toronto, ON M5J 1E3")).toMatchObject({ name: "Acme", us: false });
  });
  it("puts Census's exact number first, a different street type lower, and keeps the pasted name", () => {
    const stop = splitStopText("ABE8 Amazon 309 Cedar Ln, Florence, NJ, 08518");
    const census = [{ label: "309 Cedar St, Florence, NJ 08518, United States", latitude: 40.11, longitude: -74.79, kind: "address" as const, suffix: "ST" }];
    const osm = [{ label: "Cedar Lane, Florence Township, NJ 08518, United States", latitude: 40.1, longitude: -74.8, kind: "address" as const }];
    const named = [{ label: "401 Independence Road, Florence Township, NJ", name: "Amazon Fulfillment Center ABE8", latitude: 40.12, longitude: -74.77, kind: "place" as const }];
    const r = rankStopResults(stop, osm, census, named);
    // No exact number known: the site found by name first, then the street; Census's Cedar St is left out.
    expect(r.map((x) => x.label)).toEqual([named[0]!.label, osm[0]!.label]);
    expect(r[0]!.name).toBe("Amazon Fulfillment Center ABE8");
    expect(r[1]!.name).toBe("ABE8 Amazon");
    // The same number on Cedar St from OpenStreetMap is left out too.
    const osmSt = { label: "309 Cedar St, Florence, NJ 08518, United States", latitude: 40.118, longitude: -74.796, kind: "address" as const };
    expect(rankStopResults(stop, [osmSt, osm[0]!], [], named).map((x) => x.label)).toEqual([named[0]!.label, osm[0]!.label]);
    const pieces = rankStopResults(stop, [osm[0]!, { ...osm[0]!, latitude: 40.105 }, { ...osm[0]!, latitude: 40.109 }], [], []);
    expect(pieces).toHaveLength(1);
    const teb = splitStopText("TEB3 2651 Oldmans Crk Rd Swedesboro, NJ, 08085");
    const exact = [{ label: "2651 Oldmans Creek Rd, Swedesboro, NJ 08085, United States", latitude: 39.75, longitude: -75.38, kind: "address" as const, suffix: "RD" }];
    const wrongNumbers = [{ label: "1771 Oldmans Creek Road, Swedesboro, NJ 08085", latitude: 39.7, longitude: -75.3, kind: "address" as const }];
    const t = rankStopResults(teb, wrongNumbers, exact, []);
    // Another house number on the same road is dropped when the exact one is known.
    expect(t).toEqual([{ label: exact[0]!.label, latitude: 39.75, longitude: -75.38, kind: "address", name: "TEB3" }]);
  });
  it("reads the Census answer", async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ result: { addressMatches: [{ matchedAddress: "2651 OLDMANS CREEK RD, SWEDESBORO, NJ, 08085", coordinates: { x: -75.380335, y: 39.755764 }, addressComponents: { suffixType: "RD" } }] } }), { status: 200 })
    ) as unknown as typeof fetch;
    expect(await usCensusLookup("2651 Oldmans Crk Rd Swedesboro, NJ, 08085", f)).toEqual([{ label: "2651 Oldmans Creek Rd, Swedesboro, NJ 08085, United States", latitude: 39.755764, longitude: -75.380335, kind: "address", suffix: "RD" }]);
    const none = vi.fn() as unknown as typeof fetch;
    expect(await usCensusLookup("6300 Kennedy Rd, Mississauga, ON", none)).toEqual([]);
    expect(none).not.toHaveBeenCalled();
  });
  it("type-ahead for a pasted stop gives the exact spot named after the site", async () => {
    const f = vi.fn(async (u: URL | string) =>
      String(u).includes("census.gov")
        ? new Response(JSON.stringify({ result: { addressMatches: [{ matchedAddress: "2651 OLDMANS CREEK RD, SWEDESBORO, NJ, 08085", coordinates: { x: -75.38, y: 39.75 }, addressComponents: { suffixType: "RD" } }] } }), { status: 200 })
        : new Response(JSON.stringify({ features: [] }), { status: 200 })
    ) as unknown as typeof fetch;
    const r = await suggestPlaces("TEB3 2651 Oldmans Crk Rd Swedesboro, NJ, 08085", f, 50);
    expect(r.results[0]).toMatchObject({ name: "TEB3", label: "2651 Oldmans Creek Rd, Swedesboro, NJ 08085, United States", latitude: 39.75 });
  });
});
