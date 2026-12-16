"use client";
import type { LoadStatus } from "@rio-gps/core/loads";
import { useRouter } from "next/navigation";
import { LoadStatusControl } from "@/components/app/load-status-control";
import { cn } from "@/lib/cn";
import { loadStatusLabel, loadStatusPillClass } from "@/lib/load-meta";

const SIZE = {
  /** Inside a list row or a small card. */
  sm: "h-5 gap-1 px-2 text-2xs",
  /** Next to a card title. */
  md: "h-6 gap-1.5 px-2.5 text-xs",
  /** The load page's header. */
  lg: "h-8 gap-2 px-3.5 text-sm"
} as const;

/**
 * A load's status as a pill with the status words and colours, the same everywhere a load is shown
 * outside the Loads list (dashboards, Drivers list, driver profile, the map's driver card, the load
 * page). For people who can change loads it is the shared status menu (LoadStatusControl): pick a
 * stage or "Mark as delivered". Everyone else, and loads that ended or are not accepted yet, get
 * the plain pill. After a change the page's data is fetched again, unless `onChanged` does it.
 */
export function LoadStatusPill({
  load,
  canWrite,
  size = "sm",
  className,
  onChanged
}: {
  load: { id: string; reference: string; status: LoadStatus; startsLater?: boolean };
  canWrite: boolean;
  size?: keyof typeof SIZE;
  className?: string;
  /** After a change was saved. Default: refresh the page's server data. */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const moving = load.status === "tracking" || load.status === "in_transit";
  return (
    <LoadStatusControl
      load={load}
      canWrite={canWrite}
      onChanged={onChanged ?? (() => router.refresh())}
      className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-semibold", SIZE[size], loadStatusPillClass(load), className)}
    >
      {moving && !load.startsLater && <i className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />}
      {loadStatusLabel(load)}
    </LoadStatusControl>
  );
}
