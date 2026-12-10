import { describe, expect, it } from "vitest";
import { SEEN_COPY } from "./alert-meta";

describe("Mark all as seen copy (bug 17)", () => {
  it("says seen is shared by the team, not 'since you last looked'", () => {
    expect(SEEN_COPY.newCount(3)).toBe("3 new alerts not yet marked as seen by your team");
    expect(SEEN_COPY.newCount(1)).toBe("1 new alert not yet marked as seen by your team");
    expect(SEEN_COPY.button).toContain("for the team");
    expect(Object.values(SEEN_COPY).join(" ")).not.toContain("you last looked");
  });
});
