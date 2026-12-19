/**
 * The driver's load cards (canvas D4 Today, D9 Loads), built from the shared chips kit:
 * - NowLoadCard: "Your load now" with status pill, route, progress, next stop, chips and actions.
 * - UpNextRow: one compact row per load that starts later.
 * - OpenLoadCard: a compact open load on the Loads tab, with "X sees you for this load" on loads
 *   from outside companies.
 * - DoneLoadRow: a delivered load, on time or late.
 * The words and numbers come from driver/model.ts (unit-tested).
 */
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import { memo } from "react";
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { ChipGlyph, InfoChip, StatusEdge, StatusPill, toneColors } from "@/components/chips";
import { MEANINGS } from "@/components/chipMeaning";
import { ActionButton } from "@/components/ActionButton";
import { LoadProgress } from "@/loads/LoadProgress";
import { StopsPair, toneWash } from "@/loads/parts";
import { PressableScale } from "@/components/motion";
import { ACTIONS, type ActionKey } from "@/components/actions";
import { colors, elevation, ink, isDark, radius, space, themed } from "@/theme";
import { navigateTo } from "./DriverData";
import { StageButton } from "./StageButton";
import { arrivalLine, cityOf, fuelTarget, leftText, timeParts, type FuelTarget, type FuelTruck, deliveredWords, driverStop, loadMiles, loadPill, loadTruckName, paperworkOpen, placeName, progressInput, routeTitle, shortCompany, stopEnds, stopOfText, upNextLine, type DriverLoad } from "./model";

const openLoad = (l: DriverLoad) => router.push({ pathname: "/driver/load", params: { id: l.id } });
const openPaperwork = (l: DriverLoad) => router.push({ pathname: "/driver/paperwork", params: { id: l.id, ref: l.reference } });

/** Opens the fuel receipts of a load: add one (while adding is open) and see the ones sent. */
export const openFuelReceipts = (l: Pick<DriverLoad, "id" | "reference">, readOnly = false) =>
  router.push({ pathname: "/driver/paperwork", params: { id: l.id, ref: l.reference, mode: "fuel", ...(readOnly ? { view: "1" } : {}) } });

/** "Add fuel receipt": onto the carrier's own load, or (a broker's load) to the truck's receipts at the carrier, set to Fuel. */
export function openFuel(l: Pick<DriverLoad, "id" | "reference">, target: FuelTarget) {
  if (target.to === "load") return openFuelReceipts(l);
  router.push({ pathname: "/driver/truck-service", params: { id: target.vehicleId, name: target.vehicleName, kind: "fuel", title: target.title, note: target.note } });
}

/**
 * "Add fuel receipt" with who gets it ("Goes to Dhillon Transport only"): the same button on the
 * Today card, on Today without a load under way, and on the load screen. `forLoad` names the load
 * when the button stands outside its card. On a broker's load it goes to the carrier's truck.
 */
export function FuelReceiptAction({ load: l, forLoad, sent, truck }: { load: DriverLoad; forLoad?: boolean; /** How many the driver already sent for this load. */ sent?: number | null; truck?: FuelTruck | null }) {
  const target = fuelTarget(l, truck);
  if (!target) return null;
  const company = target.to === "truck" ? (target.company ?? "your company") : (l.from?.name ?? "your company");
  return (
    <View style={styles.gap4}>
      <ActionButton action="fuel" grow={false} label={`Add a fuel receipt for ${company}, load ${l.reference}`} onPress={() => openFuel(l, target)} />
      <Text style={[styles.caption, styles.center]}>{[forLoad ? `For load ${l.reference}` : null, `Goes to ${shortCompany(company)} only`, sent ? `${sent} sent` : null].filter(Boolean).join(" · ")}</Text>
    </View>
  );
}

function Pill({ l, current }: { l: DriverLoad; current: boolean }) {
  const p = loadPill(l, current);
  return <StatusPill meaning={p.meaning} label={p.label} detail={p.detail} />;
}

