"use client";

/**
 * Filter chips with counts (A09), the same on every list: Drivers, Loads and anything new.
 * The selected chip is filled with its colour; empty chips are hidden (the first `keep` always show).
 */
export const CHIP_TONE = {
  navy: "var(--color-navy)",
  green: "var(--color-status-moving)",
  amber: "#b45309",
  red: "var(--color-status-stopped)",
  gray: "#475569"
} as const;
export type ChipTone = keyof typeof CHIP_TONE;

export interface ChipOption<T extends string> {
  value: T;
  label: string;
  count: number;
  tone: ChipTone;
}

export function FilterChips<T extends string>({ label, value, onChange, options, keep = 1, className = "mb-3" }: { label: string; value: T; onChange: (v: T) => void; options: ChipOption<T>[]; /** How many leading chips always show, even at 0. */ keep?: number; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={`flex flex-wrap gap-1.5 ${className}`}>
      {options
        .filter((o, i) => i < keep || o.count > 0 || o.value === value)
        .map((o) => {
          const on = o.value === value;
          const color = CHIP_TONE[o.tone];
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(o.value)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-ui font-semibold transition-colors"
              style={on ? { background: color, borderColor: color, color: "#fff" } : { background: `color-mix(in srgb, ${color} 9%, var(--color-background))`, borderColor: `color-mix(in srgb, ${color} 28%, transparent)`, color }}
            >
              {o.label} <span className="tabular-nums">{o.count}</span>
            </button>
          );
        })}
    </div>
  );
}
