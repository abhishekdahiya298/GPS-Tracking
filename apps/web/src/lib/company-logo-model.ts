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