/** Pickup #, Docs 1/2 and how the load is followed (Truck tracker or Phone). */
function LoadChips({ l, distance }: { l: DriverLoad; distance?: boolean }) {
  const miles = distance ? loadMiles(l) : null;
  return (
    <View style={styles.chips}>
      {miles ? <InfoChip meaning="distance" label={miles} /> : null}
      {l.pickupNumber ? <InfoChip meaning="pickup_number" label={`Pickup # ${l.pickupNumber}`} /> : null}
      {l.docs && l.docs.total > 0 ? <InfoChip meaning="docs" label={`Docs ${l.docs.done}/${l.docs.total}`} /> : null}
      {!distance ? <InfoChip meaning={l.byPhone ? "phone" : "tracker"} label={l.byPhone ? "Phone" : "Truck tracker"} /> : null}
    </View>
  );
}

/**
 * D4 "Your load now" (owner's reference 2026-12-16, "Stop timeline"): the load and who it is
 * from, the pickup and delivery on a timeline with each stop's time in its own zone and the miles
 * left between them, Navigate first, then three tiles: Add BOL / POD, Add fuel receipt (the
 * carrier's load, or a broker's load to the carrier's truck) and Call dispatch.
 */
export const NowLoadCard = memo(function NowLoadCard({ load: l, dispatchPhone, truck }: { load: DriverLoad; dispatchPhone: string | null; truck?: FuelTruck | null }) {
  const pill = loadPill(l, true);
  const tone = MEANINGS[pill.meaning].tone;
  const bad = tone === "bad";
  const next = driverStop(l);
  const extra = l.intermediateStops?.length ?? 0;
  const ends = stopEnds(l);
  const left = leftText(l);
  const fuel = fuelTarget(l, truck);
  const pickedUp = next?.kind !== "pickup" && l.status !== "invited" && l.status !== "tracking";
  const docs = paperworkOpen(l);
  const company = l.from?.name ? `${shortCompany(l.from.name)}${l.from.broker ? " (broker)" : ""}` : null;
  return (
    <View style={[styles.nowCard, bad && styles.nowCardBad]}>
      <PressableScale feedback="none" scaleTo={0.985} onPress={() => openLoad(l)} accessibilityRole="button" accessibilityLabel={`Load ${l.reference}${company ? ` from ${company}` : ""}, ${pill.label}${pill.detail ? ` ${pill.detail}` : ""}. Open details`} style={styles.nowHead}>
        <View style={styles.nowIcon}>
          <Ionicons name="cube-outline" size={22} color={colors.primary} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.nowRef} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{l.reference}</Text>
          {company ? <Text style={styles.nowFrom} numberOfLines={1}>{company}</Text> : null}
        </View>
        <StageButton load={l} current />
      </PressableScale>
      <View style={styles.nowRule} />

      <View>
        <TimelineStop kind="pickup" done={pickedUp} title={l.pickup.name || cityOf(l.pickup.address)} address={next?.kind === "pickup" ? l.pickup.address : null} when={ends.pickup.when} />
        <View style={styles.tlMid}>
          <View style={styles.tlRail}><View style={styles.tlDash} /></View>
          <View style={styles.tlMidBody}>
            {left ? (
              <View style={styles.tlLeft}>
                <MaterialCommunityIcons name="truck-outline" size={18} color={colors.mutedForeground} />
                <Text style={styles.tlLeftText}>{left}</Text>
              </View>
            ) : null}
            {extra ? <InfoChip meaning="extra_stops" label={`+${extra} stop${extra === 1 ? "" : "s"}`} /> : null}
            <View style={styles.tlLine} />
          </View>
        </View>
        <TimelineStop kind="delivery" done={l.status === "delivered"} title={l.delivery.name || cityOf(l.delivery.address)} address={next?.kind === "delivery" ? l.delivery.address : null} when={ends.delivery.when} last />
      </View>
      {next ? <ArrivalText l={l} stop={next} /> : null}

      {next ? (
        <PressableScale feedback="press" onPress={() => navigateTo(next.lat, next.lon, placeName(next))} accessibilityRole="button" accessibilityLabel={`Navigate to ${placeName(next)}`} style={styles.navBtn}>
          <Ionicons name="navigate" size={20} color="#ffffff" />
          <Text style={styles.navText}>Navigate</Text>
        </PressableScale>
      ) : null}
      {docs || fuel || dispatchPhone ? (
        <View style={styles.tiles}>
          {docs ? <ActionTile action="paperwork" label={`Add paperwork (BOL, POD) for ${l.reference}`} onPress={() => openPaperwork(l)} /> : null}
          {fuel ? <ActionTile action="fuel" tint="fuel" label={`Add a fuel receipt for load ${l.reference}. Goes to ${fuel.to === "truck" ? (fuel.company ?? "your company") : (l.from?.name ?? "your company")} only`} onPress={() => openFuel(l, fuel)} /> : null}
          {dispatchPhone ? <ActionTile action="call_dispatch" label={`Call dispatch at ${l.from?.name ?? "your company"}`} onPress={() => void Linking.openURL(`tel:${dispatchPhone}`)} /> : null}
        </View>
      ) : null}
    </View>
  );
});

