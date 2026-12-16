import { describe, expect, it } from "vitest";
import { unacceptedLoads, WAITING_NUDGE_MS } from "./load-attention-model";

const now = Date.parse("2026-12-16T15:00:00Z");
const load = (id: string, status: string, minutesAgo: number) => ({ id, status, createdAt: new Date(now - minutesAgo * 60_000).toISOString() });

describe("unacceptedLoads (Needs you now)", () => {
  const loads = [load("a", "invited", 45), load("b", "invited", 10), load("c", "in_transit", 300), load("d", "invited", 600)];
  it("lists loads not accepted after 30 minutes", () => {
    expect(unacceptedLoads(loads, new Set(), now).map((l) => l.id)).toEqual(["a", "d"]);
    expect(unacceptedLoads([load("e", "invited", WAITING_NUDGE_MS / 60_000)], new Set(), now)).toHaveLength(1);
  });
  it("never lists a load twice: one already shown as late is left out", () => {
    // "d" was not accepted and its pickup time passed: it is in the list as late already.
    expect(unacceptedLoads(loads, new Set(["d"]), now).map((l) => l.id)).toEqual(["a"]);
  });
});
