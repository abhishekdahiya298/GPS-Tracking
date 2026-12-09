"use client";
import { Bell, FileBarChart, Lock, Settings, Truck, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Pages that share one menu item (C18 / A04–A31): Vehicles · GPS devices · Maintenance ·
 * Renewals, Drivers · Loads, Alerts · Zones, Reports · Emailed reports, Settings' tabs. Their segment layout sets
 * the group; every page in it then opens with the group's title and icon and the same tab bar
 * under the header, so the side menu stays short and the screens all start the same way.
 */
export type TabGroupIcon = "truck" | "users" | "bell" | "reports" | "settings";
export interface PageTab {
  href: string;
  label: string;
  /** Not in the plan: shown with a lock (the page shows what the plan would add). */
  locked?: boolean;
}
export interface TabGroup {
  title: string;
  icon: TabGroupIcon;
  tabs: PageTab[];
}

const ICON: Record<TabGroupIcon, LucideIcon> = { truck: Truck, users: Users, bell: Bell, reports: FileBarChart, settings: Settings };
const Ctx = createContext<TabGroup | null>(null);

export function PageTabsProvider({ group, children }: { group: TabGroup; children: ReactNode }) {
  return <Ctx.Provider value={group}>{children}</Ctx.Provider>;
}

/** The tab for this page: the longest tab address the path starts with (exact pages only). */
function activeTab(group: TabGroup, pathname: string): PageTab | null {
  const hits = group.tabs.filter((t) => pathname === t.href);
  return hits.sort((a, b) => b.href.length - a.href.length)[0] ?? null;
}

/** The group title for the h1 (the page's own title when it isn't in a group). */
export function useGroupTitle(title: ReactNode): ReactNode {
  const group = useContext(Ctx);
  const pathname = usePathname() ?? "";
  return group && group.tabs.length > 1 && activeTab(group, pathname) ? group.title : title;
}

export function GroupIcon({ fallback }: { fallback?: ReactNode }) {
  const group = useContext(Ctx);
  const pathname = usePathname() ?? "";
  if (!group || group.tabs.length < 2 || !activeTab(group, pathname)) return <>{fallback}</>;
  const Icon = ICON[group.icon];
  return (
    <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white shadow-card">
      <Icon className="size-5" />
    </span>
  );
}

export function GroupTitle({ title }: { title: ReactNode }) {
  return <>{useGroupTitle(title)}</>;
}

/** The tab bar under the page header (nothing outside a group, or on a page that isn't a tab). */
export function PageTabsBar() {
  const group = useContext(Ctx);
  const pathname = usePathname() ?? "";
  if (!group || group.tabs.length < 2) return null;
  const on = activeTab(group, pathname);
  if (!on) return null;
  return (
    <nav aria-label={`${group.title} sections`} className="-mt-1 mb-4 flex flex-wrap items-end gap-0.5 border-b border-border">
      {group.tabs.map((t) => {
        const active = t === on;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative inline-flex h-10 items-center gap-1.5 rounded-t-lg px-3.5 text-sm font-semibold no-underline transition-colors",
              active ? "bg-card text-navy shadow-[inset_0_0_0_1px_var(--color-border)] dark:text-foreground" : "text-muted-foreground hover:bg-card/60 hover:text-foreground"
            )}
          >
            {t.label}
            {t.locked && <Lock className="size-3.5 opacity-70" aria-label="Not in your plan" />}
            {active && <span aria-hidden="true" className="absolute inset-x-2.5 -bottom-px h-[3px] rounded-t bg-navy-2 dark:bg-primary" />}
          </Link>
        );
      })}
    </nav>
  );
}
