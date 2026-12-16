import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/cn";

/**
 * Cards shared by the carrier (A01) and broker (A45) dashboards: the status ring and the
 * "needs attention" list with one action per row.
 */

/** Share in each status: a ring with the total in the middle, and a labelled legend (no colour-only meaning). */
export function StatusDonut({ total, noun, parts }: { total: number; noun: [string, string]; parts: { key: string; label: string; color: string; value: number; href: string }[] }) {
  if (total === 0) return null;
  const R = 42;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const arcs = parts
    .filter((p) => p.value > 0)
    .map((p) => {
      const len = (p.value / total) * C;
      const arc = { key: p.key, color: p.color, len, offset };
      offset += len;
      return arc;
    });
  // A small gap between segments, unless one status is the whole ring.
  const gap = arcs.length > 1 ? 2 : 0;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-4 px-5 pb-5">
      <svg viewBox="0 0 100 100" className="size-28 shrink-0 -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={R} fill="none" stroke="var(--color-muted)" strokeWidth="11" />
        {arcs.map((a) => (
          <circle key={a.key} cx="50" cy="50" r={R} fill="none" stroke={a.color} strokeWidth="11" strokeDasharray={`${Math.max(0, a.len - gap)} ${C}`} strokeDashoffset={-a.offset} className="animate-fade" />
        ))}
        <text x="50" y="50" transform="rotate(90 50 50)" textAnchor="middle" dominantBaseline="central" className="fill-foreground text-[22px] font-semibold tabular-nums">
          {total}
        </text>
        <text x="50" y="66" transform="rotate(90 50 50)" textAnchor="middle" className="fill-muted-foreground text-[8px]">
          {total === 1 ? noun[0] : noun[1]}
        </text>
      </svg>
      <ul className="m-0 grid min-w-40 flex-1 list-none gap-0.5 p-0 text-sm">
        {parts.map((p) => (
          <li key={p.key}>
            <Link href={p.href} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-foreground no-underline hover:bg-canvas">
              <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
              <span className="flex-1 text-muted-foreground">{p.label}</span>
              <strong className="font-semibold tabular-nums">{p.value}</strong>
              <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{Math.round((p.value / total) * 100)}%</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

const TONE = {
  red: { row: "border-danger/25 bg-danger-soft/60 before:bg-danger", icon: "bg-danger text-danger-foreground", word: "text-danger" },
  orange: { row: "border-status-idle/25 bg-[#fff1e6] dark:bg-status-idle/15 before:bg-status-idle", icon: "bg-[#ea580c] text-white", word: "text-status-idle dark:text-[#fb923c]" },
  amber: { row: "border-warning/25 bg-warning-soft/60 before:bg-warning", icon: "bg-warning text-white", word: "text-warning" },
  gray: { row: "border-border bg-muted/50 before:bg-[#526079]", icon: "bg-status-offline text-white", word: "text-muted-foreground" },
  purple: { row: "border-accent-violet/20 bg-[#f3edff] dark:bg-accent-violet/15 before:bg-accent-violet", icon: "bg-[#7c3aed] text-white", word: "text-accent-violet dark:text-[#c4b5fd]" },
  blue: { row: "border-primary/20 bg-primary-soft/50 before:bg-primary", icon: "bg-primary text-white", word: "text-primary" }
} as const;

export type AttentionTone = keyof typeof TONE;

export interface AttentionItem {
  key: string;
  tone: AttentionTone;
  icon: LucideIcon;
  title: string;
  /** Short coloured word first ("Late 35 min"), then the rest in grey. */
  word: string;
  sub: string;
  href: string;
  action: { label: string; href: string };
  /** A small control under the row's words (a load's status pill, which is its status menu). */
  extra?: React.ReactNode;
}

/** Tinted rows, worst first, each with the one thing to do about it. */
export function AttentionList({ items, empty }: { items: AttentionItem[]; empty: React.ReactNode }) {
  if (items.length === 0) return <div className="px-5 pb-5">{empty}</div>;
  return (
    <ul className="m-0 grid list-none gap-2 px-3 pb-3 sm:px-4 sm:pb-4">
      {items.map((it) => {
        const t = TONE[it.tone];
        return (
          <li key={it.key} className={cn("relative flex items-center gap-3 overflow-hidden rounded-lg border py-2.5 pl-4 pr-2.5 before:absolute before:inset-y-0 before:left-0 before:w-1", t.row)}>
            <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg shadow-sm", t.icon)}>
              <it.icon className="size-4" aria-hidden="true" />
            </span>
            <span className="grid min-w-0 flex-1 gap-1">
              <Link href={it.href} className="min-w-0 text-sm text-foreground no-underline hover:underline">
                <span className="block truncate font-semibold">{it.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  <span className={cn("font-semibold", t.word)}>{it.word}</span>
                  {it.sub ? ` · ${it.sub}` : ""}
                </span>
              </Link>
              {it.extra && <span className="flex min-w-0">{it.extra}</span>}
            </span>
            <Link href={it.action.href} className="inline-flex h-8 shrink-0 items-center rounded-md border border-border bg-card px-3 text-xs font-semibold text-navy no-underline shadow-sm hover:bg-primary-soft/60 dark:text-foreground">
              {it.action.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
