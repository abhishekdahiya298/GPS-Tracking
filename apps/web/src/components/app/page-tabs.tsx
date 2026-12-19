"use client";
import { Bell, Building2, CalendarClock, CreditCard, Cpu, FileBarChart, Hexagon, Lock, Mail, MapPin, Package, Settings, Truck, UserCircle, Users, Wrench, type LucideIcon } from "lucide-react";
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
  /** A number next to the label (e.g. active drivers, loads in progress). */
  count?: number;
}

/** One icon per tab, by address, so every tab bar in the app looks the same. */
const TAB_ICON: Record<string, LucideIcon> = {
  "/vehicles": Truck,
  "/devices": Cpu,
  "/maintenance": Wrench,
  "/maintenance/renewals": CalendarClock,
  "/drivers": Users,
  "/drivers/loads": Package,
  "/alerts": Bell,
  "/geofences": Hexagon,
  "/reports": FileBarChart,
  "/reports/schedules": Mail,
  "/settings/organization": Building2,
  "/settings/team": Users,
  "/settings/places": MapPin,
  "/settings/plan": CreditCard,
  "/settings/account": UserCircle
};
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
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white shadow-card 2xl:size-11">
      <Icon className="size-[18px] 2xl:size-5" />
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
    <nav aria-label={`${group.title} sections`} className="mb-3 flex 2xl:mb-4">
      {/* One segmented bar: every tab has its icon; the open one is a raised card with the brand colour. */}
      <div className="inline-flex max-w-full flex-wrap gap-1 rounded-2xl bg-card p-1 shadow-[0_1px_2px_rgba(15,23,42,.05),inset_0_0_0_1px_var(--color-border)]">
        {group.tabs.map((t) => {
          const active = t === on;
          const Icon = TAB_ICON[t.href];
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group inline-flex h-10 items-center gap-2 rounded-xl pl-1.5 pr-3.5 text-sm font-semibold no-underline transition-[background,box-shadow,color] duration-150",
                active
                  ? "bg-primary-soft text-navy shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--color-navy-2)_35%,transparent),0_6px_14px_-8px_var(--color-navy)] dark:text-foreground"
                  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
              )}
            >
              {Icon && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-lg transition-colors",
                    active ? "bg-[linear-gradient(135deg,#1d4fb8,var(--color-navy))] text-white shadow-[0_3px_8px_-3px_var(--color-navy)]" : "bg-muted text-muted-foreground group-hover:text-foreground"
                  )}
                >
                  <Icon className="size-4" />
                </span>
              )}
              <span className={cn(!Icon && "pl-2")}>{t.label}</span>
              {t.count !== undefined && (
                <span className={cn("grid h-5 min-w-[22px] place-items-center rounded-full px-1.5 text-2xs font-extrabold tabular-nums", active ? "bg-navy text-white dark:bg-primary" : "bg-muted text-muted-foreground")}>{t.count}</span>
              )}
              {t.locked && <Lock className="size-3.5 opacity-70" aria-label="Not in your plan" />}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
