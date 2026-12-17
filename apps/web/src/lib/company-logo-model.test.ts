import { describe, expect, it } from "vitest";
import { logoContentBox, logoImageSize } from "./company-logo-model";

const png = (w: number, h: number) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
// SOI, an APP0 segment, then SOF0 with height 132 and width 270.
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x84, 0x01, 0x0e, 0x03, 0x01, 0x22, 0x00]);

describe("logo picture size", () => {
  it("reads a PNG's size from its header", () => {
    expect(logoImageSize(png(270, 132))).toEqual({ width: 270, height: 132 });
    expect(logoImageSize(png(5000, 10))).toEqual({ width: 5000, height: 10 });
  });
  it("reads a JPG's size from its frame header", () => {
    expect(logoImageSize(jpg)).toEqual({ width: 270, height: 132 });
  });
  it("answers null for anything else or a broken file", () => {
    expect(logoImageSize(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(logoImageSize(png(0, 10))).toBeNull();
    expect(logoImageSize(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(logoImageSize(new Uint8Array())).toBeNull();
  });
});

describe("logoContentBox", () => {
  // A 10×20 white picture with a red 6×4 mark near the top.
  const pic = (bg: [number, number, number, number]) => {
    const w = 10, h = 20;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) d.set(bg, i * 4);
    for (let y = 2; y < 6; y++) for (let x = 2; x < 8; x++) d.set([200, 20, 20, 255], (y * w + x) * 4);
    return { d, w, h };
  };
  it("finds the mark on a white page", () => {
    const { d, w, h } = pic([255, 255, 255, 255]);
    expect(logoContentBox(d, w, h, { marginPct: 0 })).toEqual({ x: 2, y: 2, width: 6, height: 4 });
  });
  it("finds the mark on a see-through page and keeps a margin inside the picture", () => {
    const { d, w, h } = pic([0, 0, 0, 0]);
    expect(logoContentBox(d, w, h, { marginPct: 0.2 })).toEqual({ x: 1, y: 1, width: 8, height: 6 });
  });
  it("is null for an empty picture", () => {
    expect(logoContentBox(new Uint8ClampedArray(4 * 4 * 4), 4, 4)).toBeNull();
  });
});
