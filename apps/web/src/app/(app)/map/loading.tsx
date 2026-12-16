/** The map page fills the frame: a still, empty canvas until the map itself takes over (no animation). */
export default function Loading() {
  return <div className="absolute inset-0 bg-canvas" role="status" aria-label="Loading" />;
}
