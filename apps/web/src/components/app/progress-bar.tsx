import { cn } from "@/lib/cn";

/**
 * The one loading bar: a thin track with a sliding segment. Used by the top of the page, every
 * table while a search, filter or page change loads, and Trip history while trips load.
 */
export function ProgressBar({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-busy="true" className={cn("pointer-events-none h-0.5 overflow-hidden bg-primary/20", className)}>
      <div className="progress-slide h-full w-2/5 rounded-full bg-primary" />
    </div>
  );
}
