import { beforeEach, describe, expect, it } from "vitest";
import { cachedLoad, clearLoadCache, rememberLoad, rememberLoads } from "./summaryCache";
import type { LoadDetail, LoadSummary } from "./model";

const summary = { id: "a", reference: "PO-1", status: "in_transit" } as unknown as LoadSummary;

describe("load summary cache", () => {
  beforeEach(() => clearLoadCache());
  it("knows nothing at first", () => expect(cachedLoad("a")).toBeNull());
  it("turns a list item into a preview page with empty timeline and trail", () => {
    rememberLoads([summary]);
    const c = cachedLoad("a")!;
    expect(c.preview).toBe(true);
    expect(c.load.reference).toBe("PO-1");
    expect(c.load.events).toEqual([]);
    expect(c.load.trail).toEqual([]);
  });
  it("keeps a full load, refreshed by newer list fields", () => {
    rememberLoad({ ...summary, events: [{ type: "accepted", at: "x" }], trail: [], notes: "n" } as unknown as LoadDetail);
    rememberLoads([{ ...summary, status: "at_delivery" } as LoadSummary]);
    const c = cachedLoad("a")!;
    expect(c.preview).toBe(false);
    expect(c.load.status).toBe("at_delivery");
    expect(c.load.notes).toBe("n");
  });
});
