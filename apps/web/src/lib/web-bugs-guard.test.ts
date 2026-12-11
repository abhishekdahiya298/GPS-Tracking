import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards for client fixes from the web bug hunt of 2026-12-10 that live in page components
 * (no DOM in unit tests). The logic itself is tested next to its helpers.
 */
const src = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("web bug hunt 2026-12-10: page guards", () => {
  it("1/21: packet send and load create/edit run one request at a time", () => {
    expect(src("app/(app)/loads/[id]/paperwork-panel.tsx")).toMatch(/sending\.run\(/);
    for (const f of ["app/(app)/loads/new-load-dialog.tsx", "app/(app)/loads/load-form.tsx"]) {
      const s = src(f);
      expect(s).toMatch(/useSingleFlight\(\)/);
      expect(s).toMatch(/if \(flight\.running\) return;/);
    }
  });

  it("2: the Paperwork header Upload asks what the file is (no first-missing default)", () => {
    const s = src("app/(app)/loads/[id]/paperwork-panel.tsx");
    expect(s).not.toMatch(/items\.find\(\(i\) => i\.missing\)\?\.key/);
    expect(s).toContain("What is this file?");
  });

  it("7: the Alerts page opens the alerts-only stream", () => {
    expect(src("app/(app)/alerts/alerts-view.tsx")).toContain('new EventSource("/api/locations/stream?only=alerts")');
  });

  it("18: the dashboard header says Reports for the link to /reports, not Export", () => {
    const s = src("app/(app)/dashboard/page.tsx");
    expect(s).not.toMatch(/href="\/reports" icon=\{Download\}>\s*Export/);
    expect(s).toMatch(/href="\/reports" icon=\{BarChart3\}>\s*Reports/);
  });

  it("19: dashboard tiles and the live map chips count with core countFleet", () => {
    expect(src("app/(app)/dashboard/page.tsx")).toMatch(/countFleet\(/);
    expect(src("app/(app)/dashboard/fleet-glance.tsx")).toMatch(/countFleet\(/);
  });
});
