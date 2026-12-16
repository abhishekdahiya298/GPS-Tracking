import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { auth, onSignedOut, tokenStore } from "../api";
import { clearFleetCache } from "../fleet/cache";
import { disablePush } from "../push/service";
import { restoreStart, startAnswerApplies } from "./restore";
import type { CodeKind, SessionUser, SignInResult } from "./service";

const USER_KEY = "rio.session-user";

type State = { status: "loading" } | { status: "signedOut" } | { status: "signedIn"; user: SessionUser | null };

interface SessionValue {
  state: State;
  signIn(email: string, password: string): Promise<SignInResult>;
  verifyCode(pending: string, code: string, kind: CodeKind): Promise<void>;
  /** Emails a reset link (the server answers the same for unknown addresses). */
  requestPasswordReset(email: string): Promise<void>;
  signOut(): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

async function readCachedUser(): Promise<SessionUser | null> {
  try {
    const raw = await SecureStore.getItemAsync(USER_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}
const cacheUser = (user: SessionUser | null) => (user ? SecureStore.setItemAsync(USER_KEY, JSON.stringify(user)) : SecureStore.deleteItemAsync(USER_KEY)).catch(() => undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });

  // Goes up whenever the person signs in or out, or the server ends the session: a start-up
  // answer that arrives after that is out of date and is dropped (see startAnswerApplies).
  const epoch = useRef(0);

  const enter = useCallback(async (known: SessionUser | null) => {
    epoch.current++;
    const user = known ?? (await auth.currentUser().catch(() => null));
    await cacheUser(user);
    setState({ status: "signedIn", user });
  }, []);

  // App start. A phone that was signed in last time opens at once with the name it remembers
  // (no waiting on the network behind the splash screen); the server is asked who this token
  // belongs to at the same time, and its answer confirms the session or ends it.
  useEffect(() => {
    let cancelled = false;
    const startedAt = epoch.current;
    const applies = () => !cancelled && startAnswerApplies(startedAt, epoch.current);
    (async () => {
      const hasToken = Boolean(await tokenStore.get().catch(() => null));
      const start = restoreStart(hasToken, hasToken ? await readCachedUser() : null);
      if (!applies()) return;
      if (start.kind === "known") setState({ status: "signedIn", user: start.who });
      try {
        const user = await auth.currentUser();
        if (!applies()) return;
        await cacheUser(user);
        setState(user ? { status: "signedIn", user } : { status: "signedOut" });
      } catch {
        // No connection or a server problem: a token is still stored, so stay signed in with
        // the last known name. The first request that reaches the server settles it.
        const user = start.kind === "known" ? start.who : await readCachedUser();
        if (applies()) setState({ status: "signedIn", user });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The server ended the session (signed out elsewhere, expired, access removed).
  useEffect(
    () =>
      onSignedOut(() => {
        epoch.current++;
        void cacheUser(null);
        void clearFleetCache();
        setState({ status: "signedOut" });
      }),
    []
  );

  const value = useMemo<SessionValue>(
    () => ({
      state,
      async signIn(email, password) {
        const result = await auth.signIn(email, password);
        if (result.step === "done") await enter(result.user);
        return result;
      },
      requestPasswordReset: (email) => auth.requestPasswordReset(email),
      async verifyCode(pending, code, kind) {
        await auth.verifyCode(pending, code, kind);
        await enter(null);
      },
      async signOut() {
        epoch.current++;
        // While the session still works: tell the server to stop sending alerts to this phone.
        await disablePush(false);
        await auth.signOut();
        await cacheUser(null);
        await clearFleetCache();
        setState({ status: "signedOut" });
      }
    }),
    [state, enter]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}
