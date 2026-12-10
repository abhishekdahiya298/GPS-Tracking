"use client";
import { useEffect, useRef } from "react";

/**
 * Form messages must follow the form: once the person changes what a message is about, it goes
 * (2026-12-10: "Enter the load number." stayed after the number was typed). `clear` runs when any
 * of `values` changes after the first render, never on the first one.
 */
export function useClearOnChange(values: readonly unknown[], clear: () => void): void {
  const key = JSON.stringify(values);
  const last = useRef(key);
  const cb = useRef(clear);
  cb.current = clear;
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    cb.current();
  }, [key]);
}

/** What a new load still needs, from the fields as they are now (the dialog shows it after a submit). */
export function newLoadMissing(f: { broker: boolean; editing: boolean; brokerPhone: string; reference: string; pickup: unknown; delivery: unknown; noPhone: boolean; driverFirstName: string }): string | null {
  if (f.broker && !f.editing && !f.brokerPhone.trim()) return "Enter the driver's mobile number. They get the load in the RIO GPS app.";
  if (!f.reference.trim()) return "Enter the load number.";
  if (!f.pickup || !f.delivery) return "Find the pickup and the delivery.";
  if (f.noPhone) return `Add ${f.driverFirstName}'s mobile number first, or follow the truck's tracker.`;
  return null;
}
