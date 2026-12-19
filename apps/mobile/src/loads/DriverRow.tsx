import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { memo } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { Avatar } from "@/components/Avatar";
import { StatusPill } from "@/components/chips";
import { driverMeaning, TONES } from "@/components/chipMeaning";
import { VehiclePicture } from "@/components/kit";
import { PressableScale } from "@/components/motion";
import { useAddress } from "@/map/useAddress";
import { colors, elevation, isDark, radius, space, themed, type } from "@/theme";
import { driverWorkLine, licencePill, whereLine } from "./carrierModel";
import { driverState, type DriverItem, type Tone } from "./model";

/** Gap under each row; the height a row takes in the list, gap included (no measuring). */
const GAP = 10;
export const DRIVER_ROW_HEIGHT = 122 + GAP;

const EDGE: Record<Tone, string> = { good: "#16a34a", brand: "#1d4fb8", warn: "#d97706", bad: "#dc2626", neutral: "#94a3b8" };

/**
 * One driver in the Drivers list, the same calm card as a vehicle (owner, 2026-12-17: the list
 * looked cluttered with load cards). Name, status and how fresh it is, their truck, one line of
 * what they're on, and where they are. The load's progress, status and paperwork live on the
 * Loads tab and on the driver's page. Call sits at the right edge.
 */
export const DriverRow = memo(function DriverRow({ d, now, fmtSpeed, onOpen }: { d: DriverItem; now: number; fmtSpeed: (kph: number) => string; onOpen: (id: string) => void }) {
  const st = driverState(d, now, fmtSpeed);
  const [label, detail] = st.label.split(" · ");
  const addr = useAddress(d.where?.latitude, d.where?.longitude, st.key === "driving");
  const where = whereLine(d, addr?.label ?? null, now);
  const work = driverWorkLine(d, now);
  const lic = licencePill(d.licenseExpiresOn);
  const edge = EDGE[st.tone] ?? EDGE.neutral;
  return (
    <PressableScale onPress={() => onOpen(d.id)} style={styles.card} scaleTo={0.985} accessibilityRole="button" accessibilityLabel={`${d.name}, ${st.label}. ${work.text}`}>
      <LinearGradient colors={[colors.background, isDark ? colors.background : `${edge}14`]} start={{ x: 0.05, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={[styles.edge, { backgroundColor: edge }]} />
      <Avatar name={d.name} size={48} photo={d.photoVersion ? { kind: "driver", driverId: d.id, version: d.photoVersion } : null} ring={TONES[st.tone].color} />
      <View style={styles.flex}>
        <View style={styles.line}>
          <Text style={styles.name} numberOfLines={1}>{d.name}</Text>
          {lic ? <Ionicons name="card-outline" size={14} color={lic.tone === "bad" ? colors.danger : colors.warning} accessibilityLabel={lic.label} /> : null}
        </View>
        <View style={styles.line}>
          <StatusPill label={label ?? st.label} detail={detail} meaning={driverMeaning(st.key)} />
          {where?.ago ? <Text style={styles.small} numberOfLines={1}>{where.ago}</Text> : null}
        </View>
        <View style={styles.line}>
          {d.vehicle ? <VehiclePicture type={d.vehicle.type} width={22} height={16} /> : <Ionicons name="car-outline" size={14} color={colors.mutedForeground} />}
          <Text style={[styles.truck, !d.vehicle && styles.muted]} numberOfLines={1}>{d.vehicle ? d.vehicle.name : "No truck"}</Text>
          <Text style={styles.dot}>·</Text>
          <Text style={[styles.work, work.tone === "brand" ? styles.workOn : work.tone === "warn" ? styles.workWarn : styles.muted]} numberOfLines={1}>
            {work.text}
          </Text>
        </View>
        <View style={styles.lineTop}>
          <Ionicons name="location-outline" size={13} color={colors.mutedForeground} style={styles.pin} />
          {/* The whole place, on two lines when it is long (owner, 2026-12-20: never cut with "…"). */}
          <Text style={[styles.small, styles.flexText]} numberOfLines={2}>{where?.text ?? "No location yet"}</Text>
        </View>
      </View>
      {d.phone ? (
        <Pressable onPress={() => void Linking.openURL(`tel:${d.phone}`)} hitSlop={8} style={({ pressed }) => [styles.call, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Call ${d.name}`}>
          <Ionicons name="call-outline" size={18} color={colors.primary} />
        </Pressable>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
    </PressableScale>
  );
});

const styles = themed(() => ({
  card: { minHeight: DRIVER_ROW_HEIGHT - GAP, paddingVertical: space.sm + 2, marginBottom: GAP, marginHorizontal: space.lg, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: space.md + 2, paddingRight: space.sm, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, overflow: "hidden", ...elevation.sm },
  edge: { position: "absolute", left: 0, top: 0, bottom: 0, width: 4 },
  flex: { flex: 1, minWidth: 0, gap: 4 },
  line: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  lineTop: { flexDirection: "row", alignItems: "flex-start", gap: 6, minWidth: 0 },
  pin: { marginTop: 2 },
  name: { fontSize: 16, lineHeight: 21, fontWeight: "700", color: colors.foreground, flexShrink: 1 },
  small: { ...type.caption, flexShrink: 1 },
  flexText: { flex: 1 },
  truck: { fontSize: 12.5, fontWeight: "700", color: colors.foreground, flexShrink: 0, maxWidth: "45%" },
  dot: { fontSize: 12, color: colors.mutedForeground },
  work: { fontSize: 12.5, flexShrink: 1 },
  workOn: { fontWeight: "700", color: colors.primary },
  workWarn: { fontWeight: "600", color: colors.warning },
  muted: { color: colors.mutedForeground },
  call: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: colors.muted },
  pressed: { opacity: 0.6 }
}));
