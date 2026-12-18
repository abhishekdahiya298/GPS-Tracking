import { afterEach, describe, expect, it, vi } from "vitest";
import { truckRoadMeters, truckRouteMeters } from "./road-distance";

const A = { latitude: 43.7, longitude: -79.7 };
const B = { latitude: 42.9, longitude: -78.8 };

describe("truckRoadMeters", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.RIO_GEOAPIFY_KEY;
  });
  it("does nothing without a routing key (screens use the estimate)", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await truckRoadMeters(A, B)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it("asks for the driving route (as Google Maps) and returns metres", async () => {
    process.env.RIO_GEOAPIFY_KEY = "k";
    const f = vi.fn(async () => new Response(JSON.stringify({ results: [{ distance: 161234.6 }] }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    expect(await truckRoadMeters(A, B)).toBe(161235);
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain("mode=drive");
  });
  it("a failure is not an error for the load", async () => {
    process.env.RIO_GEOAPIFY_KEY = "k";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 429 })));
    expect(await truckRoadMeters(A, B)).toBeNull();
  });
});

describe("truckRouteMeters", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.RIO_GEOAPIFY_KEY;
  });
  it("routes through every stop in order (multi-stop loads)", async () => {
    process.env.RIO_GEOAPIFY_KEY = "k";
    const C = { latitude: 42.1, longitude: -77.9 };
    const f = vi.fn(async () => new Response(JSON.stringify({ results: [{ distance: 4_410_000.4 }] }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    expect(await truckRouteMeters([A, C, B])).toBe(4_410_000);
    const url = new URL(String((f.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get("waypoints")).toBe("43.7,-79.7|42.1,-77.9|42.9,-78.8");
  });
});
