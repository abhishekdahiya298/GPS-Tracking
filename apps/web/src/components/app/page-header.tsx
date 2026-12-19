import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { GroupIcon, GroupTitle, PageTabsBar } from "./page-tabs";

export interface Crumb {
  label: string;
  href?: string;
}

export function Breadcrumbs({ items, onDark }: { items: Crumb[]; onDark?: boolean }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className={cn("m-0 flex list-none flex-wrap items-center gap-1 p-0 text-xs", onDark ? "text-white/75" : "text-muted-foreground")}>
        {items.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="size-3" aria-hidden="true" />}
            {c.href && i < items.length - 1 ? (
              <Link href={c.href} className={cn("no-underline hover:underline", onDark ? "text-white/75 hover:text-white" : "text-muted-foreground hover:text-foreground")}>
                {c.label}
              </Link>
            ) : (
              <span aria-current={i === items.length - 1 ? "page" : undefined}>{c.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Page title + one-line purpose + primary actions (design system: A01, A04, A09). Plain on the
 * page background with an optional navy icon tile, so the coloured tiles and cards below carry
 * the colour. Every page starts with this, so every screen opens the same way.
 */
export function PageHeader({ title, description, actions, breadcrumbs, className, icon: Icon }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; breadcrumbs?: Crumb[]; className?: string; icon?: LucideIcon }) {
  const ownIcon = Icon ? (
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white shadow-card 2xl:size-11">
      <Icon className="size-[18px] 2xl:size-5" />
    </span>
  ) : null;
  return (
    <>
    <div className={cn("page-band mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between 2xl:mb-4", className)}>
      <div className="flex min-w-0 items-center gap-3">
        {/* Inside a tab group (Vehicles, Alerts & zones, Reports, Settings) the group's icon and title lead. */}
        <GroupIcon fallback={ownIcon} />
        <div className="min-w-0">
          {breadcrumbs && breadcrumbs.length > 1 && (
            <div className="mb-0.5">
              <Breadcrumbs items={breadcrumbs} />
            </div>
          )}
          <h1 className="m-0 text-xl font-bold leading-7 tracking-tight text-navy dark:text-foreground 2xl:text-2xl 2xl:leading-8">
            <GroupTitle title={title} />
          </h1>
          {description && (
            <p className="m-0 max-w-3xl truncate text-sm text-muted-foreground" title={typeof description === "string" ? description : undefined}>
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>}
    </div>
    <PageTabsBar />
    </>
  );
}
