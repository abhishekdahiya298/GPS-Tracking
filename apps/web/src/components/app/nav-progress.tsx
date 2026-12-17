"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAnyBusy } from "@/lib/busy";
import { isInAppNavigation } from "@/lib/nav-progress";
import { ProgressBar } from "./progress-bar";

/** Only slow page changes show the bar; fast ones swap straight to the new page (owner, 2026-12-16: speed). */
const SHOW_AFTER_MS = 150;

/**
 * A thin sliding bar at the top of the page while a slow page change is under way. Replaces the
 * route-level loading placeholders: React holds a shown placeholder on screen for at least 300 ms,
 * which made every menu click slower than the page itself.
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const [visible, setVisible] = useState(false);
  // A search, filter or page change in any table (or another loading list) shows the same bar.
  const listBusy = useAnyBusy();
  const [listVisible, setListVisible] = useState(false);
  useEffect(() => {
    if (!listBusy) return setListVisible(false);
    const t = setTimeout(() => setListVisible(true), SHOW_AFTER_MS);
    return () => clearTimeout(t);
  }, [listBusy]);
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

  if (!visible && !listVisible) return null;
  return <ProgressBar label="Loading page" className="fixed inset-x-0 top-0 z-[100] h-[3px]" />;
}
