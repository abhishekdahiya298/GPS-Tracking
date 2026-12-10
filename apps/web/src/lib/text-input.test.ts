import { describe, expect, it } from "vitest";
import { cleanQuery, clientDbErrorMessage, hasNulChar, NUL_MESSAGE } from "./text-input";

describe("odd text from clients (bugs-edge E-02)", () => {
  it("finds a NUL character anywhere in a JSON body, keys included", () => {
    expect(hasNulChar({ a: "ok", b: [1, { c: "Acme\u0000Freight" }] })).toBe(true);
    expect(hasNulChar({ ["k\u0000"]: 1 })).toBe(true);
    expect(hasNulChar({ a: "Dépôt 東京 🚛", b: null, c: [1, true] })).toBe(false);
    expect(hasNulChar(null)).toBe(false);
  });

  it("search text just drops it", () => {
    expect(cleanQuery("Acme\u0000 Freight\u0000")).toBe("Acme Freight");
    expect(cleanQuery(undefined)).toBeUndefined();
  });

  it("database errors caused by the input read as a plain sentence (also when wrapped)", () => {
    expect(clientDbErrorMessage({ message: "Failed query", cause: { code: "22021" } })).toBe(NUL_MESSAGE);
    expect(clientDbErrorMessage({ code: "22P02" })).toMatch(/isn't valid/);
    expect(clientDbErrorMessage({ code: "22003" })).toMatch(/too large/);
    expect(clientDbErrorMessage({ code: "23505" })).toBeNull();
    expect(clientDbErrorMessage(new Error("boom"))).toBeNull();
  });
});
