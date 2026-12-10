/**
 * The loads the lists already have, kept while the app runs, so a load's page opens at once with
 * what its card showed (bug 20, 2026-12-10) while the full load (stops' times, trail, notes) and its
 * paperwork arrive. Pure: no React Native, unit-tested in summaryCache.test.ts.
 */
import type { LoadDetail, LoadSummary } from "./model";

const known = new Map<string, LoadSummary | LoadDetail>();

/** Remember the loads of a list (a full load already known is kept: it has more). */
export function rememberLoads(list: LoadSummary[]): void {
  for (const l of list) {
    const had = known.get(l.id);
    known.set(l.id, had && "events" in had ? { ...had, ...l } : l);
  }
}

/** Remember a full load after it opened. */
export function rememberLoad(l: LoadDetail): void {
  known.set(l.id, l);
}

/**
 * What to show for a load before the server answers: the full load seen before, else the list's
 * summary as a load page with the parts it doesn't have left empty. `preview` is true for a summary.
 */
export function cachedLoad(id: string): { load: LoadDetail; preview: boolean } | null {
  const l = known.get(id);
  if (!l) return null;
  if ("events" in l) return { load: l, preview: false };
  return {
    load: { ...l, notes: null, inviteSentAt: null, acceptedAt: null, endedAt: null, createdByName: null, events: [], trail: [], smsAvailable: false },
    preview: true
  };
}

/** For tests. */
export function clearLoadCache(): void {
  known.clear();
}
