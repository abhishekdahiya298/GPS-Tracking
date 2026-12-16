/**
 * One broker load, compact (canvas B1 Loads and the selected load on B2 Map):
 * load # · customer and the status pill; route and +stops; the progress bar with
 * "Stop 2 of 4 · ETA 4:05 PM · On time" said once; where it is now (full address, wrapping,
 * "· 3 min ago"); the driver · carrier info chip and the Docs chip.
 *
 * The words come from brokerModel.ts (tested); the chips and the bar from the shared kit.
 */
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { memo } from "react";
import { Text, View } from "react-native";
import { meaningOf, loadMeaning, type ChipTone } from "../components/chipMeaning";
import { InfoChip, StatusEdge, StatusPill, toneColors } from "../components/chips";
import { PressableScale } from "../components/motion";
import { useFleet } from "../fleet/FleetProvider";
import { useAddress } from "../map/useAddress";
import { colors, elevation, isDark, radius, space, themed } from "../theme";
import { docsChip, driverCarrier, progressText, progressTone, routeLine, whereLine } from "./brokerModel";
import { LoadProgress } from "./LoadProgress";
import { LoadStatusPill } from "./StagePill";
import { canSetStage } from "./stageModel";
import { loadState, type LoadSummary } from "./model";
import { toneWash } from "./parts";

/** The pill's word: short ("Late"); how late is said once, on the progress line. */
export function pillLabel(l: LoadSummary): string {
  const m = loadMeaning(l);
  return m === "late" ? "Late" : loadState(l).label;
}

/** The card's light wash for a chip tone (U1); finished loads stay plain white. */
function wash(tone: ChipTone): { bg: string; border: string } {
  if (tone === "quiet" || tone === "neutral") return { bg: colors.background, border: colors.border };
  return toneWash(tone === "good" || tone === "brand" || tone === "warn" || tone === "bad" ? tone : "neutral");
}

export const BrokerLoadCard = memo(function BrokerLoadCard({ load, onPress, now, floating, onStatus }: { load: LoadSummary; onPress: (id: string) => void; now: number; floating?: boolean; /** Set for people who can change loads: tapping the status pill opens the stage sheet. */ onStatus?: (load: LoadSummary) => void }) {
  const { units } = useFleet();
  const meaning = loadMeaning(load);
  const tone = meaningOf(meaning).tone;
  const w = wash(tone);
  const label = pillLabel(load);
  const { route, extra } = routeLine(load);
  const prog = progressText(load, now);
  const addr = useAddress(load.lastPosition?.latitude, load.lastPosition?.longitude, (load.lastPosition?.speedKph ?? 0) > 5);
  const where = whereLine(load, addr?.label ?? null, now);
  const docs = docsChip(load);
  const after = prog.after ? (
    <Text style={[styles.after, { color: prog.after.tone === "quiet" ? colors.foreground : toneColors(prog.after.tone).fg }]} numberOfLines={1}>
      {` · ${prog.after.label}`}
    </Text>
  ) : null;
  const setStatus = onStatus && canSetStage(load, true) ? onStatus : undefined;

  return (
    <PressableScale
      accessibilityActions={setStatus ? [{ name: "activate" }, { name: "status", label: "Change status" }] : undefined}
      onAccessibilityAction={setStatus ? (e) => (e.nativeEvent.actionName === "status" ? setStatus(load) : onPress(load.id)) : undefined}
      onPress={() => onPress(load.id)}
      style={[styles.card, { backgroundColor: w.bg, borderColor: w.border }, floating && styles.floating]}
      accessibilityRole="button"
      accessibilityLabel={`Open load ${load.reference}${load.customerName ? `, ${load.customerName}` : ""}, ${label}`}
    >
      <StatusEdge tone={tone} />
      <View style={styles.row}>
        <Text style={styles.title} numberOfLines={1}>
          <Text style={styles.ref}>{load.reference}</Text>
          {load.customerName ? <Text style={styles.customer}>{` · ${load.customerName}`}</Text> : null}
        </Text>
        <LoadStatusPill load={load} label={label} meaning={meaning} onStatus={setStatus} />
      </View>
      <View style={styles.row}>
        <Text style={styles.route} numberOfLines={2}>{route}</Text>
        {extra ? <Text style={styles.extra}>{extra}</Text> : null}
      </View>
      <LoadProgress load={load} system={units.system} text={prog.text} after={after} color={toneColors(progressTone(load)).fg} />
      <View style={styles.where}>
        <SourceIcon source={where.source} />
        <Text style={styles.whereText}>
          {where.text}
          {where.ago ? <Text style={styles.ago}>{` · ${where.ago}`}</Text> : null}
        </Text>
      </View>
      <View style={styles.chips}>
        <InfoChip label={driverCarrier(load)} />
        {docs ? <View style={styles.docs}>{docs.missing ? <StatusPill label={docs.label} meaning="paperwork_missing" /> : <InfoChip label={docs.label} meaning="docs" />}</View> : null}
      </View>
    </PressableScale>
  );
});

/** What the position line comes from: the driver's phone, the truck's tracker (crossed out when off). */
export function SourceIcon({ source, size = 14 }: { source: ReturnType<typeof whereLine>["source"]; size?: number }) {
  const c = colors.mutedForeground;
  const label =
    source === "phone" ? "From the driver's phone"
    : source === "phone_off" ? "Driver's phone, location turned off"
    : source === "tracker" ? "From the truck's tracker"
    : source === "tracker_off" ? "Truck's tracker, no signal"
    : source === "sent" ? "Sent to the driver's phone"
    : source === "delivered" ? "Delivery address"
    : "Status";
  return (
    <View style={styles.icon} accessible accessibilityRole="image" accessibilityLabel={label}>
      {source === "phone" || source === "sent" ? (
        <Ionicons name="phone-portrait-outline" size={size} color={c} />
      ) : source === "phone_off" ? (
        <MaterialCommunityIcons name="cellphone-off" size={size} color={c} />
      ) : source === "tracker" ? (
        <MaterialCommunityIcons name="chip" size={size} color={c} />
      ) : source === "tracker_off" ? (
        <MaterialCommunityIcons name="wifi-off" size={size} color={c} />
      ) : source === "delivered" ? (
        <Ionicons name="location-outline" size={size} color={c} />
      ) : (
        <Ionicons name="information-circle-outline" size={size} color={c} />
      )}
    </View>
  );
}

const styles = themed(() => ({
  card: { borderRadius: radius.xl, borderWidth: 1, paddingVertical: space.sm, paddingLeft: space.lg, paddingRight: space.md, gap: space.xs, overflow: "hidden" },
  floating: { ...elevation.md, borderColor: isDark ? colors.border : undefined },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 24 },
  docs: { marginLeft: "auto" },
  title: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: colors.foreground },
  ref: { fontWeight: "700" },
  customer: { fontWeight: "600", color: colors.mutedForeground },
  route: { flexShrink: 1, fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  extra: { fontSize: 13, lineHeight: 18, fontWeight: "500", color: colors.mutedForeground, flexShrink: 0 },
  after: { fontSize: 12, lineHeight: 16, fontWeight: "600", flexShrink: 0 },
  where: { flexDirection: "row", alignItems: "flex-start", gap: space.xs },
  icon: { paddingTop: 2 },
  whereText: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: colors.foreground },
  ago: { color: colors.mutedForeground },
  chips: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.xs, minHeight: 24 }
}));
