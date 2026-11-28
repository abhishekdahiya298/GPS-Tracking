import { describe, expect, it } from "vitest";
import { formatBytes, summarise } from "./sim-usage-model";
import { trackerProfile } from "./tracker-profiles";

const pricing = { perSimMonthCents: 100, perMbCents: 3, plan: "Global G3 Standard Flat Rate" };
const now = new Date("2026-11-28T21:00:00Z");

describe("summarise", () => {
  const rows = [
    { iccid: "A", date: "2026-11-28", bytes: 2_000_000 },
    { iccid: "A", date: "2026-11-27", bytes: 3_000_000 },
    { iccid: "A", date: "2026-11-01", bytes: 5_000_000 },
    { iccid: "A", date: "2026-10-31", bytes: 9_000_000 }, // last month: in the 30 days, not in the month
    { iccid: "B", date: "2026-11-20", bytes: 500_000 }
  ];
  const s = summarise(rows, "hologram", pricing, now);
  it("adds up the month, the week and today per SIM", () => {
    const a = s.get("A")!;
    expect(a.monthBytes).toBe(10_000_000);
    expect(a.last7Bytes).toBe(5_000_000);
    expect(a.todayBytes).toBe(2_000_000);
    expect(a.days).toHaveLength(30);
    expect(a.days.at(-1)).toEqual({ date: "2026-11-28", bytes: 2_000_000 });
  });
  it("prices it as line fee + MB × rate, and projects the month at today's pace", () => {
    const a = s.get("A")!;
    expect(a.monthCostCents).toBe(130); // $1 + 10 MB × 3¢
    expect(a.projectedMonthCostCents).toBe(Math.round(100 + (10 / 28) * 30 * 3));
    expect(s.get("B")!.monthCostCents).toBe(Math.round(100 + 0.5 * 3));
  });
});

describe("formatBytes", () => {
  it("reads like a carrier bill", () => {
    expect(formatBytes(830_000)).toBe("830 KB");
    expect(formatBytes(1_240_000)).toBe("1.24 MB");
    expect(formatBytes(2_100_000_000)).toBe("2.10 GB");
  });
});

describe("trackerProfile", () => {
  it("knows Teltonika by protocol or model", () => {
    expect(trackerProfile("teltonika", "FTM880").commands).toBe(true);
    expect(trackerProfile(null, "RIO GPS 164").id).toBe("teltonika");
  });
  it("knows Kingwo (upro) and has no commands for it yet", () => {
    const p = trackerProfile("upro", "NT28E");
    expect(p.id).toBe("kingwo");
    expect(p.commands).toBe(false);
  });
  it("falls back for any other brand Traccar decodes", () => {
    const p = trackerProfile("gt06", "Concox GT06N");
    expect(p.id).toBe("other");
    expect(p.note).toContain("gt06");
  });
});
