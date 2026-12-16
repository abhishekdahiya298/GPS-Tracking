import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LoadStatusControl } from "./load-status-control";

const html = (status: "invited" | "tracking" | "in_transit" | "delivered" | "cancelled", canWrite: boolean, plain = false) =>
  renderToStaticMarkup(
    <LoadStatusControl load={{ id: "l1", reference: "PO-4461", status }} canWrite={canWrite} plain={plain} className="pill">
      In transit
    </LoadStatusControl>
  );

describe("LoadStatusControl (status pill on the Loads list)", () => {
  it("is a button with a clear name for people who can change loads", () => {
    const out = html("in_transit", true);
    expect(out).toContain("<button");
    expect(out).toContain('aria-label="Change status of load PO-4461"');
    expect(out).toContain('aria-haspopup="menu"');
    expect(out).toContain("In transit");
  });

  it("stays a plain pill without loads.write", () => {
    const out = html("in_transit", false);
    expect(out).toBe('<span class="pill">In transit</span>');
  });

  it("stays a plain pill for ended and not-yet-accepted loads, and when asked to", () => {
    for (const s of ["invited", "delivered", "cancelled"] as const) expect(html(s, true)).not.toContain("<button");
    expect(html("tracking", true, true)).not.toContain("<button");
  });
});
