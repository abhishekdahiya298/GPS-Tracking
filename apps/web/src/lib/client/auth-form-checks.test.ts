import { describe, expect, it } from "vitest";
import { isWrongCurrentPassword, signInFieldErrors } from "./auth-form-checks";

describe("signInFieldErrors", () => {
  it("asks for both fields when the form is empty", () => {
    expect(signInFieldErrors("", "")).toEqual({ email: "Enter your email.", password: "Enter your password." });
    expect(signInFieldErrors("   ", "x")).toEqual({ email: "Enter your email." });
  });
  it("flags a malformed email but lets a phone number through (handled separately)", () => {
    expect(signInFieldErrors("bob@", "pw").email).toMatch(/name@company.com/);
    expect(signInFieldErrors("4165550100", "pw")).toEqual({});
    expect(signInFieldErrors("a@b.co", "pw")).toEqual({});
  });
});

describe("isWrongCurrentPassword", () => {
  it("recognises better-auth's INVALID_PASSWORD answer", () => {
    expect(isWrongCurrentPassword({ status: 400, code: "INVALID_PASSWORD", message: "Invalid password" })).toBe(true);
    expect(isWrongCurrentPassword({ status: 400, message: "Invalid password" })).toBe(true);
  });
  it("does not blame the current password for rate limits or other errors", () => {
    expect(isWrongCurrentPassword({ status: 429, code: "INVALID_PASSWORD" })).toBe(false);
    expect(isWrongCurrentPassword({ status: 400, code: "PASSWORD_TOO_SHORT", message: "Password too short" })).toBe(false);
  });
});
