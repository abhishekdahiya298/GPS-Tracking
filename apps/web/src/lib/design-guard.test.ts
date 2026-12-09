import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Keeps the design system in one place. New code uses the type scale (text-3xs … text-ui …)
 * and the colour tokens in globals.css, not one-off sizes and hex values that drift apart.
 */
const ROOT = join(__dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
  });
}
const SOURCES = files(ROOT).map((p) => ({ p: p.slice(ROOT.length + 1), s: readFileSync(p, "utf8") }));

describe("design guard", () => {
  it("uses the type scale instead of one-off small font sizes", () => {
    const bad = SOURCES.flatMap(({ p, s }) => [...s.matchAll(/text-\[(10|10\.5|11|11\.5|12\.5|13|13\.5)px\]/g)].map((m) => `${p}: ${m[0]} → use text-3xs / text-2xs / text-ui`));
    expect(bad).toEqual([]);
  });

  it("uses colour tokens for brand and status colours in classes", () => {
    const tokens = { "0a2463": "navy", "12357f": "navy-2", "15803d": "status-moving", b91c1c: "status-stopped", c2410c: "status-idle", "1d4ed8": "status-progress", "64748b": "status-offline", "5a1fc0": "accent-purple", "6d28d9": "accent-violet" } as Record<string, string>;
    const bad = SOURCES.flatMap(({ p, s }) =>
      [...s.matchAll(/\b[a-z-]+-\[#([0-9a-fA-F]{6})\]/g)].filter((m) => tokens[m[1]!.toLowerCase()]).map((m) => `${p}: ${m[0]} → use …-${tokens[m[1]!.toLowerCase()]}`)
    );
    expect(bad).toEqual([]);
  });

  it("has no tables forced wider than the screen", () => {
    const bad = SOURCES.flatMap(({ p, s }) => [...s.matchAll(/<(?:table|Table)\b[^>]*min-w-\[(\d{3,4})px\]/g)].map((m) => `${p}: table min-w-[${m[1]}px] → let it wrap, or DataTable fit`));
    expect(bad).toEqual([]);
  });

  it("uses the app's date pickers, not the browser's date boxes", () => {
    const bad = SOURCES.filter(({ p }) => !p.startsWith("components/app/date-")).flatMap(({ p, s }) => [...s.matchAll(/type="(date|datetime-local)"/g)].map((m) => `${p}: ${m[0]} → DateField / DateTimeField`));
    expect(bad).toEqual([]);
  });

  it("uses the shared Label / CheckLabel for form labels", () => {
    const bad = SOURCES.filter(({ p }) => !p.startsWith("components/ui/")).flatMap(({ p, s }) =>
      [...s.matchAll(/<label\b[^>]*className="([^"]*)"/g)]
        .filter((m) => /^(grid gap-[\d.]+ |m-0 )?text-(sm|ui) font-(medium|semibold)$/.test(m[1]!) || /^flex (cursor-pointer )?items-(center|start) gap-2 text-sm$/.test(m[1]!))
        .map((m) => `${p}: <label className="${m[1]}"> → Label / CheckLabel / Field`)
    );
    expect(bad).toEqual([]);
  });

  it("uses Button for text links and Segmented for either/or switches", () => {
    const bad = SOURCES.filter(({ p }) => !p.startsWith("components/ui/")).flatMap(({ p, s }) => [
      ...[...s.matchAll(/<button\b[^>]*className="[^"]*bg-transparent p-0[^"]*text-primary[^"]*"/g)].map(() => `${p}: hand-built text link → <Button variant="link" size="text">`),
      ...[...s.matchAll(/"bg-background text-primary shadow-card" : "bg-transparent text-muted-foreground/g)].map(() => `${p}: hand-built switch → <Segmented>`)
    ]);
    expect(bad).toEqual([]);
  });

  it("passes status colours used as text through ink() so they read in dark mode", () => {
    const bad = SOURCES.filter(({ p }) => !p.endsWith("map/live-map.tsx")).flatMap(({ p, s }) =>
      [...s.matchAll(/style=\{\{ *color(?:: *(?!ink\(|`|"|')[A-Za-z_]|\s*[,}])/g)].map(() => `${p}: style color → color: ink(…)`)
    );
    expect(bad).toEqual([]);
  });
});
