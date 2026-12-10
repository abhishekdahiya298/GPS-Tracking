"use client";
import { appointmentWords, type AppointmentStatus } from "@rio-gps/core/appointments";
import { stopTime, viewerTime, type StopPlace } from "@rio-gps/core/stop-time";
import type { IntermediateStop } from "@rio-gps/core/loads";
import { AlarmClock } from "lucide-react";
import { useTime } from "./time-context";
import { Badge } from "@/components/ui/badge";

/**
 * A stop time in the stop's own zone with its abbreviation ("Thu, Dec 10 · 10:30 AM EST"), and a
 * small second line with the viewer's clock when it differs ("7:30 AM PST your time"). Never the
 * viewer's clock instead of the stop's (2026-12-10).
 */
export function StopWhen({ place, at, prefix, short = false, className }: { place: StopPlace; at: string; prefix?: string; short?: boolean; className?: string }) {
  const t = useTime();
  const yours = viewerTime(place, at, t.timeZone, t.timeFormat);
  return (
    <span className={className} suppressHydrationWarning>
      {prefix ? `${prefix} ` : ""}
      {stopTime(place, at, t.timeFormat, short)}
      {yours && <span className="block text-2xs font-normal text-muted-foreground">{yours}</span>}
    </span>
  );
}

type LoadForAppt = {
  pickup: StopPlace;
  delivery: StopPlace;
  intermediateStops?: readonly IntermediateStop[] | null;
  appointment?: AppointmentStatus | null;
};

/** "Missed 10:30 AM EST appt · 1 h 12 min ago" / "About 40 min late" in red; nothing when on time. */
export function AppointmentBadge({ load }: { load: LoadForAppt }) {
  const t = useTime();
  const a = load.appointment;
  if (!a || a.state === "on_time") return null;
  return (
    <Badge tone="danger">
      <AlarmClock className="size-3" aria-hidden="true" /> <span suppressHydrationWarning>{appointmentWords(load, a, { format: t.timeFormat })}</span>
    </Badge>
  );
}
