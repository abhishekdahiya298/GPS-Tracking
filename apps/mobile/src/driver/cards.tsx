/**
 * The driver's load cards (canvas D4 Today, D9 Loads), built from the shared chips kit:
 * - NowLoadCard: "Your load now" with status pill, route, progress, next stop, chips and actions.
 * - UpNextRow: one compact row per load that starts later.
 * - OpenLoadCard: a compact open load on the Loads tab, with "X sees you for this load" on loads
 *   from outside companies.
 * - DoneLoadRow: a delivered load, on time or late.
 * The words and numbers come from driver/model.ts (unit-tested).
 */
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { memo } from "react";
import { Alert, Linking, Pressable, Text, View } from "react-native";
import { ChipGlyph, InfoChip, StatusEdge, StatusPill, toneColors } from "@/components/chips";
import { MEANINGS } from "@/components/chipMeaning";
import { LoadProgress } from "@/loads/LoadProgress";
import { colors, elevation, ink, radius, space, themed } from "@/theme";
import { navigateTo } from "./DriverData";
import { cityOf, deliveredWords, driverStop, etaWords, fromLine, loadMiles, loadPill, placeName, progressInput, progressText, routeTitle, stopClock, stopOfText, upNextLine, type DriverLoad } from "./model";

const openLoad = (l: DriverLoad) => router.push({ pathname: "/driver/load", params: { id: l.id } });
const openPaperwork = (l: DriverLoad) => router.push({ pathname: "/driver/paperwork", params: { id: l.id, ref: l.reference } });
const openFuel = (l: DriverLoad) => router.push({ pathname: "/driver/paperwork", params: { id: l.id, ref: l.reference, mode: "fuel" } });

/** Fuel receipts go to the carrier the driver works for: only on its own loads, never a broker's. */
export const canAddFuel = (l: DriverLoad) => Boolean(l.canAddFuelReceipt) && l.kind === "own" && l.status !== "delivered";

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

