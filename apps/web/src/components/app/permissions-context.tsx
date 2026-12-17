"use client";
import type { Permission } from "@rio-gps/core";
import { createContext, useContext, type ReactNode } from "react";

/**
 * The signed-in person's permissions (rbac + plan), filled by the app layout from the same check
 * the APIs make. UI only: it hides actions the person can't take; every route still checks.
 */
const Ctx = createContext<ReadonlySet<string>>(new Set());

export function PermissionsProvider({ permissions, children }: { permissions: readonly Permission[]; children: ReactNode }) {
  return <Ctx.Provider value={new Set(permissions)}>{children}</Ctx.Provider>;
}

/** False outside the provider. */
export function useCan(permission: Permission): boolean {
  return useContext(Ctx).has(permission);
}
