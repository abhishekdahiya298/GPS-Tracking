import { describe, expect, it } from "vitest";
import { busyStart, isBusy } from "./busy";

describe("busy signal", () => {
  it("is busy until every start has ended, and ending twice counts once", () => {
    expect(isBusy()).toBe(false);
    const a = busyStart();
    const b = busyStart();
    a();
    a();
    expect(isBusy()).toBe(true);
    b();
    expect(isBusy()).toBe(false);
  });
});
