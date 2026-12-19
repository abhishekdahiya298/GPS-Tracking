"use client";
import { ink } from "@/lib/ink";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/cn";

/**
 * Building blocks shared by every list page (trackers, SIMs, customers…), so tables look and
 * behave the same: compact coloured filter tiles, a coloured icon cell and inline row actions.
 */

export interface TileOption<T extends string> {
  value: T;
  label: string;
  count: number;
  icon: LucideIcon;
  /** Hex colour of this state; the tile is tinted with it and filled when selected. */
  color: string;
}

/** One row of compact, colour-coded filter tiles (count + label). Acts as a radio group. */
export function FilterTiles<T extends string>({ value, options, onChange, label, keep, className = "mb-3" }: { value: T; options: TileOption<T>[]; onChange: (v: T) => void; label: string; /** Long filter lists: tiles after the first `keep` hide while their count is 0. */ keep?: number; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.filter((o, i) => keep === undefined || i < keep || o.count > 0 || o.value === value).map((o) => {
        const on = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            style={{
              borderColor: on ? o.color : `color-mix(in srgb, ${o.color} 28%, var(--color-border))`,
              background: on ? `linear-gradient(135deg, ${o.color}, color-mix(in srgb, ${o.color} 72%, #000))` : `linear-gradient(135deg, var(--color-background) 40%, color-mix(in srgb, ${o.color} 13%, var(--color-background)))`
            }}
            className={cn(
              "group inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border pl-1 pr-2.5 text-left 2xl:h-11 2xl:gap-2 2xl:pl-1.5 2xl:pr-3 shadow-card transition-all duration-150 hover:-translate-y-px",
              on ? "text-white" : "text-foreground"
            )}
          >
            <span className="grid size-7 place-items-center rounded-lg 2xl:size-8" style={{ background: on ? "rgb(255 255 255 / 0.2)" : `color-mix(in srgb, ${o.color} 16%, transparent)`, color: on ? "#fff" : o.color }}>
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold tabular-nums 2xl:text-base">{o.count}</span>
            <span className={cn("whitespace-nowrap text-ui font-medium", on ? "text-white/90" : "text-muted-foreground")}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** First cell of a row: a tinted icon tile, a title and up to two quiet lines. */
export function IconCell({ icon: Icon, color, title, lines }: { icon: LucideIcon; color: string; title: ReactNode; lines?: ReactNode[] }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in srgb, ${color} 15%, transparent)`, color, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 25%, transparent)` }}>
        <Icon className="size-[18px]" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <div className="truncate font-medium text-foreground">{title}</div>
        {lines?.filter(Boolean).map((l, i) => (
          <div key={i} className="truncate text-xs text-muted-foreground">
            {l}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface RowAction {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  /** "danger" for destructive actions (red). */
  tone?: "danger";
  /** Icon colour; defaults to a meaning-based colour from ACTION_COLOR or the brand blue. */
  color?: string;
  hidden?: boolean;
  /** Renders a link instead of a button. */
  href?: string;
}

/** One colour per kind of action, the same on every page. */
export const ACTION_COLOR = {
  map: "#1d4ed8",
  history: "#6d28d9",
  edit: "#b45309",
  link: "#0f766e",
  unlink: "#c2410c",
  share: "#0369a1",
  danger: "#b91c1c",
  neutral: "#475569"
} as const;

/** Meaning-based colour from the action's label, so every page colours the same action the same way. */
function colorFor(label: string): string {
  const l = label.toLowerCase();
  if (/unassign|take (out|off)|return|unlink|remove from/.test(l)) return ACTION_COLOR.unlink;
  if (/map/.test(l)) return ACTION_COLOR.map;
  if (/trip|history|track/.test(l)) return ACTION_COLOR.history;
  if (/edit|rename/.test(l)) return ACTION_COLOR.edit;
  if (/assign|move|put |link|stock/.test(l)) return ACTION_COLOR.link;
  if (/share/.test(l)) return ACTION_COLOR.share;
  if (/deactivate|retire|delete/.test(l)) return ACTION_COLOR.danger;
  return ACTION_COLOR.neutral;
}

/**
 * Row actions, the same on every list: one "Manage" (⋯) button that opens a menu of the
 * actions, each with its colour-coded icon. One action on its own stays a single icon button.
 * The column is always the same small width, so tables fit the screen without scrolling.
 * `children` (extra buttons or menus a page needs) sit next to it.
 */
export function RowActions({ actions, children, label = "Manage" }: { actions: RowAction[]; children?: ReactNode; /** Accessible name for the menu button, e.g. "Manage Truck 7". */ label?: string }) {
  const shown = actions.filter((a) => !a.hidden);
  const colorOf = (a: RowAction) => a.color ?? (a.tone === "danger" ? ACTION_COLOR.danger : colorFor(a.label));
  return (
    <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
      {shown.length === 1 ? (
        (() => {
          const a = shown[0]!;
          const Icon = a.icon;
          const color = colorOf(a);
          const style = { color, background: `color-mix(in srgb, ${color} 9%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 18%, transparent)` };
          const cls = "size-8 rounded-lg [&_svg]:size-4";
          return a.href ? (
            <IconButton asChild label={a.label} size="icon-sm" variant="ghost" className={cls} style={style}>
              <Link href={a.href}>
                <Icon aria-hidden="true" />
              </Link>
            </IconButton>
          ) : (
            <IconButton label={a.label} size="icon-sm" variant="ghost" onClick={a.onClick} className={cls} style={style}>
              <Icon aria-hidden="true" />
            </IconButton>
          );
        })()
      ) : shown.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="secondary" aria-label={label} title="Manage">
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[220px]">
            {shown.map((a) => {
              const Icon = a.icon;
              const body = (
                <>
                  <Icon aria-hidden="true" style={{ color: ink(colorOf(a)) }} />
                  {a.label}
                </>
              );
              return a.href ? (
                <DropdownMenuItem key={a.label} asChild destructive={a.tone === "danger"}>
                  <Link href={a.href}>{body}</Link>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem key={a.label} destructive={a.tone === "danger"} onSelect={() => a.onClick?.()}>
                  {body}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {children}
    </div>
  );
}
