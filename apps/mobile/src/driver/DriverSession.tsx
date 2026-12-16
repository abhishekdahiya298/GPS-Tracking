import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { restoreStart, startAnswerApplies } from "../auth/restore";
import { driver, driverTokens, onDriverSignedOut, type DriverMe, type NewAccount, type PhoneStart } from "./api";
import { registerDriverPush } from "./push";
import { phonePermission, sendReport, startTracking, stopTracking } from "./tracking";

const ME_KEY = "rio.driver-me";
const SETUP_KEY = "rio.driver-setup-done";
export const NEW_KEY = "rio.driver-new";

type State = { status: "loading" } | { status: "none" } | { status: "ended"; company: string | null } | { status: "signedIn"; me: DriverMe; setupDone: boolean };

interface DriverSessionValue {
  state: State;
  signInWithInvite(token: string): Promise<void>;
  startPhone(phone: string, intent?: "signin" | "signup" | "reset"): Promise<PhoneStart>;
  verifyPhone(phone: string, code: string, name?: string, account?: NewAccount): Promise<void>;
  /** Sign-in v2: mobile number or email + password. */
  signInPassword(login: string, password: string): Promise<void>;
  /** Set or change the password (after a code sign-in, or from Me). */
  setPassword(password: string, email?: string | null): Promise<void>;
  /** After D2/D2B/D2C: remember set-up is done and start sharing. */
  finishSetup(): Promise<void>;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
  /** The sign-in already ended on the server (left the last company): clear this phone. */
  forget(): Promise<void>;
  /** Leave the "You're signed out" screen. */
  dismissEnded(): void;
}

const Ctx = createContext<DriverSessionValue | null>(null);

const readJson = async <T,>(key: string): Promise<T | null> => {
  try {
    const raw = await SecureStore.getItemAsync(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

export function DriverSessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });

  // Goes up whenever the driver signs in or out, or the company ends the sign-in: a start-up
  // answer that arrives after that is out of date and is dropped (see startAnswerApplies).
  const epoch = useRef(0);

  /** `stillWanted`: only the start-up check passes it, so a late answer can't undo a sign-out. */
  const enter = useCallback(async (stillWanted?: () => boolean) => {
    const me = await driver.me();
    if (stillWanted && !stillWanted()) return;
    await SecureStore.setItemAsync(ME_KEY, JSON.stringify(me)).catch(() => undefined);
    const setupDone = (await SecureStore.getItemAsync(SETUP_KEY).catch(() => null)) === "1";
    setState({ status: "signedIn", me, setupDone });
    if (setupDone) {
      void startTracking(me.company.name);
      void registerDriverPush(false);
      void sendReport();
    }
  }, []);

  // App start. A driver who was signed in last time sees the app at once, with what this phone
  // remembers (no waiting on the network behind the splash screen); the server is asked at the
  // same time and its answer refreshes the screen. Location sharing starts exactly when it did
  // before: after the server answered, or after the request failed for lack of signal.
  useEffect(() => {
    let cancelled = false;
    const startedAt = epoch.current;
    const applies = () => !cancelled && startAnswerApplies(startedAt, epoch.current);
    (async () => {
      if (!(await driverTokens.get())) return !cancelled && setState({ status: "none" });
      const start = restoreStart(true, await readJson<DriverMe>(ME_KEY));
      const setupDone = start.kind === "known" && (await SecureStore.getItemAsync(SETUP_KEY).catch(() => null)) === "1";
      if (!applies()) return;
      if (start.kind === "known") setState({ status: "signedIn", me: start.who, setupDone });
      try {
        await enter(applies);
      } catch {
        // No signal: keep the driver signed in with what we knew; the next request settles it.
        if (!applies()) return;
        if (start.kind === "known") {
          if (setupDone) void startTracking(start.who.company.name);
          return;
        }
        const me = await readJson<DriverMe>(ME_KEY);
        if (!applies()) return;
        if (me) {
          const done = (await SecureStore.getItemAsync(SETUP_KEY).catch(() => null)) === "1";
          setState({ status: "signedIn", me, setupDone: done });
          if (done) void startTracking(me.company.name);
        } else setState({ status: "none" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enter]);

  // The company signed the driver out (or made them inactive): stop at once and say so (D15).
  useEffect(
    () =>
      onDriverSignedOut(() => {
        epoch.current++;
        void stopTracking();
        void (async () => {
          const me = await readJson<DriverMe>(ME_KEY);
          await SecureStore.deleteItemAsync(ME_KEY).catch(() => undefined);
          setState({ status: "ended", company: me?.company.name ?? null });
        })();
      }),
    []
  );

  const value = useMemo<DriverSessionValue>(
    () => ({
      state,
      async signInWithInvite(token) {
        epoch.current++;
        await driver.redeemInvite(token);
        await SecureStore.deleteItemAsync(SETUP_KEY).catch(() => undefined);
        await enter();
      },
      startPhone: (phone, intent) => driver.startPhone(phone, intent),
      async signInPassword(login, password) {
        epoch.current++;
        await driver.signInPassword(login, password);
        await SecureStore.deleteItemAsync(SETUP_KEY).catch(() => undefined);
        await enter();
      },
      async setPassword(password, email) {
        epoch.current++;
        await driver.setPassword(password, email);
        await enter();
      },
      async verifyPhone(phone, code, name, account) {
        epoch.current++;
        const r = await driver.verifyPhone(phone, code, name, account);
        // A brand-new account sees "You're in" (D1C) before the set-up steps.
        if (r.created) await SecureStore.setItemAsync(NEW_KEY, "1").catch(() => undefined);
        await SecureStore.deleteItemAsync(SETUP_KEY).catch(() => undefined);
        await enter();
      },
      async finishSetup() {
        await SecureStore.setItemAsync(SETUP_KEY, "1").catch(() => undefined);
        if (state.status === "signedIn") {
          setState({ ...state, setupDone: true });
          await startTracking(state.me.company.name);
          void sendReport();
        }
      },
      async refresh() {
        try {
          await enter();
        } catch {
          // keep what we have
        }
      },
      async signOut() {
        epoch.current++;
        await stopTracking();
        await driver.setPushToken(null).catch(() => undefined);
        await driver.signOut();
        await SecureStore.deleteItemAsync(ME_KEY).catch(() => undefined);
        await SecureStore.deleteItemAsync(SETUP_KEY).catch(() => undefined);
        setState({ status: "none" });
      },
      async forget() {
        epoch.current++;
        await stopTracking();
        await driverTokens.clear();
        await SecureStore.deleteItemAsync(ME_KEY).catch(() => undefined);
        await SecureStore.deleteItemAsync(SETUP_KEY).catch(() => undefined);
        setState({ status: "none" });
      },
      dismissEnded: () => {
        epoch.current++;
        setState({ status: "none" });
      }
    }),
    [state, enter]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDriverSession(): DriverSessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDriverSession must be used inside DriverSessionProvider");
  return v;
}

export { phonePermission };
