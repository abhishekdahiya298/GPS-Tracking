import { describe, expect, it } from "vitest";
import { restoreStart, startAnswerApplies } from "./restore";

describe("restoreStart", () => {
  it("shows the welcome screen at once when this phone has no sign-in", () => {
    expect(restoreStart(false, null)).toEqual({ kind: "nobody" });
    // Something left over from an earlier sign-in never signs anyone in without a token.
    expect(restoreStart(false, { id: "u1" })).toEqual({ kind: "nobody" });
  });

  it("opens the app at once for a phone that was signed in and remembered", () => {
    const user = { id: "u1", name: "Sam", email: "sam@example.com" };
    expect(restoreStart(true, user)).toEqual({ kind: "known", who: user });
  });

  it("waits for the server when a sign-in is stored but nothing is remembered", () => {
    expect(restoreStart(true, null)).toEqual({ kind: "ask" });
  });
});

describe("startAnswerApplies", () => {
  it("applies the server's answer when nothing else happened meanwhile", () => {
    expect(startAnswerApplies(0, 0)).toBe(true);
  });

  it("ignores a late answer after the person signed in or out, or the session was ended", () => {
    expect(startAnswerApplies(0, 1)).toBe(false);
    expect(startAnswerApplies(2, 3)).toBe(false);
  });
});
