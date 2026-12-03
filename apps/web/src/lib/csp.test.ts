import { describe, expect, it } from "vitest";
import { buildCsp, newNonce } from "./csp";

describe("CSP", () => {
  it("production policy allows only nonced scripts and the tile origin", () => {
    const csp = buildCsp("abc123", false);
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).toContain("connect-src 'self' https://tiles.openfreemap.org");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
  });
  it("allows Google's phone-code check only where asked", () => {
    expect(buildCsp("n", false)).not.toContain("identitytoolkit");
    expect(buildCsp("n", false)).not.toContain("frame-src");
    const csp = buildCsp("n", false, { firebasePhone: true });
    expect(csp).toContain("https://identitytoolkit.googleapis.com");
    expect(csp).toContain("frame-src https://www.google.com https://recaptcha.google.com https://*.firebaseapp.com");
    expect(csp).toMatch(/script-src 'self' 'nonce-n' 'strict-dynamic'(;|$)/);
  });
  it("nonces are random base64", () => {
    const a = newNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(newNonce()).not.toBe(a);
  });
});
