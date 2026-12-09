"use client";
import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface SettingsSection {
  id: string;
  title: string;
  /** One line on what is set now ("Miles · Eastern · 12-hour"), so nobody has to open a section to check. */
  summary?: ReactNode;
  icon: LucideIcon;
  tone?: "danger";
  content: ReactNode;
}

/**
 * A settings page as a short list of sections (most used first) with one open at a time, instead of
 * a long wall of cards. The open section is in the URL (?s=), so a link can point straight at it.
 * Other sections stay mounted (hidden), so switching never loses unsaved changes.
 */
export function SettingsSections({ sections, label }: { sections: SettingsSection[]; label: string }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const asked = params.get("s");
  const open = sections.find((s) => s.id === asked)?.id ?? sections[0]?.id;
  const go = (id: string) => {
    const next = new URLSearchParams(params.toString());
    if (id === sections[0]?.id) next.delete("s");
    else next.set("s", id);
    const q = next.toString();
    router.replace(q ? `${path}?${q}` : path, { scroll: false });
  };
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
      <nav aria-label={label} className="min-w-0 lg:sticky lg:top-4">
        <ul className="m-0 flex list-none gap-1.5 overflow-x-auto p-0 pb-1 lg:grid lg:overflow-visible lg:rounded-2xl lg:border lg:border-border lg:bg-background lg:p-2 lg:shadow-card">
          {sections.map((s) => {
            const on = s.id === open;
            const Icon = s.icon;
            return (
              <li key={s.id} className="shrink-0">
                <button
                  type="button"
                  aria-current={on ? "page" : undefined}
                  onClick={() => go(s.id)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors lg:border-transparent",
                    on ? "border-primary/30 bg-primary-soft" : "border-border bg-background hover:bg-muted"
                  )}
                >
                  <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", s.tone === "danger" ? "bg-danger-soft text-danger" : on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="grid min-w-0 flex-1">
                    <b className={cn("whitespace-nowrap text-ui lg:whitespace-normal", s.tone === "danger" ? "text-danger" : on ? "text-primary" : "text-foreground")}>{s.title}</b>
                    {s.summary && <span className="hidden truncate text-2xs text-muted-foreground lg:block">{s.summary}</span>}
                  </span>
                  <ChevronRight className={cn("hidden size-4 shrink-0 lg:block", on ? "text-primary" : "text-muted-foreground/50")} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="min-w-0">
        {sections.map((s) => (
          <section key={s.id} aria-label={s.title} hidden={s.id !== open} className={cn("min-w-0 gap-4", s.id === open ? "grid" : "hidden")}>
            {s.content}
          </section>
        ))}
      </div>
    </div>
  );
}
