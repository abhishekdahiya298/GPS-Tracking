import { describe, expect, it } from "vitest";
import { pickPhoneMap } from "./mapChoice";

describe("pickPhoneMap", () => {
  it("uses the per-phone choice when the server sends it", () => {
    expect(pickPhoneMap("ios", { iosMap: "google", androidMap: "osm", mobileMap: "native" })).toBe("google");
    expect(pickPhoneMap("android", { iosMap: "apple", androidMap: "osm", mobileMap: "native" })).toBe("osm");
    expect(pickPhoneMap("android", { iosMap: "osm", androidMap: "google", mobileMap: "osm" })).toBe("google");
  });
  it("falls back to the older single choice", () => {
    expect(pickPhoneMap("ios", { mobileMap: "native" })).toBe("apple");
    expect(pickPhoneMap("android", { mobileMap: "native" })).toBe("google");
    expect(pickPhoneMap("ios", { mobileMap: "osm" })).toBe("osm");
  });
  it("treats anything unknown as OpenStreetMap", () => {
    expect(pickPhoneMap("ios", undefined)).toBe("osm");
    expect(pickPhoneMap("android", { androidMap: "bing" })).toBe("osm");
    expect(pickPhoneMap("ios", "native")).toBe("osm");
  });
});
