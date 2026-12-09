import { describe, expect, it } from "vitest";
import { isStaleBuild } from "./crash-screen";

describe("isStaleBuild", () => {
  it("spots a page left open across a deploy", () => {
    expect(isStaleBuild(Object.assign(new Error("Loading chunk 4821 failed."), { name: "ChunkLoadError" }))).toBe(true);
    expect(isStaleBuild(new Error("Loading CSS chunk app-layout failed"))).toBe(true);
    expect(isStaleBuild(new TypeError("Failed to fetch dynamically imported module: /_next/static/chunks/x.js"))).toBe(true);
  });
  it("leaves real bugs alone", () => {
    expect(isStaleBuild(new RangeError("Invalid time value"))).toBe(false);
    expect(isStaleBuild(null)).toBe(false);
  });
});
