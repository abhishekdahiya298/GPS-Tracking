import { describe, expect, it } from "vitest";
import { isNavApp, navLinks } from "./navApps";

describe("navLinks", () => {
  it("opens the phone's own maps by default", () => {
    expect(navLinks("phone", "ios", 43.6, -79.4, "Acme DC")).toEqual(["http://maps.apple.com/?daddr=43.6,-79.4&q=Acme%20DC"]);
    expect(navLinks("phone", "android", 43.6, -79.4, "Acme")[0]).toBe("google.navigation:q=43.6,-79.4");
  });
  it("tries the chosen app first, then falls back", () => {
    expect(navLinks("sygic", "android", 43.6, -79.4, "x")[0]).toBe("com.sygic.aura://coordinate%7C-79.4%7C43.6%7Cdrive");
    expect(navLinks("waze", "ios", 43.6, -79.4, "x")).toEqual(["https://waze.com/ul?ll=43.6,-79.4&navigate=yes", "http://maps.apple.com/?daddr=43.6,-79.4&q=x"]);
    expect(navLinks("google", "ios", 1, 2, "x")[0]).toBe("comgooglemaps://?daddr=1,2&directionsmode=driving");
    expect(navLinks("google", "android", 1, 2, "x")[0]).toBe("google.navigation:q=1,2");
  });
  it("checks stored values", () => {
    expect(isNavApp("sygic")).toBe(true);
    expect(isNavApp("trucker")).toBe(false);
  });
});
