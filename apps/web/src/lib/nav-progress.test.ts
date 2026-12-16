import { describe, expect, it } from "vitest";
import { isInAppNavigation } from "./nav-progress";

const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
const here = { origin: "https://app.riogps.com", pathname: "/dashboard", search: "" };
const link = (href: string, attrs: Record<string, string> = {}) => ({ href, getAttribute: (n: string) => attrs[n] ?? null });

describe("page-change bar", () => {
  it("counts a plain click on another page of the app", () => {
    expect(isInAppNavigation(click, link("https://app.riogps.com/vehicles"), here)).toBe(true);
    expect(isInAppNavigation(click, link("https://app.riogps.com/dashboard?x=1"), here)).toBe(true);
  });
  it("ignores the same page, other sites, downloads, API files, new tabs and modified clicks", () => {
    expect(isInAppNavigation(click, link("https://app.riogps.com/dashboard"), here)).toBe(false);
    expect(isInAppNavigation(click, link("https://app.riogps.com/dashboard#top"), here)).toBe(false);
    expect(isInAppNavigation(click, link("https://example.com/x"), here)).toBe(false);
    expect(isInAppNavigation(click, link("https://app.riogps.com/api/invoices/1/pdf"), here)).toBe(false);
    expect(isInAppNavigation(click, link("https://app.riogps.com/vehicles", { download: "" }), here)).toBe(false);
    expect(isInAppNavigation(click, link("https://app.riogps.com/vehicles", { target: "_blank" }), here)).toBe(false);
    expect(isInAppNavigation({ ...click, metaKey: true }, link("https://app.riogps.com/vehicles"), here)).toBe(false);
    expect(isInAppNavigation({ ...click, defaultPrevented: true }, link("https://app.riogps.com/vehicles"), here)).toBe(false);
  });
});
