import { describe, expect, it } from "vitest";
import { singleFlight } from "./single-flight";

describe("singleFlight", () => {
  it("ignores a second run while the first is still going (double click sends once)", async () => {
    const g = singleFlight();
    let calls = 0;
    let finish!: () => void;
    const slow = () => new Promise<string>((r) => { calls++; finish = () => r("done"); });
    const a = g.run(slow);
    const b = g.run(slow);
    expect(g.running).toBe(true);
    expect(await b).toBeUndefined();
    finish();
    expect(await a).toBe("done");
    expect(calls).toBe(1);
    expect(g.running).toBe(false);
  });

  it("allows the next run after a failure", async () => {
    const g = singleFlight();
    await expect(g.run(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await g.run(async () => 2)).toBe(2);
  });
});
