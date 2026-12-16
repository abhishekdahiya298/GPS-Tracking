"use client";
import { FileCheck, ImageIcon, Map, ReceiptText, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { SettingsSections, type SettingsSection } from "@/components/app/settings-sections";

/** Settings → Company: basics first (what most people change), then the logo, the map look, load paperwork and invoices. */
export function CompanySettings({ basics, logo, map, paperwork, invoices, summary }: { basics: ReactNode; logo: ReactNode; map: ReactNode; paperwork: ReactNode | null; invoices: ReactNode | null; summary: { units: string; zone: string; clock: string; logo: string; map: string; paperwork: string | null; invoices: string | null } }) {
  const sections: SettingsSection[] = [
    { id: "basics", title: "Units, time zone & clock", summary: `${summary.units} · ${summary.zone} · ${summary.clock}`, icon: SlidersHorizontal, content: basics },
    { id: "logo", title: "Company logo", summary: summary.logo, icon: ImageIcon, content: logo },
    { id: "map", title: "Map look", summary: summary.map, icon: Map, content: map },
    ...(paperwork ? [{ id: "paperwork", title: "Load paperwork & emails", summary: summary.paperwork, icon: FileCheck, content: paperwork }] : []),
    ...(invoices ? [{ id: "invoices", title: "Invoices", summary: summary.invoices, icon: ReceiptText, content: invoices }] : [])
  ];
  return <SettingsSections sections={sections} label="Company settings" />;
}
