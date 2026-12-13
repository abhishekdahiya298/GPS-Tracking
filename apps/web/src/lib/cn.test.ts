import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("keeps the type-scale sizes next to a colour", () => {
    expect(cn("text-ui text-foreground")).toBe("text-ui text-foreground");
    expect(cn("text-2xs text-primary")).toBe("text-2xs text-primary");
    expect(cn("text-3xs", "text-muted-foreground")).toBe("text-3xs text-muted-foreground");
  });
  it("still lets a later size win", () => {
    expect(cn("text-sm", "text-ui")).toBe("text-ui");
    expect(cn("text-ui", "text-xs")).toBe("text-xs");
  });
});
