import { Ionicons } from "@expo/vector-icons";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { carrierLoadPill, loadRowSide } from "./carrierModel";
import { stopTown, type LoadSummary } from "./model";
import { canSetStage } from "./stageModel";
import { LoadStatusPill } from "./StagePill";
import { colors, ink, space, themed } from "../theme";

/**
 * One load in the compact lists (owner, 2026-12-19, from his reference): two lines, no card.
 *
 *   Brampton → Buffalo                  [Late]
 *   PO-4460 · Harjit Singh          No signal
 *
 * Stops, times, progress, where it is and paperwork are on the load's page (tap the row).
 * The status chip still opens the stage sheet for people who can change loads.
 */
export const LOAD_ROW_HEIGHT = 72;

export const LoadListRow = memo(function LoadListRow({ load, now, onOpen, onStatus, showDriver = true }: { load: LoadSummary; now: number; onOpen: (id: string) => void; onStatus?: (load: LoadSummary) => void; /** Off on a driver's own page (every row is theirs): the truck shows instead. */ showDriver?: boolean }) {
  const pill = carrierLoadPill(load, now);
  const side = loadRowSide(load, now);
  const from = stopTown(load.pickup);
  const to = stopTown(load.delivery);
  const extra = load.intermediateStops?.length ?? 0;
  const who = showDriver ? load.driverName || "No driver yet" : load.vehicle?.name ?? null;
  const setStatus = onStatus && canSetStage(load, true, pill.meaning === "needs_driver") ? onStatus : undefined;
  return (
    <Pressable
      onPress={() => onOpen(load.id)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Load ${load.reference}, ${from} to ${to}, ${pill.label}${side.text ? `, ${side.text}` : ""}`}
      accessibilityActions={setStatus ? [{ name: "activate" }, { name: "status", label: "Change status" }] : undefined}
      onAccessibilityAction={setStatus ? (e) => (e.nativeEvent.actionName === "status" ? setStatus(load) : onOpen(load.id)) : undefined}
    >
      <View style={styles.line}>
        <View style={styles.route}>
          <Text style={styles.town} numberOfLines={1}>{from}</Text>
          <Ionicons name="arrow-forward" size={16} color={colors.mutedForeground} />
          <Text style={[styles.town, styles.shrink]} numberOfLines={1}>{to}</Text>
          {extra > 0 ? <Text style={styles.extra}>{`+${extra}`}</Text> : null}
        </View>
        <LoadStatusPill load={load} label={pill.label} meaning={pill.meaning} onStatus={setStatus} />
      </View>
      <View style={styles.line}>
        <Text style={styles.sub} numberOfLines={1}>
          <Text style={styles.ref}>{load.reference}</Text>
          {who ? ` · ${who}` : ""}
        </Text>
        {side.text ? <Text style={[styles.side, side.tone === "bad" && styles.bad]} numberOfLines={1}>{side.text}</Text> : null}
      </View>
    </Pressable>
  );
});

/** The thin line between rows, starting at the text (iOS list style). */
export function RowLine() {
  return <View style={styles.sep} />;
}

const styles = themed(() => ({
  row: { minHeight: LOAD_ROW_HEIGHT, paddingHorizontal: 16, paddingVertical: space.sm + 2, justifyContent: "center", gap: 4, backgroundColor: colors.background },
  pressed: { backgroundColor: colors.muted },
  line: { flexDirection: "row", alignItems: "center", gap: space.sm },
  route: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 },
  town: { fontSize: 17, lineHeight: 22, fontWeight: "700", color: colors.foreground, flexShrink: 1 },
  shrink: { flexShrink: 1 },
  extra: { fontSize: 13, fontWeight: "600", color: colors.mutedForeground },
  sub: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 19, color: colors.mutedForeground },
  ref: { fontWeight: "600", color: colors.foreground, fontVariant: ["tabular-nums"] },
  side: { fontSize: 14, lineHeight: 19, fontWeight: "600", color: colors.foreground, fontVariant: ["tabular-nums"] },
  bad: { color: ink(colors.danger) },
  sep: { height: 1, marginLeft: 16, backgroundColor: colors.border }
}));
