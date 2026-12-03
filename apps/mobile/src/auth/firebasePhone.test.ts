import { describe, expect, it, vi } from "vitest";
vi.mock("expo-web-browser", () => ({ openAuthSessionAsync: vi.fn() }));
vi.mock("../config", () => ({ API_BASE_URL: "https://app.riogps.com" }));
import { phoneCheckUrl, proofFromReturn } from "./firebasePhone";

const jwt = `${"a".repeat(40)}.${"b".repeat(60)}.${"c".repeat(40)}`;

describe("firebase phone check", () => {
  it("builds the page address", () => {
    expect(phoneCheckUrl("+14165550123", "https://app.riogps.com/")).toBe("https://app.riogps.com/phone-check?phone=%2B14165550123&return=riogps%3A%2F%2Fphone-check");
  });
  it("reads the proof from the return link", () => {
    expect(proofFromReturn(`riogps://phone-check#token=${jwt}`)).toBe(jwt);
    expect(proofFromReturn("riogps://phone-check#token=abc")).toBeNull();
    expect(proofFromReturn(`https://evil.example/#token=${jwt}`)).toBeNull();
    expect(proofFromReturn(null)).toBeNull();
  });
});
