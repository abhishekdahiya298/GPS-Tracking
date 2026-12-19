import { router } from "expo-router";
import { useState } from "react";
import { Alert, Pressable } from "react-native";
import type { LoadManualStage } from "@rio-gps/core/loads";
import { StatusPill } from "@/components/chips";
import { ACTIONS } from "@/components/actions";
import { OptionSheet } from "@/components/OptionSheet";
import { haptic } from "@/haptics";
import { useDriverData } from "./DriverData";
import { canFinish, loadPill, stageChoices, type DriverLoad } from "./model";

/**
 * The load's status in the top-right corner of the driver's load cards (owner, 2026-12-20): the
 * same pill ("Late · Heading to pickup"), with a small arrow; tapping it changes the status right
 * there (the same choices as the load's page, and Delivered goes to the delivery screen).
 */
export function StageButton({ load: l, current }: { load: DriverLoad; current: boolean }) {
  const data = useDriverData();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const p = loadPill(l, current);
  const stages = stageChoices(l.status);
  const options: { value: LoadManualStage | "delivered"; label: string; note?: string }[] = [
    ...stages.options,
    ...(canFinish(l) ? [{ value: "delivered" as const, label: ACTIONS.delivered.label, note: "Add the proof of delivery, then finish." }] : [])
  ];
  // Nothing to change (delivered, waiting for the driver to accept…): just the pill.
  if (!options.length) return <StatusPill meaning={p.meaning} label={p.label} detail={p.detail} />;
  async function pick(stage: LoadManualStage | "delivered") {
    if (stage === "delivered") {
      router.push({ pathname: "/driver/deliver", params: { id: l.id } });
      return;
    }
    if (stage === stages.current || busy) return;
    setBusy(true);
    try {
      await data.setStage(l.id, stage);
      haptic.success();
    } catch (e) {
      void data.refresh();
      Alert.alert("Couldn't change the status", e instanceof Error ? e.message : "Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Pressable onPress={() => setOpen(true)} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Status: ${p.label}${p.detail ? ` ${p.detail}` : ""}. Change status`} style={({ pressed }) => (pressed || busy ? { opacity: 0.6 } : null)}>
        <StatusPill meaning={p.meaning} label={p.label} detail={p.detail} menu />
      </Pressable>
      <OptionSheet<LoadManualStage | "delivered"> visible={open} title={ACTIONS.change_status.label} note={`Load ${l.reference}. ${l.from?.name ?? "Your company"} sees the change.`} options={options} value={stages.current ?? undefined} onPick={(s: LoadManualStage | "delivered") => void pick(s)} onClose={() => setOpen(false)} />
    </>
  );
}
