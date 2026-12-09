"use client";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A small either/or switch (Compact | Comfortable, This week | Today | All time, 30 | 90 days…).
 * One look everywhere: a grey track with the chosen option as a white raised pill.
 * Acts as a radio group. For page sections use the page tab bar; for list filters use FilterTiles.
 */
export interface SegmentOption<T extends string | number> {
  value: T;
  label: ReactNode;
  icon?: LucideIcon;
  disabled?: boolean;
}
const SIZE = {
  xs: "h-[26px] min-w-[32px] px-1.5 text-2xs",
  sm: "h-7 px-2.5 text-xs",
  md: "h-8 px-3 text-ui"
} as const;

export function Segmented<T extends string | number>({ value, options, onChange, label, size = "sm", fill, solid, className }: { value: T; options: SegmentOption<T>[]; onChange: (v: T) => void; /** Accessible name of the group. */ label: string; size?: keyof typeof SIZE; /** Options share the full width. */ fill?: boolean; /** On a white bar over the map: the chosen option is solid blue. */ solid?: boolean; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("gap-0.5 rounded-lg p-0.5", solid ? "bg-background" : "bg-muted", fill ? "flex" : "inline-flex", className)}>
      {options.map((o) => {
        const on = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border-0 font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
              SIZE[size],
              fill && "flex-1 px-1",
              on ? (solid ? "bg-primary text-primary-foreground" : "bg-background text-primary shadow-card") : solid ? "bg-transparent text-foreground hover:bg-muted" : "bg-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {Icon && <Icon className="size-3.5" aria-hidden="true" />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
