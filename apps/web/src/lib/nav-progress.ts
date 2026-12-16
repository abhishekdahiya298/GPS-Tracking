/** Whether a click on a link starts a page change inside the app (same tab, same site, a different page). */
export function isInAppNavigation(
  e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean },
  a: { getAttribute(name: string): string | null; href: string },
  here: { origin: string; pathname: string; search: string }
): boolean {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const target = a.getAttribute("target");
  if ((target && target !== "_self") || a.getAttribute("download") !== null) return false;
  let url: URL;
  try {
    url = new URL(a.href);
  } catch {
    return false;
  }
  if (url.origin !== here.origin || url.pathname.startsWith("/api/")) return false;
  return url.pathname !== here.pathname || url.search !== here.search;
}
