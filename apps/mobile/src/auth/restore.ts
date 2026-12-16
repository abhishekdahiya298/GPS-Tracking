/**
 * App start, before the server has answered. A phone that was signed in last time opens straight
 * into the app with what it knew (the same thing it already does with no signal); the server's
 * answer then confirms it or ends the session. Only a phone with a sign-in but nothing remembered
 * has to wait for the server.
 */
export type RestoreStart<T> =
  /** No sign-in stored on this phone: the welcome screen, no request. */
  | { kind: "nobody" }
  /** Signed in last time and remembered: show the app now, check with the server meanwhile. */
  | { kind: "known"; who: T }
  /** A sign-in is stored but nothing is remembered about it: wait for the server. */
  | { kind: "ask" };

export function restoreStart<T>(hasToken: boolean, remembered: T | null): RestoreStart<T> {
  if (!hasToken) return { kind: "nobody" };
  return remembered ? { kind: "known", who: remembered } : { kind: "ask" };
}

/**
 * Whether the start-up answer from the server may still be applied. It may not once the person
 * signed in or out themselves, or the server ended the session, while the check was on its way:
 * that later event is the truth, and a late answer must not undo it.
 */
export function startAnswerApplies(startedAtEpoch: number, epochNow: number): boolean {
  return startedAtEpoch === epochNow;
}