/** One stop on the Today timeline: a green ring (pickup) or red square (delivery), what, where, when. */
function TimelineStop({ kind, done, title, address, when, last }: { kind: "pickup" | "delivery"; done: boolean; title: string; address: string | null; when: string | null; last?: boolean }) {
  const t = timeParts(when);
  const green = ink(colors.success);
  const red = ink(colors.danger);
  const c = kind === "pickup" ? green : red;
  return (
    <View style={styles.tlRow}>
      <View style={styles.tlRail}>
        {kind === "pickup" ? (
          <View style={[styles.tlRing, { borderColor: c }, done && { backgroundColor: c }]}>{done ? <Ionicons name="checkmark" size={11} color="#ffffff" /> : null}</View>
        ) : (
          <View style={[styles.tlSquare, { backgroundColor: c }]}>{done ? <Ionicons name="checkmark" size={11} color="#ffffff" /> : null}</View>
        )}
        {last ? null : <View style={styles.tlDash} />}
      </View>
      <View style={[styles.flex, styles.tlBody]}>
        <View style={styles.tlTop}>
          <Text style={[styles.tlKicker, { color: c }]}>{kind === "pickup" ? (done ? "PICKED UP" : "PICKUP") : done ? "DELIVERED" : "DELIVERY"}</Text>
          {t ? (
            <Text style={styles.tlTime} numberOfLines={1}>
              {t.day ? <Text style={styles.tlZone}>{`${t.day} · `}</Text> : null}
              {t.clock}
              {t.zone ? <Text style={styles.tlZone}>{` ${t.zone}`}</Text> : null}
            </Text>
          ) : null}
        </View>
        <Text style={[styles.tlName, !address && styles.tlNameSmall]} numberOfLines={2}>{title}</Text>
        {address ? <Text style={styles.tlAddress} numberOfLines={2}>{address}</Text> : null}
      </View>
    </View>
  );
}

/** A square action tile under Navigate: icon over words; fuel wears green. Dips on press-in. */
function ActionTile({ action, label, onPress, tint }: { action: ActionKey; label: string; onPress: () => void; tint?: "fuel" }) {
  const fuel = tint === "fuel";
  const fg = fuel ? ink(colors.success) : colors.primary;
  return (
    <PressableScale onPress={onPress} accessibilityRole="button" accessibilityLabel={label} outerStyle={styles.tileOuter} style={[styles.tile, fuel && styles.tileFuel]}>
      <ChipGlyph icon={ACTIONS[action].icon} size={22} color={fg} />
      <Text style={[styles.tileText, { color: fg }]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.85}>{ACTIONS[action].label}</Text>
    </PressableScale>
  );
}

