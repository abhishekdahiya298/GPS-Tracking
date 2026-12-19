/** Pieces shared by the owner and broker load screens: chips, load cards, stop lines, tiles. */
import { NO_PLACE_TEXT } from "@rio-gps/core/place-text";
import { Ionicons } from "@expo/vector-icons";
import { memo } from "react";
import { Text, View } from "react-native";
import { PressableScale } from "../components/motion";
import { useAddress } from "../map/useAddress";
import { useFleet } from "../fleet/FleetProvider";
import type { IconName } from "../components/kit";
import { loadMeaning, WASHES } from "../components/chipMeaning";
import { colors, ink, isDark, radius, size, softTint, space, themed, type } from "../theme";
import { agoText, etaText, loadState, stopEnds, whoText, type LoadSummary, type Tone } from "./model";
import { LoadStatusPill } from "./StagePill";
import { canSetStage } from "./stageModel";

/** Text colour and pale background for a tone. Read at render so the look can switch. */
export function toneColors(t: Tone): { fg: string; bg: string } {
  switch (t) {
    case "good":
      return { fg: ink(colors.success), bg: softTint(colors.success, colors.successSoft) };
    case "brand":
      return { fg: ink(colors.primary), bg: softTint(colors.primary, colors.primarySoft) };
    case "warn":
      return { fg: ink(colors.warning), bg: softTint(colors.warning, colors.warningSoft) };
    case "bad":
      return { fg: ink(colors.danger), bg: softTint(colors.danger, colors.dangerSoft) };
    default:
      return { fg: colors.mutedForeground, bg: colors.muted };
  }
}

/** The light status wash behind a whole row or card (U1): same rule on every list. */
export function toneWash(t: Tone): { bg: string; border: string } {
  if (isDark) return { bg: colors.background, border: toneColors(t).bg };
  return WASHES[t];
}

