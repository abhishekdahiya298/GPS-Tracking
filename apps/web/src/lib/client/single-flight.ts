import { useRef } from "react";

/**
 * One request at a time for a button or form: a second click (or Enter) while the first
 * request is still running is ignored instead of sending the same thing twice. React state
 * such as `loading` only disables a button after the next render, which a fast double click beats.
 */
export function singleFlight() {
  let running = false;
  return {
    get running() {
      return running;
    },
    /** Runs `fn` unless a run is still going; returns undefined when skipped. */
    async run<T>(fn: () => Promise<T>): Promise<T | undefined> {
      if (running) return undefined;
      running = true;
      try {
        return await fn();
      } finally {
        running = false;
      }
    }
  };
}

/** The same guard kept for the life of a component. */
export function useSingleFlight() {
  const ref = useRef<ReturnType<typeof singleFlight> | null>(null);
  if (!ref.current) ref.current = singleFlight();
  return ref.current;
}