/** D4 "Up next": reference, Starts later, route and when the pickup is. */
export const UpNextRow = memo(function UpNextRow({ load: l }: { load: DriverLoad }) {
  return (
    <Pressable onPress={() => openLoad(l)} style={({ pressed }) => [styles.compact, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the load">
      <View style={[styles.flex, styles.gap4]}>
        <View style={styles.titleRow}>
          <Text style={styles.refSmall}>{l.reference}</Text>
          <Pill l={l} current={false} />
        </View>
        <Text style={styles.route} numberOfLines={1}>{routeTitle(l)}</Text>
        {l.from ? <Text style={styles.company} numberOfLines={1}>{`From ${shortCompany(l.from.name)}`}</Text> : null}
        <Text style={styles.small}>{upNextLine(l)}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
    </Pressable>
  );
});

/** D9 open load: compact card with progress, the next stop line, chips; outside loads say who sees you. */
export const OpenLoadCard = memo(function OpenLoadCard({ load: l, current, myVehicle, onShare }: { load: DriverLoad; current: boolean; /** The driver's truck on Today (only named on loads that are on it). */ myVehicle: { id: string; name: string } | null; onShare: (l: DriverLoad, action: "stop" | "resume") => Promise<void> }) {
  const pill = loadPill(l, current);
  const tone = MEANINGS[pill.meaning].tone;
  const next = driverStop(l);
  const stopOf = stopOfText(l);
  const ends = stopEnds(l);
  const outside = l.kind === "outside";
  const who = l.from?.name ?? "The company";
  const nextLine = next ? [stopOf, next.kind === "pickup" ? "Pickup" : "Delivery", withTown(placeName(next), next.address)].filter(Boolean).join(" · ") : null;
  const share = () =>
    l.paused
      ? void onShare(l, "resume").catch((e: Error) => Alert.alert("Couldn't resume", e.message))
      : Alert.alert(`Stop sharing for ${l.reference}?`, `${who} is told you stopped. You can resume any time.`, [
          { text: "Cancel", style: "cancel" },
          { text: "Stop sharing", style: "destructive", onPress: () => void onShare(l, "stop").catch((e: Error) => Alert.alert("Couldn't stop", e.message)) }
        ]);
  return (
    <View style={[styles.listCard, washOf(tone)]}>
      <StatusEdge tone={tone} />
      <Pressable onPress={() => openLoad(l)} style={({ pressed }) => [styles.gap4, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the load">
        {/* Status in the top-right corner; tap it to change the status (owner, 2026-12-20). */}
        <View style={styles.cardHead}>
          <Text style={[styles.refSmall, styles.flex]} numberOfLines={1}>{l.reference}</Text>
          <StageButton load={l} current={current} />
        </View>
        <StopsPair pickup={ends.pickup} delivery={ends.delivery} extra={l.intermediateStops?.length} />
        <Text style={styles.small}>
          {[`From ${shortCompany(who)}${l.from?.broker ? " (broker)" : ""}`, !outside && !l.byPhone ? loadTruckName(l, myVehicle) : null].filter(Boolean).join(" · ")}
        </Text>
        <LoadProgress load={progressInput(l)} system={l.units ?? "imperial"} text={null} />
        {nextLine ? <Text style={styles.small}>{nextLine}</Text> : null}
        {next ? <ArrivalText l={l} stop={next} /> : null}
        <LoadChips l={l} distance />
      </Pressable>
      {outside && l.byPhone ? (
        <View style={[styles.sees, l.paused && { backgroundColor: toneColors("warn").bg }]}>
          <ChipGlyph icon={MEANINGS.sees_you.icon} size={16} color={l.paused ? toneColors("warn").fg : colors.mutedForeground} />
          <Text style={[styles.small, styles.flex]}>{l.paused ? `Paused: ${who} can't see you for this load` : `${who} sees you for this load`}</Text>
          <Pressable onPress={share} style={({ pressed }) => [styles.stopBtn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={l.paused ? `Resume sharing with ${who}` : `Stop sharing with ${who}`}>
            <Text style={styles.actionText}>{l.paused ? "Resume" : "Stop"}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
});

/** "Metro DC, Kingston": the town after a stop's name, unless the name already says it. */
const withTown = (name: string, address: string) => {
  const town = cityOf(address);
  return town && !name.toLowerCase().includes(town.toLowerCase()) ? `${name}, ${town}` : name;
};

/** "Appointment 4:00 AM EST · ETA 5:10 AM EST · About 1 h late": the arrival, said once. */
function ArrivalText({ l, stop }: { l: DriverLoad; stop: ReturnType<typeof driverStop> }) {
  const a = arrivalLine(l, stop);
  if (!a) return null;
  return (
    <Text style={styles.small}>
      {a.text}
      {a.verdict ? (
        <>
          {a.text ? " · " : null}
          <Text style={[styles.bold, { color: ink(a.late ? colors.danger : colors.success) }]}>{a.verdict}</Text>
        </>
      ) : null}
    </Text>
  );
}

/** D9 Done: one delivered load. */
export const DoneLoadRow = memo(function DoneLoadRow({ load: l }: { load: DriverLoad }) {
  const d = deliveredWords(l);
  // Delivered: a soft green card, red when it was late (owner, 2026-12-20: colour like the office cards).
  const tone = d.late ? "bad" : "good";
  return (
    <Pressable onPress={() => openLoad(l)} style={({ pressed }) => [styles.compact, washOf(tone), pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the load">
      <StatusEdge tone={tone} />
      <View style={[styles.flex, styles.gap4]}>
        <View style={styles.titleRow}>
          <Text style={styles.refSmall}>{l.reference}</Text>
          <StatusPill meaning="delivered" label="Delivered" />
        </View>
        <Text style={styles.route} numberOfLines={1}>{routeTitle(l)}</Text>
        <Text style={styles.small}>
          {d.when}
          {d.verdict ? (
            <>
              {" · "}
              <Text style={[styles.bold, { color: ink(d.late ? colors.danger : colors.success) }]}>{d.verdict}</Text>
            </>
          ) : null}
          {l.from ? ` · ${shortCompany(l.from.name)}` : null}
        </Text>
        <View style={styles.chips}>
          {loadMiles(l) ? <InfoChip meaning="distance" label={loadMiles(l)!} /> : null}
          {l.docs && l.docs.total > 0 ? <InfoChip meaning="docs" label={`Docs ${l.docs.done}/${l.docs.total}`} /> : null}
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
    </Pressable>
  );
});

/** The soft status wash behind a load card (same colours as the office's load cards). */
function washOf(tone: string) {
  const w = toneWash(tone === "good" || tone === "brand" || tone === "warn" || tone === "bad" ? tone : "neutral");
  return { backgroundColor: w.bg, borderColor: w.border };
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  gap4: { gap: space.xs },
  pressed: { opacity: 0.8 },
  card: { position: "relative", gap: space.md, padding: space.lg, paddingLeft: space.lg + 4, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, overflow: "hidden", ...elevation.sm },
  listCard: { position: "relative", gap: space.sm, paddingVertical: space.sm + 2, paddingHorizontal: space.md, paddingLeft: space.md + 4, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, overflow: "hidden", ...elevation.sm },
  compact: { position: "relative", flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 60, paddingVertical: space.sm + 2, paddingHorizontal: space.md, paddingLeft: space.md + 4, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, overflow: "hidden" },
  titleRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm },
  cardHead: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: space.sm },
  ref: { fontSize: 17, lineHeight: 22, fontWeight: "700", color: colors.foreground },
  refSmall: { fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  routeRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  route: { fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.foreground, flexShrink: 1 },
  small: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  company: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  caption: { fontSize: 12, lineHeight: 16, color: colors.mutedForeground },
  bold: { fontWeight: "700" },
  kicker: { fontSize: 12, lineHeight: 16, fontWeight: "600", letterSpacing: 0.7, color: colors.mutedForeground },
  next: { flexDirection: "row", gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.muted },
  nextIcon: { marginTop: 1 },
  nextName: { fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.xs + 2 },
  main: { height: 48, borderRadius: radius.lg, backgroundColor: colors.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  mainText: { fontSize: 15, fontWeight: "700", color: "#ffffff" },
  actionText: { fontSize: 14, fontWeight: "700", color: colors.foreground },
  sees: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs, paddingHorizontal: space.sm, borderRadius: radius.lg, backgroundColor: colors.muted },
  nowCard: { gap: space.md, padding: space.lg, borderRadius: 22, borderWidth: 1, borderColor: isDark ? "#2e4469" : "#c8d8f0", backgroundColor: isDark ? "#14213a" : "#eef4fd", ...elevation.sm },
  nowCardBad: { borderColor: isDark ? "#7a2a2a" : "#efb4b4" },
  nowHead: { flexDirection: "row", alignItems: "center", gap: space.md },
  nowIcon: { width: 46, height: 46, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: isDark ? "#1f3256" : "#dbe6f8" },
  nowRef: { fontSize: 20, lineHeight: 24, fontWeight: "700", letterSpacing: -0.3, color: colors.foreground },
  nowFrom: { fontSize: 14, lineHeight: 19, color: colors.mutedForeground },
  nowRule: { height: StyleSheet.hairlineWidth * 2, backgroundColor: isDark ? "#2e4469" : "#c8d8f0" },
  tlRow: { flexDirection: "row", gap: space.md },
  tlRail: { width: 18, alignItems: "center" },
  tlRing: { width: 18, height: 18, borderRadius: 9, borderWidth: 4, backgroundColor: colors.background, alignItems: "center", justifyContent: "center", marginTop: 1 },
  tlSquare: { width: 16, height: 16, borderRadius: 4, alignItems: "center", justifyContent: "center", marginTop: 2 },
  tlDash: { flex: 1, width: 0, minHeight: 10, borderLeftWidth: 1.5, borderStyle: "dashed", borderColor: isDark ? "#4a6390" : "#a9bedf", marginTop: 3 },
  tlBody: { gap: 2, paddingBottom: 2 },
  tlTop: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: space.sm },
  tlKicker: { fontSize: 12, lineHeight: 16, fontWeight: "700", letterSpacing: 1.4 },
  tlTime: { fontSize: 16, lineHeight: 20, fontWeight: "700", color: colors.foreground, fontVariant: ["tabular-nums"], flexShrink: 1, textAlign: "right" },
  tlZone: { fontSize: 12, fontWeight: "600", color: colors.mutedForeground },
  tlName: { fontSize: 20, lineHeight: 25, fontWeight: "700", letterSpacing: -0.4, color: colors.foreground },
  tlNameSmall: { fontSize: 17, lineHeight: 22, letterSpacing: -0.2 },
  tlAddress: { fontSize: 14, lineHeight: 19, color: colors.mutedForeground },
  tlMid: { flexDirection: "row", gap: space.md, minHeight: 34 },
  tlMidBody: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs },
  tlLeft: { flexDirection: "row", alignItems: "center", gap: 6 },
  tlLeftText: { fontSize: 14, fontWeight: "600", color: colors.mutedForeground, fontVariant: ["tabular-nums"] },
  tlLine: { flex: 1, height: 1, backgroundColor: isDark ? "#2e4469" : "#c8d8f0" },
  navBtn: { height: 54, borderRadius: 16, backgroundColor: isDark ? colors.primary : "#2a56d1", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  navText: { fontSize: 17, fontWeight: "700", color: "#ffffff", letterSpacing: -0.2 },
  tiles: { flexDirection: "row", gap: space.sm },
  tileOuter: { flex: 1, minWidth: 0 },
  tile: { minHeight: 76, borderRadius: 14, borderWidth: 1, borderColor: isDark ? "#2e4469" : "#d3dff1", backgroundColor: colors.background, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 6, paddingVertical: space.sm },
  tileFuel: { backgroundColor: isDark ? "#123222" : "#e3f5ea", borderColor: isDark ? "#245c3c" : "#a9dcbc" },
  tileText: { fontSize: 13.5, lineHeight: 17, fontWeight: "600", textAlign: "center" },
  stopBtn: { minWidth: 64, height: 44, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" }
}));
