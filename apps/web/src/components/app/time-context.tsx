"use client";
import { dateFormatter, type DateFormatter, type TimeFormat } from "@rio-gps/core/timezones";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

const Ctx = createContext<DateFormatter>(dateFormatter("UTC", "12h"));
/** The server's clock when it rendered this page (ms). Null outside the app frame. */
const NowCtx = createContext<number | null>(null);

/**
 * The signed-in person's effective time zone and clock (their own choice, else the
 * organization's), resolved on the server. Server and browser therefore render the
 * same text: no hydration differences and no dependence on the device's clock settings.
 * `renderedAt` is the server's clock for this render, so "12 min" texts match while hydrating.
 */
export function TimeProvider({ timeZone, timeFormat, renderedAt = null, children }: { timeZone: string; timeFormat: TimeFormat; renderedAt?: number | null; children: ReactNode }) {
  const value = useMemo(() => dateFormatter(timeZone, timeFormat), [timeZone, timeFormat]);
  return (
    <Ctx.Provider value={value}>
      <NowCtx.Provider value={renderedAt}>{children}</NowCtx.Provider>
    </Ctx.Provider>
  );
}

export function useTime(): DateFormatter {
  return useContext(Ctx);
}

/** Set once the first page has hydrated: later screens start from the browser's clock. */
let hydrated = false;

/**
 * "Now" for texts like "Stopped · 12 min" or "expires in 3 days". The first render (on the server
 * and while the browser hydrates) uses the server's render time, so both produce the same text
 * (no React error #418); after that it follows the browser clock and refreshes every `tickMs`.
 */
export function useNow(tickMs = 30_000): number {
  const serverNow = useContext(NowCtx);
  const [now, setNow] = useState(() => (hydrated || serverNow === null ? Date.now() : serverNow));
  useEffect(() => {
    hydrated = true;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(id);
  }, [tickMs]);
  return now;
}
