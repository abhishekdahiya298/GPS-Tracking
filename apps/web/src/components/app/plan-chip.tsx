import { ink } from "@/lib/ink";
import type { PlanMenu } from "@rio-gps/core";
import { cn } from "@/lib/cn";

/**
 * One colour per plan family everywhere in the console (design C17B):
 * RIO Fleet teal, RIO Broker purple, RIO Complete green, free / trial amber.
 */
export const PLAN_FAMILY_COLOR: Record<PlanMenu | "free", string> = { carrier: "#0f766e", broker: "#6d28d9", full: "#15803d", free: "#b45309" };

export function PlanChip({ name, menu, free = false, trial = false, className }: { name: string | null; menu: PlanMenu; free?: boolean; trial?: boolean; className?: string }) {
  if (!name) return <span className={cn("text-xs text-muted-foreground", className)}>No plan</span>;
  const c = PLAN_FAMILY_COLOR[free || trial ? "free" : menu];
  return (
    <span className={cn("inline-flex h-6 max-w-full items-center gap-1 truncate rounded-full px-2.5 text-xs font-bold", className)} style={{ color: ink(c), background: `${c}14`, boxShadow: `inset 0 0 0 1px ${c}40` }}>
      <span className="truncate">{name}</span>
      {trial && <span className="font-semibold opacity-80">· trial</span>}
    </span>
  );
}
