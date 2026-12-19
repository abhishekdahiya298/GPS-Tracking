import { Ionicons } from "@expo/vector-icons";
import { NO_PLACE_TEXT } from "@rio-gps/core/place-text";
import { LinearGradient } from "expo-linear-gradient";
import { memo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { VehiclePicture } from "../components/kit";
import { PressableScale } from "../components/motion";
import { useAddress } from "../map/useAddress";
import { colors, elevation, ink, isDark, radius, space, themed, type } from "../theme";
import { carrierLoadPill, loadRowSide } from "./carrierModel";
import { agoText, loadCardTint, stopTown, type LoadSummary, type Tone } from "./model";
import { LoadStatusPill } from "./StagePill";
import { canSetStage } from "./stageModel";

/** Gap under each card; the height a card takes in the list, gap included (no measuring). */
const GAP = 10;
export const LOAD_ROW_HEIGHT = 98 + GAP;

/** The left edge in the card's status colour: the same five as the driver cards. */
const EDGE: Record<Tone, string> = { good: "#16a34a", brand: "#1d4fb8", warn: "#d97706", bad: "#dc2626", neutral: "#94a3b8" };

/**
 * One load in the lists, the same calm card as a driver (owner, 2026-12-20: "ड्राइवर का कार्ड
 * देखो ना कितना अच्छा है, वैसा ही"): status colour on the edge and a soft wash (no initials
 * circle: owner, 2026-12-20, the load's facts get the width), then four short lines:
 *
 *   Brampton → Buffalo                 [Late ▾]
 *   🚚 PO-4460 · Truck 101 · Harjit    No signal
 *   📍 Burlington, ON · 6 d ago
 *
 * Stops, times, progress and paperwork are on the load's page (tap the card).
 */
export const LoadListRow = memo(function LoadListRow({ load, now, onOpen, onStatus, showDriver = true }: { load: LoadSummary; now: number; onOpen: (id: string) => void; onStatus?: (load: LoadSummary) => void; /** Off on a driver's own page (every card is theirs). */ showDriver?: boolean }) {
  const pill = carrierLoadPill(load, now);
  const side = loadRowSide(load, now);
  const tone: Tone = loadCardTint(load, now, pill.meaning === "needs_driver");
  const edge = EDGE[tone] ?? EDGE.neutral;
  const from = stopTown(load.pickup);
  const to = stopTown(load.delivery);
  const extra = load.intermediateStops?.length ?? 0;
  const pos = load.lastPosition;
  const live = !!pos && load.status !== "delivered" && load.status !== "cancelled" && load.status !== "declined" && load.status !== "invited";
  const addr = useAddress(live ? pos?.latitude : undefined, live ? pos?.longitude : undefined, (pos?.speedKph ?? 0) > 8);
  const where =
    load.status === "delivered"
      ? `Delivered at ${load.delivery.name || to}`
      : load.status === "cancelled" || load.status === "declined"
        ? side.text
        : live && pos
          ? `${load.stale ? "Last seen " : ""}${addr?.label ?? NO_PLACE_TEXT} · ${agoText(pos.at, now)}`
          : `Pickup at ${load.pickup.name || from}`;
  const who = [load.reference, load.vehicle?.name, showDriver ? load.driverName || "No driver yet" : null].filter(Boolean).join(" · ");
  const setStatus = onStatus && canSetStage(load, true, pill.meaning === "needs_driver") ? onStatus : undefined;
  return (
    <PressableScale
      onPress={() => onOpen(load.id)}
      style={styles.card}
      scaleTo={0.985}
      accessibilityRole="button"
      accessibilityLabel={`Load ${load.reference}, ${from} to ${to}, ${pill.label}${side.text ? `, ${side.text}` : ""}. ${where}`}
      accessibilityActions={setStatus ? [{ name: "activate" }, { name: "status", label: "Change status" }] : undefined}
      onAccessibilityAction={setStatus ? (e) => (e.nativeEvent.actionName === "status" ? setStatus(load) : onOpen(load.id)) : undefined}
    >
      <LinearGradient colors={[colors.background, isDark ? colors.background : `${edge}14`]} start={{ x: 0.05, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={[styles.edge, { backgroundColor: edge }]} />
      <View style={styles.flex}>
        {/* Route at the left, the status button in the top-right corner (owner, 2026-12-20). */}
        <View style={styles.head}>
          <View style={styles.route}>
            <Text style={styles.town} numberOfLines={1}>{from}</Text>
            <Ionicons name="arrow-forward" size={14} color={colors.mutedForeground} />
            <Text style={styles.town} numberOfLines={1}>{to}</Text>
            {extra > 0 ? <Text style={styles.extra}>{`+${extra}`}</Text> : null}
          </View>
          <LoadStatusPill load={load} label={pill.label} meaning={pill.meaning} onStatus={setStatus} />
        </View>
        <View style={styles.line}>
          {load.vehicle ? <VehiclePicture type="truck" width={22} height={16} /> : <Ionicons name="cube-outline" size={14} color={colors.mutedForeground} />}
          <Text style={[styles.who, styles.flexText]} numberOfLines={1}>{who}</Text>
          {side.text ? <Text style={[styles.side, side.tone === "bad" && styles.bad]} numberOfLines={1}>{side.text}</Text> : null}
        </View>
        <View style={styles.lineTop}>
          <Ionicons name="location-outline" size={13} color={colors.mutedForeground} style={styles.pin} />
          {/* The whole place, on two lines when it is long (owner, 2026-12-20: never cut with "…"). */}
          <Text style={[styles.small, styles.flexText]} numberOfLines={2}>{where}</Text>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
    </PressableScale>
  );
});

/** Kept for lists that still separate rows; cards carry their own gap. */
export function RowLine() {
  return null;
}

const styles = themed(() => ({
  card: { minHeight: LOAD_ROW_HEIGHT - GAP, paddingVertical: space.sm + 2, marginBottom: GAP, marginHorizontal: space.lg, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: space.lg, paddingRight: space.sm, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, overflow: "hidden", ...elevation.sm },
  edge: { position: "absolute", left: 0, top: 0, bottom: 0, width: 4 },
  flex: { flex: 1, minWidth: 0, gap: 4 },
  line: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  lineTop: { flexDirection: "row", alignItems: "flex-start", gap: 6, minWidth: 0 },
  head: { flexDirection: "row", alignItems: "flex-start", gap: space.sm, minWidth: 0 },
  route: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 2 },
  town: { fontSize: 17, lineHeight: 22, fontWeight: "700", color: colors.foreground, flexShrink: 1 },
  extra: { fontSize: 12.5, fontWeight: "600", color: colors.mutedForeground },
  side: { fontSize: 12.5, fontWeight: "700", color: colors.foreground, flexShrink: 0, maxWidth: "45%", fontVariant: ["tabular-nums"] },
  bad: { color: ink(colors.danger) },
  who: { fontSize: 12.5, fontWeight: "600", color: colors.foreground, flexShrink: 1 },
  small: { ...type.caption, flexShrink: 1 },
  flexText: { flex: 1 },
  pin: { marginTop: 2 }
}));