/** D4 "Your load now": everything for the stop ahead, Navigate first. */
export const NowLoadCard = memo(function NowLoadCard({ load: l, dispatchPhone }: { load: DriverLoad; dispatchPhone: string | null }) {
  const pill = loadPill(l, true);
  const tone = MEANINGS[pill.meaning].tone;
  const next = driverStop(l);
  const extra = l.intermediateStops?.length ?? 0;
  const progress = progressText(l);
  const fuel = canAddFuel(l);
  return (
    <View style={[styles.card, { backgroundColor: colors.background }]}>
      <StatusEdge tone={tone} />
      <Pressable onPress={() => openLoad(l)} accessibilityRole="button" accessibilityLabel={`Load ${l.reference}, ${pill.label}${pill.detail ? ` ${pill.detail}` : ""}. Open details`} style={({ pressed }) => [styles.gap4, pressed && styles.pressed]}>
        <View style={styles.titleRow}>
          <Text style={styles.ref}>{l.reference}</Text>
          <Pill l={l} current />
        </View>
        <Text style={styles.small} numberOfLines={1}>{fromLine(l)}</Text>
        <View style={styles.routeRow}>
          <Text style={styles.route} numberOfLines={1}>{routeTitle(l)}</Text>
          {extra ? <InfoChip meaning="extra_stops" label={`+${extra} stop${extra === 1 ? "" : "s"}`} /> : null}
          <View style={styles.flex} />
          <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
        </View>
      </Pressable>

      {progress ? <LoadProgress load={progressInput(l)} system={l.units ?? "imperial"} variant="detail" text={progress} /> : null}

      {next ? (
        <View style={styles.next}>
          <Ionicons name="location" size={18} color={ink(next.kind === "pickup" ? colors.success : colors.primary)} style={styles.nextIcon} />
          <View style={styles.flex}>
            <Text style={styles.kicker}>{`NEXT STOP · ${next.kind === "pickup" ? "PICKUP" : "DELIVERY"}`}</Text>
            <Text style={styles.nextName}>{placeName(next)}</Text>
            <Text style={styles.small}>{next.address}</Text>
            {next.appointmentAt ? <Text style={styles.small}>{`Appointment ${stopClock(next, next.appointmentAt)}`}</Text> : null}
            {etaWords(l, next) ? (
              <Text style={styles.small}>
                <EtaInline l={l} stop={next} />
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}

      <LoadChips l={l} />

      {next ? (
        <Pressable onPress={() => navigateTo(next.lat, next.lon, placeName(next))} style={({ pressed }) => [styles.main, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Navigate to ${placeName(next)}`}>
          <Ionicons name="navigate" size={18} color="#ffffff" />
          <Text style={styles.mainText}>Navigate</Text>
        </Pressable>
      ) : null}
      <View style={styles.actions}>
        {l.status !== "invited" ? (
          <Pressable onPress={() => openPaperwork(l)} style={({ pressed }) => [styles.action, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Paperwork for ${l.reference}`}>
            <Ionicons name="document-text-outline" size={18} color={colors.foreground} />
            <Text style={styles.actionText}>Paperwork</Text>
          </Pressable>
        ) : null}
        {dispatchPhone ? (
          <Pressable onPress={() => void Linking.openURL(`tel:${dispatchPhone}`)} style={({ pressed }) => [styles.action, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Call dispatch at ${l.from?.name ?? "your company"}`}>
            <Ionicons name="call-outline" size={18} color={colors.foreground} />
            <Text style={styles.actionText}>Call dispatch</Text>
          </Pressable>
        ) : null}
      </View>
      {fuel ? (
        <View style={styles.gap4}>
          <Pressable onPress={() => openFuel(l)} style={({ pressed }) => [styles.action, styles.fuel, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Add a fuel receipt for ${l.from?.name ?? "your company"}`}>
            <ChipGlyph icon={MEANINGS.fuel_receipt.icon} size={18} color={colors.foreground} />
            <Text style={styles.actionText}>Add fuel receipt</Text>
          </Pressable>
          <Text style={[styles.caption, styles.center]}>{`Goes to ${l.from?.name ?? "your company"} only`}</Text>
        </View>
      ) : null}
    </View>
  );
});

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
        <Text style={styles.small}>{upNextLine(l)}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
    </Pressable>
  );
});

/** D9 open load: compact card with progress, the next stop line, chips; outside loads say who sees you. */
export const OpenLoadCard = memo(function OpenLoadCard({ load: l, current, vehicleName, onShare }: { load: DriverLoad; current: boolean; vehicleName: string | null; onShare: (l: DriverLoad, action: "stop" | "resume") => Promise<void> }) {
  const pill = loadPill(l, current);
  const tone = MEANINGS[pill.meaning].tone;
  const next = driverStop(l);
  const stopOf = stopOfText(l);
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
    <View style={styles.listCard}>
      <StatusEdge tone={tone} />
      <Pressable onPress={() => openLoad(l)} style={({ pressed }) => [styles.gap4, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the load">
        <View style={styles.titleRow}>
          <Text style={styles.refSmall}>{l.reference}</Text>
          <Pill l={l} current={current} />
        </View>
        <Text style={styles.route} numberOfLines={1}>{routeTitle(l)}</Text>
        <Text style={styles.small} numberOfLines={1}>
          {[`From ${who}${outside ? " (broker)" : ""}`, !outside && !l.byPhone ? vehicleName : null].filter(Boolean).join(" · ")}
        </Text>
        <LoadProgress load={progressInput(l)} system={l.units ?? "imperial"} text={null} />
        {nextLine ? <Text style={styles.small}>{nextLine}</Text> : null}
        {next ? (
          <Text style={styles.small}>
            {next.appointmentAt ? `Appt ${stopClock(next, next.appointmentAt)}` : null}
            {next.appointmentAt && l.eta ? " · " : null}
            <EtaInline l={l} stop={next} />
          </Text>
        ) : null}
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

/** "ETA 1:05 PM · On time" inside another line. */
function EtaInline({ l, stop }: { l: DriverLoad; stop: ReturnType<typeof driverStop> }) {
  const e = etaWords(l, stop);
  if (!e) return null;
  return (
    <>
      {e.eta}
      {e.verdict ? (
        <>
          {" · "}
          <Text style={[styles.bold, { color: ink(e.late ? colors.danger : colors.success) }]}>{e.verdict}</Text>
        </>
      ) : null}
    </>
  );
}

/** D9 Done: one delivered load. */
export const DoneLoadRow = memo(function DoneLoadRow({ load: l }: { load: DriverLoad }) {
  const d = deliveredWords(l);
  return (
    <Pressable onPress={() => openLoad(l)} style={({ pressed }) => [styles.compact, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the load">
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
          {l.from ? ` · ${l.from.name}` : null}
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

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  gap4: { gap: space.xs },
  pressed: { opacity: 0.8 },
  card: { position: "relative", gap: space.md, padding: space.lg, paddingLeft: space.lg + 4, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, overflow: "hidden", ...elevation.sm },
  listCard: { position: "relative", gap: space.sm, paddingVertical: space.sm + 2, paddingHorizontal: space.md, paddingLeft: space.md + 4, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, overflow: "hidden", ...elevation.sm },
  compact: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 60, paddingVertical: space.sm + 2, paddingHorizontal: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  titleRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm },
  ref: { fontSize: 17, lineHeight: 22, fontWeight: "700", color: colors.foreground },
  refSmall: { fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  routeRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  route: { fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.foreground, flexShrink: 1 },
  small: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  caption: { fontSize: 12, lineHeight: 16, color: colors.mutedForeground },
  bold: { fontWeight: "700" },
  kicker: { fontSize: 12, lineHeight: 16, fontWeight: "600", letterSpacing: 0.7, color: colors.mutedForeground },
  next: { flexDirection: "row", gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.muted },
  nextIcon: { marginTop: 1 },
  nextName: { fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.xs + 2 },
  main: { height: 48, borderRadius: radius.lg, backgroundColor: colors.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  mainText: { fontSize: 15, fontWeight: "700", color: "#ffffff" },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1, minHeight: 44, borderRadius: radius.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm - 2, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background, paddingHorizontal: space.sm },
  fuel: { flex: 0 },
  actionText: { fontSize: 14, fontWeight: "700", color: colors.foreground },
  sees: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs, paddingHorizontal: space.sm, borderRadius: radius.lg, backgroundColor: colors.muted },
  stopBtn: { minWidth: 64, height: 44, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" }
}));
