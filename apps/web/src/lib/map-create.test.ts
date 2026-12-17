import { describe, expect, it, vi } from "vitest";
import type { MapOptions } from "maplibre-gl";
import { createMap, isNoWebGlError, NO_MAP_TITLE } from "./map-create";

/** A tiny stand-in for a DOM element: enough for showNoMapNote. */
function fakeContainer() {
  const children: Array<{ attrs: Record<string, string>; kids: Array<{ textContent?: string }> }> = [];
  const make = () => {
    const el = {
      attrs: {} as Record<string, string>,
      kids: [] as Array<{ textContent?: string }>,
      className: "",
      textContent: "",
      setAttribute(k: string, v: string) {
        el.attrs[k] = v;
      },
      append(...k: Array<{ textContent?: string }>) {
        el.kids.push(...k);
      }
    };
    return el;
  };
  const container = {
    style: { position: "" },
    ownerDocument: { createElement: make, defaultView: { getComputedStyle: () => ({ position: "static" }) } },
    querySelector: (sel: string) => (sel === "[data-no-map]" ? children.find((c) => "data-no-map" in c.attrs) ?? null : null),
    appendChild: (c: (typeof children)[number]) => children.push(c)
  };
  return { container, children };
}

const webglError = Object.assign(new Error("Failed to initialize WebGL"), {
  statusMessage: "Could not create a WebGL context, VENDOR = 0xffff"
});

describe("isNoWebGlError", () => {
  it("knows the browser's no-WebGL errors", () => {
    expect(isNoWebGlError(webglError)).toBe(true);
    expect(isNoWebGlError(new Error("webglcontextcreationerror"))).toBe(true);
  });
  it("leaves other errors alone", () => {
    expect(isNoWebGlError(new Error("Cannot read properties of undefined"))).toBe(false);
  });
});

describe("createMap", () => {
  it("returns the map when the browser can draw it", () => {
    const made = { ok: true };
    const Ctor = vi.fn(function (this: unknown) {
      return made;
    }) as unknown as Parameters<typeof createMap>[0];
    expect(createMap(Ctor, {} as MapOptions)).toBe(made);
  });

  it("shows a plain note once and returns null when WebGL is off", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const Ctor = function () {
      throw webglError;
    } as unknown as Parameters<typeof createMap>[0];
    const { container, children } = fakeContainer();
    const opts = { container } as unknown as MapOptions;
    expect(createMap(Ctor, opts)).toBeNull();
    expect(createMap(Ctor, opts)).toBeNull();
    expect(children).toHaveLength(1);
    expect(children[0]?.kids[0]?.textContent).toBe(NO_MAP_TITLE);
    expect(container.style.position).toBe("relative");
    warn.mockRestore();
  });

  it("still throws real bugs", () => {
    const Ctor = function () {
      throw new Error("style missing");
    } as unknown as Parameters<typeof createMap>[0];
    expect(() => createMap(Ctor, {} as MapOptions)).toThrow("style missing");
  });
});
