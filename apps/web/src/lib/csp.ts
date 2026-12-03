/**
 * Content-Security-Policy for HTML pages (set per request by middleware.ts).
 * Scripts: only Next's own, authorised by a per-request nonce ('strict-dynamic'
 * lets those load their chunks) — no inline or third-party script can run.
 * Map: MapLibre fetches the OpenFreeMap style, tiles, glyphs and sprites
 * (connect-src/img-src) and runs its renderer in a blob: worker.
 */
export const MAP_TILE_ORIGIN = "https://tiles.openfreemap.org";
/** Google package: Google map tiles and their copyright lookup (lib/map-style.ts). */
export const GOOGLE_TILE_ORIGIN = "https://tile.googleapis.com";

/**
 * Firebase phone codes (/phone-check and sign-up): Google's invisible reCAPTCHA (its script is
 * loaded by Firebase, so 'strict-dynamic' covers it), its frames, and Firebase's auth endpoints.
 */
const FIREBASE_PHONE = {
  connect: ["https://identitytoolkit.googleapis.com", "https://securetoken.googleapis.com", "https://www.google.com"],
  frame: ["https://www.google.com", "https://recaptcha.google.com", "https://*.firebaseapp.com"],
  img: ["https://www.gstatic.com"]
};

export function buildCsp(nonce: string, isDev = process.env.NODE_ENV !== "production", opts: { firebasePhone?: boolean } = {}): string {
  const fb = opts.firebasePhone ? FIREBASE_PHONE : { connect: [], frame: [], img: [] };
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])],
    // React style props and MapLibre's inline element styles need inline styles.
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", MAP_TILE_ORIGIN, ...fb.img],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", MAP_TILE_ORIGIN, GOOGLE_TILE_ORIGIN, ...fb.connect],
    "worker-src": ["'self'", "blob:"],
    "child-src": ["blob:"],
    ...(fb.frame.length ? { "frame-src": fb.frame } : {}),
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    ...(isDev ? {} : { "upgrade-insecure-requests": [] })
  };
  return Object.entries(directives)
    .map(([k, v]) => (v.length ? `${k} ${v.join(" ")}` : k))
    .join("; ");
}

export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
