/**
 * The top of the broker's load page (canvas B3): the summary card (status pill and route, the
 * progress bar with A/B labels, "Stop 2 of 2 · ETA Dec 10, 4:55 PM EST" and the verdict under
 * it, distance left and pickup #, customer, where it is now) and the driver card (initials,
 * name, carrier chip, Call, who follows the load).
 */
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { loadProgress, wholeDistance } from "@rio-gps/core/load-progress";
import { displayPhone } from "@rio-gps/core/phone";
import { Linking, Text, View } from "react-native";
import { ActionButton } from "../components/ActionButton";
import { loadMeaning, meaningOf } from "../components/chipMeaning";
import { InfoChip, StatusEdge, toneColors } from "../components/chips";
import { Card } from "../components/kit";
import { useFleet } from "../fleet/FleetProvider";
import { colors, radius, space, themed } from "../theme";
import { endLabels, followedLine, initials, progressText, progressTone, routeLine, whereLine } from "./brokerModel";
import { pillLabel, SourceIcon } from "./BrokerLoadCard";
import { LoadProgress } from "./LoadProgress";
import { isEnded, loadCardTint, type LoadDetail } from "./model";
import { toneWash } from "./parts";
import { LoadStatusPill } from "./StagePill";

export function BrokerSummary({ load: l, address, now, onStatus }: { load: LoadDetail; address: string | null; now: number; /** Set for people who can change this load: the status pill is a button that opens the stage sheet. */ onStatus?: (load: LoadDetail) => void }) {
  const { units } = useFleet();
  const meaning = loadMeaning(l);
  const { route, extra } = routeLine(l);
  const prog = progressText(l, now, true);
  const p = loadProgress(l);
  const labels = endLabels(l, new Date(now));
  const where = whereLine(l, address, now);
  const ended = isEnded(l.status);
  const verdict = prog.after;
  const wash = toneWash(loadCardTint(l, now));
  const distance = !ended && l.status !== "invited" && p.totalM > 0 ? { k: "DISTANCE LEFT", v: wholeDistance(p.leftM, units.system) } : p.totalM > 0 ? { k: "DISTANCE", v: wholeDistance(p.totalM, units.system) } : null;
  return (
    <Card style={[styles.card, styles.tinted, { backgroundColor: wash.bg, borderColor: wash.border }]}>
      {/* The card wears the load's status colour, the same wash and edge as its card on the list. */}
      <StatusEdge tone={meaningOf(meaning).tone} />
      <View style={styles.row}>
        <LoadStatusPill load={l} label={pillLabel(l)} meaning={meaning} onStatus={onStatus ? () => onStatus(l) : undefined} />
        <Text style={styles.route} numberOfLines={1}>
          {route}
          {extra ? <Text style={styles.extra}>{` ${extra}`}</Text> : null}
        </Text>
      </View>
      <View style={styles.progress}>
        <LoadProgress load={l} system={units.system} text={null} color={toneColors(progressTone(l)).fg} />
        <View style={styles.ends}>
          <Text style={styles.endText} numberOfLines={1}>{labels.from}</Text>
          <Text style={[styles.endText, styles.endRight]} numberOfLines={1}>{labels.to}</Text>
        </View>
        <Text style={styles.headline}>
          {prog.text}
          {verdict ? <Text style={[styles.verdict, { color: verdict.tone === "quiet" ? colors.foreground : toneColors(verdict.tone).fg }]}>{`\n${verdict.label}`}</Text> : null}
        </Text>
      </View>
      {distance || l.pickupNumber ? (
        <View style={styles.facts}>
          {distance ? (
            <View style={styles.fact}>
              <Text style={styles.factK}>{distance.k}</Text>
              <Text style={styles.factV}>{distance.v}</Text>
            </View>
          ) : null}
          {l.pickupNumber ? (
            <View style={styles.fact}>
              <Text style={styles.factK}>PICKUP #</Text>
              <Text style={styles.factV} selectable numberOfLines={1}>{l.pickupNumber}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {l.customerName ? (
        <View style={styles.row}>
          <Ionicons name="business-outline" size={16} color={colors.mutedForeground} />
          <Text style={styles.muted} numberOfLines={1}>{`Customer: ${l.customerName}`}</Text>
        </View>
      ) : null}
      <View style={styles.where}>
        <SourceIcon source={where.source} size={16} />
        <Text style={styles.whereText} selectable>
          {where.text}
          {where.ago ? <Text style={styles.ago}>{` · ${where.ago}`}</Text> : null}
        </Text>
      </View>
    </Card>
  );
}

/** Driver, their carrier and Call (B3); the line under says what follows the load. */
export function BrokerDriver({ load: l, now }: { load: LoadDetail; now: number }) {
  const tone = toneColors(loadMeaningTone(l));
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={[styles.avatar, { backgroundColor: tone.bg }]} accessible={false}>
          <Text style={styles.avatarText}>{initials(l.driverName)}</Text>
        </View>
        <View style={styles.who}>
          <Text style={styles.name} numberOfLines={1}>{l.driverName ?? "No driver yet"}</Text>
          {l.carrierName ? <InfoChip label={l.carrierName} icon={{ set: "mci", name: "truck-outline" }} /> : null}
        </View>
        {l.driverPhone ? <ActionButton action="call" size="small" label={`Call ${l.driverName ?? "the driver"}`} onPress={() => void Linking.openURL(`tel:${l.driverPhone}`)} /> : null}
      </View>
      {/* A team load has two equal drivers: the second one is here too, with their own Call. */}
      {l.coDriverPhone ? (
        <View style={styles.row}>
          <View style={[styles.avatar, { backgroundColor: colors.muted }]} accessible={false}>
            <Text style={styles.avatarText}>{initials(l.coDriverName)}</Text>
          </View>
          <View style={styles.who}>
            <Text style={styles.name} numberOfLines={1}>{l.coDriverName ?? displayPhone(l.coDriverPhone)}</Text>
            <InfoChip label="Team driver" meaning="drivers" />
          </View>
          <ActionButton action="call" size="small" label={`Call ${l.coDriverName ?? "the second driver"}`} onPress={() => void Linking.openURL(`tel:${l.coDriverPhone}`)} />
        </View>
      ) : null}
      <View style={styles.follow}>
        {l.trackingMode === "vehicle" ? <MaterialCommunityIcons name="chip" size={16} color={colors.mutedForeground} /> : <Ionicons name="phone-portrait-outline" size={16} color={colors.mutedForeground} />}
        <Text style={[styles.muted, styles.flex]}>{followedLine(l, new Date(now))}</Text>
      </View>
    </Card>
  );
}

const loadMeaningTone = (l: LoadDetail) => {
  const t = progressTone(l);
  return t === "neutral" ? "quiet" : t;
};

const styles = themed(() => ({
  card: { gap: space.md },
  tinted: { position: "relative", overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  route: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.foreground },
  extra: { fontWeight: "500", color: colors.mutedForeground },
  progress: { gap: space.sm },
  ends: { flexDirection: "row", justifyContent: "space-between", gap: space.sm },
  endText: { flexShrink: 1, fontSize: 12, lineHeight: 16, color: colors.mutedForeground },
  endRight: { textAlign: "right" },
  headline: { fontSize: 14, lineHeight: 20, fontWeight: "700", color: colors.foreground, fontVariant: ["tabular-nums"] },
  verdict: { fontWeight: "600" },
  facts: { flexDirection: "row", gap: space.sm },
  fact: { flex: 1, gap: 2, paddingVertical: space.sm, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: colors.muted },
  factK: { fontSize: 11, lineHeight: 14, fontWeight: "700", letterSpacing: 0.5, color: colors.mutedForeground },
  factV: { fontSize: 16, lineHeight: 22, fontWeight: "700", color: colors.foreground },
  muted: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground, flexShrink: 1 },
  where: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  whereText: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: colors.foreground },
  ago: { color: colors.mutedForeground },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 14, fontWeight: "700", color: colors.foreground },
  who: { flex: 1, minWidth: 0, gap: space.xs, alignItems: "flex-start" },
  name: { fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.foreground },
  follow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.canvas }
}));
