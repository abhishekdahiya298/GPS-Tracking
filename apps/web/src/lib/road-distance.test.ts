import { afterEach, describe, expect, it, vi } from "vitest";
import { truckRoadMeters } from "./road-distance";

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
  it("asks for a truck route and returns metres", async () => {
    process.env.RIO_GEOAPIFY_KEY = "k";
    const f = vi.fn(async () => new Response(JSON.stringify({ results: [{ distance: 161234.6 }] }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    expect(await truckRoadMeters(A, B)).toBe(161235);
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain("mode=truck");
  });
  it("a failure is not an error for the load", async () => {
    process.env.RIO_GEOAPIFY_KEY = "k";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 429 })));
    expect(await truckRoadMeters(A, B)).toBeNull();
  });
});
