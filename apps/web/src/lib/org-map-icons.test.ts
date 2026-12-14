import { expect, it } from "vitest";
import { hasOwnMapIcons, startingIcons } from "./org-map-prefs";

const platform = { iconStyle: "top", iconColor: "status" };

it("a company that never picked icons follows the platform default", () => {
  expect(hasOwnMapIcons({})).toBe(false);
  expect(hasOwnMapIcons(null)).toBe(false);
  expect(hasOwnMapIcons({ labels: false })).toBe(false);
  expect(startingIcons({}, platform)).toEqual({ iconStyle: "top", iconColor: "status" });
});

it("a company's own choice wins; old badge styles count as Photo", () => {
  expect(hasOwnMapIcons({ iconStyle: "photo" })).toBe(true);
  expect(startingIcons({ iconStyle: "photo", iconColor: "type" }, platform)).toEqual({ iconStyle: "photo", iconColor: "type" });
  expect(startingIcons({ iconStyle: "circle" }, platform).iconStyle).toBe("photo");
  expect(startingIcons({ iconStyle: "top" }, { iconStyle: "photo", iconColor: "status" }).iconStyle).toBe("top");
});
