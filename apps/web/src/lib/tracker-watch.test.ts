import { describe, expect, it } from "vitest";
import { silenceTransition } from "./tracker-watch";

const now = new Date("2026-12-03T10:00:00Z");
const ago = (m: number) => new Date(now.getTime() - m * 60_000);

describe("silenceTransition", () => {
  it("goes down once when every tracker is quiet for 20 minutes", () => {
    expect(silenceTransition(null, { activeTrackers: 12, lastAt: ago(21) }, now)).toEqual({ kind: "down", since: ago(21) });
    expect(silenceTransition(ago(21), { activeTrackers: 12, lastAt: ago(40) }, now)).toBeNull();
  });
  it("stays quiet under 20 minutes", () => {
    expect(silenceTransition(null, { activeTrackers: 12, lastAt: ago(19) }, now)).toBeNull();
  });
  it("comes back up when a position arrives", () => {
    expect(silenceTransition(ago(30), { activeTrackers: 12, lastAt: ago(1) }, now)).toEqual({ kind: "up", downSince: ago(30) });
  });
  it("needs at least two trackers that report", () => {
    expect(silenceTransition(null, { activeTrackers: 1, lastAt: ago(300) }, now)).toBeNull();
    expect(silenceTransition(null, { activeTrackers: 0, lastAt: null }, now)).toBeNull();
  });
});
