"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isInAppNavigation } from "@/lib/nav-progress";

/** Only slow page changes show the bar; fast ones swap straight to the new page (owner, 2026-12-16: speed). */
const SHOW_AFTER_MS = 150;

/**
 * A thin, still bar at the top of the page while a slow page change is under way. Replaces the
 * route-level loading placeholders: React holds a shown placeholder on screen for at least 300 ms,
 * which made every menu click slower than the page itself.
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !isInAppNavigation(e, a, window.location)) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // The new page is on screen: hide the bar and forget a pending one.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setVisible(false);
  }, [pathname, search]);

  if (!visible) return null;
  return (
    <div role="status" aria-label="Loading page" className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 bg-primary/30">
      <div className="h-full w-2/3 bg-primary" />
    </div>
  );
}
