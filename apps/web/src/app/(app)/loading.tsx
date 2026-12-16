/**
 * Shown at once while a page's data loads, so a click never feels stuck. Still and small on
 * purpose: no moving truck or pulsing blocks between pages (owner, 2026-12-16: the animation
 * made switching pages feel slow). Each page keeps its own loading states for its data.
 */
export default function AppLoading() {
  return (
    <div className="p-4 sm:p-0" role="status" aria-label="Loading">
      <div aria-hidden="true" className="h-7 w-48 rounded-md bg-muted" />
      <div aria-hidden="true" className="mt-2 h-4 w-72 max-w-full rounded-md bg-muted" />
    </div>
  );
}
