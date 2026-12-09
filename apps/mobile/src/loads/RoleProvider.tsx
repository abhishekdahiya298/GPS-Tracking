/**
 * Which app an owner gets (WF4): a carrier sees the fleet tabs, a broker the broker tabs. Read from
 * the company's plan (/api/plan, the same switch as the website's side menu) and kept on the phone,
 * so the right tabs show at once on the next start.
 */
import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadsApi, type PlanInfo } from "./api";

export type Role = "fleet" | "broker";
const KEY = "rio.role";

interface RoleValue {
  role: Role;
  plan: PlanInfo | null;
  /** Days left in the free trial, or null when not on a trial. */
  trialDays: number | null;
  locked: (feature: string) => boolean;
  /** The person's role allows this ("loads.write"). True until the plan has loaded, and on older servers. */
  can: (permission: string) => boolean;
  refresh(): Promise<void>;
}

const RoleContext = createContext<RoleValue | null>(null);

const roleOf = (p: PlanInfo | null): Role => (p?.menu === "broker" ? "broker" : "fleet");

function readRole(): Role {
  try {
    return SecureStore.getItem(KEY) === "broker" ? "broker" : "fleet";
  } catch {
    return "fleet";
  }
}

export function RoleProvider({ children }: { children: ReactNode }) {
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [role, setRole] = useState<Role>(readRole);

  const refresh = useCallback(async () => {
    try {
      const p = await loadsApi.plan();
      setPlan(p);
      const r = roleOf(p);
      setRole(r);
      try {
        SecureStore.setItem(KEY, r);
      } catch {
        // stays as it is for this run
      }
    } catch {
      // No connection (or the server was slow to answer): keep the last known role and try again
      // shortly, so the plan's locks and trial reminder still arrive without restarting the app.
      retry.current = setTimeout(() => void refreshRef.current(), 15_000);
    }
  }, []);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => () => {
    if (retry.current) clearTimeout(retry.current);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<RoleValue>(() => {
    const end = plan?.trialEndsAt ? new Date(plan.trialEndsAt).getTime() : null;
    const trialDays = end && end > Date.now() ? Math.ceil((end - Date.now()) / 86_400_000) : null;
    return { role, plan, trialDays, locked: (f) => !!plan?.lockedFeatures.includes(f), can: (p) => !plan?.permissions || plan.permissions.includes(p), refresh };
  }, [role, plan, refresh]);

  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
}

export function useRole(): RoleValue {
  const v = useContext(RoleContext);
  if (!v) throw new Error("useRole must be used inside RoleProvider");
  return v;
}
