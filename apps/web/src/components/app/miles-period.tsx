"use client";
import { MILES_PRESET_LABEL, milesPresetDays, milesPresetOf, shiftMilesPeriod, type MilesPreset } from "@rio-gps/core/driver-miles";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { DateRangeButton } from "@/components/app/date-range-calendar";
import { SegmentedFilter } from "@/components/app/filter-bar";
import { Button } from "@/components/ui/button";

type Choice = MilesPreset | "custom";

/**
 * The period of a Miles page (owner 2026-12-19): week and month buttons, Pick dates on the
 * calendar, and ‹ › to step to the week or month before or after. One bar for the drivers summary
 * and a driver's statement, so both pages pick dates the same way.
 */
export function MilesPeriodBar({ days, today, onChange, presets = ["week", "last_week", "month", "last_month"], text }: { days: [string, string]; today: string; onChange: (days: [string, string]) => void; presets?: MilesPreset[]; /** "Dec 14 – Dec 19, 2026". */ text: string }) {
  const [picking, setPicking] = useState(false);
  const preset = milesPresetOf(days, today, presets);
  const value: Choice = picking || !preset ? "custom" : preset;
  const before = shiftMilesPeriod(days, -1, today);
  const after = shiftMilesPeriod(days, 1, today);
  const step = (d: [string, string] | null) => {
    if (!d) return;
    setPicking(false);
    onChange(d);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedFilter<Choice>
        label="Period"
        value={value}
        onChange={(c) => {
          if (c === "custom") return setPicking(true);
          setPicking(false);
          onChange(milesPresetDays(c, today));
        }}
        options={[...presets.map((p) => ({ value: p as Choice, label: MILES_PRESET_LABEL[p] })), { value: "custom", label: "Pick dates" }]}
      />
      {value === "custom" && <DateRangeButton fromDay={days[0]} toDay={days[1]} today={today} maxDays={366} onChange={(f, t) => onChange([f, t])} />}
      <span className="inline-flex items-center gap-1">
        <Button type="button" variant="secondary" size="icon-sm" aria-label="Period before" title="Period before" disabled={!before} onClick={() => step(before)}>
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span className="min-w-0 px-1 text-sm font-medium tabular-nums text-foreground">{text}</span>
        <Button type="button" variant="secondary" size="icon-sm" aria-label="Period after" title="Period after" disabled={!after} onClick={() => step(after)}>
          <ChevronRight aria-hidden="true" />
        </Button>
      </span>
    </div>
  );
}
