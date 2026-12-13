"use client";
import { FileCheck, Map, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { SettingsSections, type SettingsSection } from "@/components/app/settings-sections";

/** Settings → Company: basics first (what most people change), then the map look, then load paperwork. */
export function CompanySettings({ basics, map, paperwork, summary }: { basics: ReactNode; map: ReactNode; paperwork: ReactNode | null; summary: { units: string; zone: string; clock: string; map: string; paperwork: string | null } }) {
  const sections: SettingsSection[] = [
    { id: "basics", title: "Units, time zone & clock", summary: `${summary.units} · ${summary.zone} · ${summary.clock}`, icon: SlidersHorizontal, content: basics },
    { id: "map", title: "Map look", summary: summary.map, icon: Map, content: map },
    ...(paperwork ? [{ id: "paperwork", title: "Load paperwork & emails", summary: summary.paperwork, icon: FileCheck, content: paperwork }] : [])
  ];
  return <SettingsSections sections={sections} label="Company settings" />;
}
