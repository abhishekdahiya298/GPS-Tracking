"use client";
import { useEffect, useSyncExternalStore } from "react";

/**
 * One app-wide "something is loading" signal. Tables, search boxes and the top bar read it, so
 * every list shows the same loading state while a search, filter or page change is under way
 * (owner, 2026-12-17: no progress bar when searching).
 */
let count = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function busyStart(): () => void {
  count++;
  emit();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    count = Math.max(0, count - 1);
    emit();
  };
}

export function isBusy(): boolean {
  return count > 0;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** True while any list, search or page change is loading. */
export function useAnyBusy(): boolean {
  return useSyncExternalStore(subscribe, isBusy, () => false);
}

/** Marks the app busy while `on` is true. */
export function useBusySignal(on: boolean): void {
  useEffect(() => (on ? busyStart() : undefined), [on]);
}
