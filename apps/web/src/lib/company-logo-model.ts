/**
 * The pixel size of a PNG or JPG read from its own header (no image library): used to refuse
 * oversized or broken logo files before they are stored. Pure, so it is unit-tested.
 */
export function logoImageSize(data: Uint8Array): { width: number; height: number } | null {
  const u16 = (i: number) => (data[i]! << 8) | data[i + 1]!;
  const u32 = (i: number) => data[i]! * 0x1000000 + ((data[i + 1]! << 16) | (data[i + 2]! << 8) | data[i + 3]!);
  // PNG: the 8-byte signature, then the IHDR chunk with width and height.
  if (data.length >= 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
    if (String.fromCharCode(data[12]!, data[13]!, data[14]!, data[15]!) !== "IHDR") return null;
    const width = u32(16);
    const height = u32(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  // JPG: walk the segments to the frame header (SOF0…SOF15, not DHT / JPG / DAC).
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let i = 2;
    while (i + 9 < data.length) {
      if (data[i] !== 0xff) return null;
      const marker = data[i + 1]!;
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker >= 0xd0 && marker <= 0xd9) {
        i += 2;
        continue;
      }
      const len = u16(i + 2);
      if (len < 2) return null;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const height = u16(i + 5);
        const width = u16(i + 7);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      i += 2 + len;
    }
  }
  return null;
}

/**
 * The part of a logo picture that has something in it: the box around every pixel that is not
 * see-through and not (near) white. Empty borders are trimmed on upload so a logo drawn on a big
 * white page still fills the top bar (owner, 2026-12-17: an 844×1200 picture with the logo at the
 * top showed tiny). A small margin is kept. Null when the picture is all empty.
 */
export function logoContentBox(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  opts: { whiteAbove?: number; alphaBelow?: number; marginPct?: number } = {}
): { x: number; y: number; width: number; height: number } | null {
  const white = opts.whiteAbove ?? 245;
  const clear = opts.alphaBelow ?? 16;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3]!;
      if (a < clear) continue;
      if (rgba[i]! >= white && rgba[i + 1]! >= white && rgba[i + 2]! >= white) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const m = Math.round(Math.max(maxX - minX + 1, maxY - minY + 1) * (opts.marginPct ?? 0.04));
  const x = Math.max(0, minX - m);
  const y = Math.max(0, minY - m);
  return { x, y, width: Math.min(width, maxX + 1 + m) - x, height: Math.min(height, maxY + 1 + m) - y };
}
