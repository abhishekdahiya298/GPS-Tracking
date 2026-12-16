import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config.mjs";

/**
 * Vehicle pictures and map icons (public/fleet-art) must be kept by the browser. Without this rule
 * Next serves them with max-age=0 and every page asks the server again for every picture.
 */
describe("fleet art caching (next.config.mjs)", () => {
  it("lets the browser keep vehicle pictures and map icons", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const rule = rules.find((r) => r.source === "/fleet-art/:path*");
    const value = rule?.headers.find((h) => h.key.toLowerCase() === "cache-control")?.value ?? "";
    const maxAge = Number(/max-age=(\d+)/.exec(value)?.[1] ?? 0);
    expect(value).toContain("public");
    // At least an hour, at most a week: a release that changes a picture must still reach people.
    expect(maxAge).toBeGreaterThanOrEqual(3600);
    expect(maxAge).toBeLessThanOrEqual(7 * 86400);
    expect(value).toContain("stale-while-revalidate");
  });

  it("caches nothing else by this rule (pages and APIs stay as they were)", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules.filter((r) => r.headers.some((h) => h.key.toLowerCase() === "cache-control")).map((r) => r.source)).toEqual(["/fleet-art/:path*"]);
  });
});
