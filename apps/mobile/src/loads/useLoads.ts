import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ApiError } from "../api";

/** How often an open list or load refreshes on its own. */
export const LOADS_POLL_MS = 30_000;

/**
 * Fetches while the screen is in view and again every 30 s; pull-to-refresh calls `refresh`.
 * Keeps the last good answer when a refresh fails (shown with a banner).
 */
export function usePolled<T>(fetcher: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;

  const refresh = useCallback(async () => {
    try {
      const d = await fetchRef.current();
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load. Check your connection.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      const t = setInterval(() => void refresh(), LOADS_POLL_MS);
      return () => clearInterval(t);
      
    }, [refresh, ...deps])
  );

  return { data, error, loading, refresh, setData };
}
