import { expect, it } from "vitest";
import { availableStyles } from "./map-style";

it("offers three basemaps and limits Google satellite tiles to enabled companies", () => {
  expect(availableStyles(true).map(s => s.id)).toEqual(["streets", "google_hybrid", "dark"]);
  expect(availableStyles(false).map(s => s.id)).toEqual(["streets", "light", "dark"]);
});