export function ToneChip({ label, tone, icon }: { label: string; tone: Tone; icon?: IconName }) {
  const c = toneColors(tone);
  return (
    <View style={[styles.chip, { backgroundColor: c.bg }]}>
      {icon ? <Ionicons name={icon} size={12} color={c.fg} /> : null}
      <Text style={[styles.chipText, { color: c.fg }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

/**
 * One load in a list (F2, B1; the driver page's load history): reference, customer, status; pickup
 * and delivery with their appointments; who; where; a warning line when it needs someone.
 * `onStatus` (people who can change loads): the status is a button on a load under way.
 */
export const LoadCard = memo(function LoadCard({ load, broker, onPress, now, onStatus }: { load: LoadSummary; broker: boolean; onPress: (id: string) => void; now: number; onStatus?: (load: LoadSummary) => void }) {
  const st = loadState(load);
  const c = toneColors(st.tone);
  const w = toneWash(st.tone);
  const { timeZone } = useFleet();
  const eta = etaText(load, timeZone);
  const ends = stopEnds(load, now);
  const addr = useAddress(load.lastPosition?.latitude, load.lastPosition?.longitude);
  const where = load.lastPosition ? `${addr?.label ?? NO_PLACE_TEXT} · ${agoText(load.lastPosition.at, now)}` : load.status === "invited" ? "Not started" : load.stale ? "No position yet" : "Waiting for first location";
  const setStatus = onStatus && canSetStage(load, true, !broker && !load.driverName && !load.vehicle) ? onStatus : undefined;
  return (
    <PressableScale onPress={() => onPress(load.id)} style={[styles.card, { backgroundColor: w.bg, borderColor: w.border }]} accessibilityRole="button" accessibilityLabel={`Load ${load.reference}, ${st.label}`}>
      <View style={[styles.edge, { backgroundColor: c.fg }]} />
      <View style={styles.row}>
        <Text style={styles.ref} numberOfLines={1}>{load.reference}</Text>
        <Text style={styles.customer} numberOfLines={1}>{load.customerName ?? ""}</Text>
        {setStatus ? <LoadStatusPill load={load} label={st.label} meaning={loadMeaning(load, now)} onStatus={setStatus} /> : <ToneChip label={st.label} tone={st.tone} />}
      </View>
      <StopsPair pickup={ends.pickup} delivery={ends.delivery} extra={load.intermediateStops?.length} />
      <View style={styles.row}>
        <Ionicons name={load.trackingMode === "vehicle" || load.truckTracker ? "bus-outline" : "phone-portrait-outline"} size={14} color={colors.mutedForeground} />
        <Text style={[type.small, styles.flex]} numberOfLines={1}>{whoText(load, broker)}</Text>
        {eta ? <Text style={styles.eta} numberOfLines={1}>{eta}</Text> : null}
      </View>
      <View style={styles.row}>
        <Ionicons name="location-outline" size={14} color={colors.mutedForeground} />
        <Text style={[type.small, styles.flex]} numberOfLines={1}>{where}</Text>
        {load.paperwork && load.paperwork.requiredCount > 0 ? (
          <Text style={[type.caption, { color: load.paperwork.missing ? ink(colors.warning) : colors.mutedForeground }]}>
            {`Paperwork ${load.paperwork.requiredDone}/${load.paperwork.requiredCount}`}
          </Text>
        ) : null}
      </View>
      {st.attention && st.tone === "bad" ? (
        <View style={[styles.warn, { backgroundColor: c.bg }]}>
          <Ionicons name={load.stale ? "location-outline" : "alert-circle-outline"} size={15} color={c.fg} />
          <Text style={[styles.warnText, { color: c.fg }]} numberOfLines={1}>
            {`${st.label}${st.note ? ` · ${st.note}` : ""}${load.stale && load.lastPosition ? ` · last seen ${agoText(load.lastPosition.at, now)}` : ""}`}
          </Text>
        </View>
      ) : null}
    </PressableScale>
  );
});

/** A count tile in a row (B1 summary, F1 stats). */
export function CountTile({ value, label, tone, onPress }: { value: number; label: string; tone: Tone; onPress?: () => void }) {
  const c = toneColors(tone);
  return (
    <PressableScale onPress={onPress} disabled={!onPress} outerStyle={styles.flex} style={[styles.tile, { backgroundColor: c.bg }]} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}>
      <Text style={[styles.tileValue, { color: c.fg }]}>{value}</Text>
      <Text style={[styles.tileLabel, { color: c.fg }]} numberOfLines={1}>{label}</Text>
    </PressableScale>
  );
}

/** Green for a pickup, red for a delivery: the same two colours on every card, stop line and marker. */
export const stopKindColor = (kind: "pickup" | "delivery"): string => ink(kind === "pickup" ? colors.success : colors.danger);

/**
 * A stop on the details screens: numbered dot, name, address, times and one chip. With `kind` the
 * dot is green (pickup) or red (delivery) and the word "Pickup" or "Delivery" stands above the name.
 */
export function StopLine({ letter, color, kind, title, address, when, chip, last }: { letter: string; color?: string; kind?: "pickup" | "delivery"; title: string; address: string; when: string | null; chip?: { label: string; tone: Tone; icon?: IconName } | null; last?: boolean }) {
  const ink_ = kind ? stopKindColor(kind) : (color ?? colors.primary);
  return (
    <View style={styles.stop}>
      {!last ? <View style={styles.stopRail} /> : null}
      <View style={[styles.stopDot, { backgroundColor: ink_ }]}>
        <Text style={styles.stopLetter}>{letter}</Text>
      </View>
      <View style={styles.flex}>
        {kind ? <Text style={[styles.stopKind, { color: ink_ }]}>{kind === "pickup" ? "Pickup" : "Delivery"}</Text> : null}
        <Text style={type.rowTitle} numberOfLines={2}>{title}</Text>
        <Text style={type.small} numberOfLines={2}>{address}</Text>
        {when || chip ? (
          <View style={[styles.row, styles.stopMeta]}>
            {when ? <Text style={styles.when}>{when}</Text> : null}
            {chip ? <ToneChip {...chip} /> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * Pickup and delivery side by side on a load card: a green dot and "Pickup", a red dot and
 * "Delivery", the town under each and the appointment under the town, in the stop's own time
 * zone ("Fri, Dec 11 · 5:25 AM EST"). `extra`: stops in between ("+2").
 */
export function StopsPair({ pickup, delivery, extra }: { pickup: { place: string; when: string | null }; delivery: { place: string; when: string | null }; extra?: number }) {
  const side = (kind: "pickup" | "delivery", s: { place: string; when: string | null }) => (
    <View style={pair.side}>
      <View style={pair.head}>
        <View style={[pair.dot, { backgroundColor: stopKindColor(kind) }]} />
        <Text style={[pair.kind, { color: stopKindColor(kind) }]}>{kind === "pickup" ? "Pickup" : "Delivery"}</Text>
      </View>
      <Text style={pair.place} numberOfLines={1}>{s.place}</Text>
      {s.when ? <Text style={pair.when} numberOfLines={2}>{s.when}</Text> : null}
    </View>
  );
  return (
    <View style={pair.wrap} accessible accessibilityLabel={`Pickup ${pickup.place}${pickup.when ? `, ${pickup.when}` : ""}. ${extra ? `${extra} more stop${extra === 1 ? "" : "s"}. ` : ""}Delivery ${delivery.place}${delivery.when ? `, ${delivery.when}` : ""}`}>
      {side("pickup", pickup)}
      <View style={pair.mid}>
        <Ionicons name="arrow-forward" size={14} color={colors.mutedForeground} />
        {extra ? <Text style={pair.extra}>{`+${extra}`}</Text> : null}
      </View>
      {side("delivery", delivery)}
    </View>
  );
}

const pair = themed(() => ({
  wrap: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  side: { flex: 1, minWidth: 0, gap: 1 },
  head: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  kind: { fontSize: 12, lineHeight: 16, fontWeight: "700" },
  place: { fontSize: 14, lineHeight: 19, fontWeight: "700", color: colors.foreground },
  when: { fontSize: 12, lineHeight: 16, fontWeight: "500", color: colors.mutedForeground },
  mid: { width: 22, alignItems: "center", paddingTop: 18, gap: 1 },
  extra: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.mutedForeground }
}));

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, height: 22, paddingHorizontal: 8, borderRadius: 11, flexShrink: 0 },
  chipText: { fontSize: 11.5, fontWeight: "700" },
  card: { backgroundColor: colors.background, borderRadius: radius.xl + 2, borderWidth: 1, borderColor: colors.border, paddingVertical: space.md, paddingLeft: space.lg, paddingRight: space.md, gap: 7, overflow: "hidden" },
  edge: { position: "absolute", left: 0, top: 0, bottom: 0, width: 5 },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  ref: { fontSize: 15, fontWeight: "800", color: colors.foreground },
  customer: { flex: 1, fontSize: 13, fontWeight: "600", color: colors.mutedForeground },
  dot: { width: 9, height: 9, borderRadius: 5 },
  town: { fontSize: 13, fontWeight: "600", color: colors.foreground, flexShrink: 1 },
  eta: { flexShrink: 1, maxWidth: "62%", fontSize: 12.5, fontWeight: "700", color: colors.foreground, textAlign: "right" },
  warn: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 7, paddingHorizontal: 10, borderRadius: radius.md },
  warnText: { fontSize: 12.5, fontWeight: "700", flex: 1 },
  tile: { borderRadius: radius.xl, paddingVertical: 10, paddingHorizontal: 10, gap: 1, minHeight: size.controlSm + 12 },
  tileValue: { fontSize: 22, fontWeight: "800", fontVariant: ["tabular-nums"] },
  tileLabel: { fontSize: 11.5, fontWeight: "700" },
  stop: { flexDirection: "row", gap: space.md, paddingBottom: space.md },
  stopRail: { position: "absolute", left: 13, top: 30, bottom: 0, width: 2, backgroundColor: colors.border },
  stopDot: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  stopLetter: { color: "#ffffff", fontWeight: "800", fontSize: 12 },
  stopMeta: { marginTop: 4, flexWrap: "wrap" },
  stopKind: { fontSize: 12, lineHeight: 16, fontWeight: "700" },
  when: { fontSize: 12.5, fontWeight: "600", color: colors.foreground }
}));

/** The big two-way switch from the owner's reference (Drivers | Load): the chosen side fills blue. */
export function BigSwitch<T extends string>({ options, value, onChange, label, small }: { options: ReadonlyArray<{ value: T; label: string }>; value: T; onChange: (v: T) => void; label: string; /** Longer words inside a card ("No appointment (FCFS)"): smaller text that always stays on one centred line. */ small?: boolean }) {
  return (
    <View style={sw.wrap} accessibilityRole="tablist" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <PressableScale key={o.value} onPress={() => onChange(o.value)} outerStyle={styles.flex} style={[sw.side, on && sw.on]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
            <Text style={[sw.text, small && sw.textSmall, on && sw.textOn]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{o.label}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

/**
 * One plain row from the reference: icon, a rule, bold title with a lighter part, a second line, a
 * chevron. The chip sits beside a short title ("Load PO-4464") or on its own line under a long one
 * (a driver's name and truck), so it never cuts the words off.
 */
export function PlainRow({ icon, title, rest, sub, chip, chipBelow, onPress, label }: { icon: IconName; title: string; rest?: string | null; sub?: string | null; chip?: { label: string; tone: Tone } | null; chipBelow?: boolean; onPress: () => void; label: string }) {
  return (
    <PressableScale onPress={onPress} style={[sw.row, chip ? { backgroundColor: toneWash(chip.tone).bg, borderColor: toneWash(chip.tone).border } : null]} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={26} color={colors.foreground} />
      <View style={sw.rule} />
      <View style={styles.flex}>
        <View style={styles.row}>
          <Text style={[sw.title, styles.flex]} numberOfLines={1}>
            {title}
            {rest ? <Text style={sw.rest}>{` • ${rest}`}</Text> : null}
          </Text>
          {chip && !chipBelow ? <ToneChip label={chip.label} tone={chip.tone} /> : null}
        </View>
        {sub ? <Text style={sw.sub} numberOfLines={1}>{sub}</Text> : null}
        {chip && chipBelow ? (
          <View style={sw.below}>
            <ToneChip label={chip.label} tone={chip.tone} />
          </View>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.foreground} />
    </PressableScale>
  );
}

const sw = themed(() => ({
  wrap: { flexDirection: "row", backgroundColor: colors.background, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, padding: 4, gap: 4 },
  side: { height: 48, borderRadius: radius.lg, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  on: { backgroundColor: colors.primary },
  text: { fontSize: 17, fontWeight: "500", color: colors.foreground, textAlign: "center" },
  textSmall: { fontSize: 14 },
  textOn: { color: colors.primaryForeground, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: size.row + 10, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: colors.background, borderRadius: radius.xl + 2, borderWidth: 1, borderColor: colors.border },
  rule: { width: 1, alignSelf: "stretch", backgroundColor: colors.border, marginVertical: 4 },
  title: { fontSize: 17, fontWeight: "700", color: colors.foreground },
  rest: { fontWeight: "500" },
  sub: { fontSize: 14, color: colors.mutedForeground, marginTop: 2 },
  below: { flexDirection: "row", marginTop: 5 }
}));
