/**
 * The status pill of a load card as a control (owner app lists): tapping the pill opens a sheet
 * with the stages, the load's own one ticked, plus "Mark as delivered". Tapping anywhere else on
 * the card still opens the load. Only for people who can change loads (stageModel canSetStage);
 * for everyone else the pill is the plain StatusPill.
 */
import { LOAD_MANUAL_STAGE_LABEL } from "@rio-gps/core/loads";
import { Alert, Pressable } from "react-native";
import { ACTIONS } from "../components/actions";
import { StatusPill, type Meaning } from "../components/chips";
import { OptionSheet } from "../components/OptionSheet";
import { themed } from "../theme";
import { loadsApi } from "./api";
import type { LoadSummary } from "./model";
import { stageSheet, type StageChoice } from "./stageModel";

/**
 * A status pill that is a button: the pill with a small down arrow, in a 44 px tap area. One look
 * for every place a load's status can be changed (list cards, the load screen, the driver's load).
 */
export function StatusPillButton({ label, detail, meaning, onPress, a11yLabel }: { label: string; detail?: string | null; meaning: Meaning; onPress: () => void; /** "Change status of load PO-4466". */ a11yLabel: string }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
      style={({ pressed }) => [styles.hit, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityHint={`Now: ${detail ? `${label} ${detail}` : label}`}
    >
      <StatusPill label={label} detail={detail} meaning={meaning} menu />
    </Pressable>
  );
}

/** The pill on the card. `onStatus` set = a button that opens the sheet (the list owns the sheet). */
export function LoadStatusPill({ load, label, meaning, onStatus }: { load: LoadSummary; label: string; meaning: Meaning; onStatus?: (load: LoadSummary) => void }) {
  if (!onStatus) return <StatusPill label={label} meaning={meaning} />;
  return <StatusPillButton label={label} meaning={meaning} onPress={() => onStatus(load)} a11yLabel={`Change status of load ${load.reference}`} />;
}

/** The sheet for the load whose pill was tapped (null = closed). One per list. */
export function LoadStageSheet({ load, onClose, onChanged }: { load: LoadSummary | null; onClose: () => void; onChanged: () => void }) {
  const sheet = load ? stageSheet(load.status) : { options: [], value: undefined };

  function pick(v: StageChoice) {
    const l = load;
    if (!l || v === l.status) return;
    if (v === "delivered") {
      // Let the sheet close before the question opens (two modals at once fail on iOS).
      setTimeout(
        () =>
          Alert.alert(`${ACTIONS.delivered.label}?`, "Tracking stops and the packet goes out if your company sends it on delivery.", [
            { text: "Back", style: "cancel" },
            { text: ACTIONS.delivered.label, onPress: () => void run(() => loadsApi.outcome(l.id, "delivered")) }
          ]),
        350
      );
      return;
    }
    void run(() => loadsApi.setStage(l.id, v), `${l.reference} is now ${LOAD_MANUAL_STAGE_LABEL[v].toLowerCase()}.`);
  }
  async function run(send: () => Promise<unknown>, done?: string) {
    try {
      await send();
      onChanged();
      if (done) Alert.alert("Status changed", done);
    } catch (e) {
      Alert.alert("Couldn't change the status", e instanceof Error ? e.message : "Try again.");
    }
  }

  return <OptionSheet visible={!!load && sheet.options.length > 0} title={ACTIONS.change_status.label} note={`${load ? `Load ${load.reference}. ` : ""}Set where the load really is. Tracking carries on from there.`} options={sheet.options} value={sheet.value} onPick={pick} onClose={onClose} />;
}

const styles = themed(() => ({
  hit: { flexShrink: 1, maxWidth: "100%" as const },
  pressed: { opacity: 0.6 }
}));
