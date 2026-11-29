"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

export function SettingsTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  const pathname = usePathname() ?? "";
  return (
    <nav aria-label="Settings" className="mb-4 inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-card p-1 shadow-[0_1px_2px_rgba(15,23,42,.05),inset_0_0_0_1px_var(--color-border)]">
      {tabs.map((t) => {
        const on = pathname === t.href || pathname.startsWith(`${t.href}/`);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cn("rounded-lg px-3.5 py-2 text-sm font-semibold no-underline transition-colors", on ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
