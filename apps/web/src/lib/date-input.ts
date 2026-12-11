import { DATE_ONLY_MESSAGE, isDateOnly } from "@rio-gps/core";
import { z } from "zod";

/**
 * Zod pieces for calendar dates people type (YYYY-MM-DD). They use the shared `isDateOnly` rule
 * from packages/core, so "2027-02-30" or "2027-13-45" is a 400 with a plain message, never a 500
 * from Postgres or a nonsense date stored as text.
 */

/** A required real date. */
export const dateOnly = (message = DATE_ONLY_MESSAGE) => z.string().trim().refine(isDateOnly, message);

/** Optional: "" (or null) clears it to null; otherwise a real date. */
export const optionalDateOnly = (message = DATE_ONLY_MESSAGE) =>
  z
    .string()
    .trim()
    .transform((s) => (s === "" ? null : s))
    .pipe(z.string().refine(isDateOnly, message).nullable());
