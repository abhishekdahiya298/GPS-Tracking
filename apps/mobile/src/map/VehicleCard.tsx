import { Ionicons } from "@expo/vector-icons";
import { Pressable, Text, View } from "react-native";
import type { IconName } from "@/components/kit";
import { STATE_META, compassPoint, fleetState, sheetFacts, type FleetDevice } from "@/fleet/model";
import { colors, ink, isDark, radius, space, themed } from "@/theme";

/** One cell of the fact strip: icon and value on one line, the label centred under them. */
export type FactCell = { icon: IconName; value: string; label: string; color: string };

/**
 * The four facts shown for a vehicle, the same on the map card and on its details screen:
 * speed, heading, ignition and GPS while it reports; ignition, motion, GPS age and tracker when silent.
 */
export function factCellsFor(d: FleetDevice, now: number, fmtSpeed: (kph: number | null) => string): FactCell[] {
  const state = fleetState(d);
  const facts = sheetFacts(d, now);
  const loc = d.location;
  const ignition: FactCell = { icon: "key-outline", value: facts.ignition, label: "Ignition", color: facts.ignition === "Off" ? STATE_META.stopped.color : STATE_META.moving.color };
  if (state === "offline" || state === "parked" || state === "never_seen") {
    return [
      ignition,
      { icon: "pulse-outline", value: facts.motion, label: "Motion", color: colors.primary },
      { icon: "locate-outline", value: facts.gps.value.replace(" old", ""), label: "GPS age", color: STATE_META.idle.color },
      { icon: "wifi-outline", value: facts.tracker.online ? "On" : "Off", label: "Tracker", color: facts.tracker.online ? STATE_META.moving.color : STATE_META.offline.color }
    ];
  }
  const text = fmtSpeed(state === "moving" ? (loc?.speedKph ?? null) : 0);
  const cut = text.lastIndexOf(" ");
  const heading = loc?.headingDeg ?? null;
  return [
    { icon: "speedometer-outline", value: cut < 0 ? text : text.slice(0, cut), label: cut < 0 ? "Speed" : text.slice(cut + 1), color: STATE_META[state].color },
    { icon: "navigate-outline", value: compassPoint(heading) ?? "—", label: heading != null ? `${Math.round(((heading % 360) + 360) % 360)}°` : "Heading", color: colors.primary },
    ignition,
    { icon: "locate-outline", value: facts.gps.fresh ? "Live" : facts.gps.value.replace(" old", ""), label: "GPS", color: facts.gps.fresh ? STATE_META.parked.color : STATE_META.idle.color }
  ];
}

/** Four equal cells in one strip. */
export function FactStrip({ cells }: { cells: FactCell[] }) {
  return (
    <View style={styles.strip}>
      {cells.map((c, i) => (
        <View key={c.label} style={[styles.cell, i < cells.length - 1 && styles.cellLine]} accessible accessibilityLabel={`${c.label}: ${c.value}`}>
          <View style={styles.cellTop}>
            <Ionicons name={c.icon} size={14} color={ink(c.color)} />
            <Text style={[styles.cellValue, { color: ink(c.color) }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{c.value}</Text>
          </View>
          <Text style={styles.cellLabel} numberOfLines={1}>{c.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** One solid main action, then the others together in one light tray. */
export type BarAction = { icon: IconName; label: string; onPress: () => void };
export function ActionBar({ main, items, inset = false }: { main: BarAction & { selected?: boolean; disabled?: boolean }; items: BarAction[]; inset?: boolean }) {
  const off = main.disabled === true;
  return (
    <View style={[styles.actions, inset && styles.actionsInset]}>
      <Pressable onPress={main.onPress} disabled={off} style={[styles.follow, main.selected && styles.followOn, off && styles.followOff]} accessibilityRole="button" accessibilityState={{ selected: main.selected === true, disabled: off }}>
        <Ionicons name={main.icon} size={16} color={off ? colors.mutedForeground : colors.primaryForeground} />
        <Text style={[styles.followText, off && { color: colors.mutedForeground }]}>{main.label}</Text>
      </Pressable>
      <View style={styles.tray}>
        {items.map((it) => (
          <TrayButton key={it.label} icon={it.icon} label={it.label} onPress={it.onPress} />
        ))}
      </View>
    </View>
  );
}

function TrayButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.trayBtn, pressed && styles.trayPressed]} accessibilityRole="button">
      <Ionicons name={icon} size={16} color={colors.primary} />
      <Text style={styles.trayText} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  card: { gap: 10, paddingHorizontal: 14 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  picture: { width: 56, height: 42, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  title: { flex: 1, minWidth: 0, gap: 4 },
  name: { fontSize: 17, lineHeight: 22, fontWeight: "800", color: colors.foreground },
  pillRow: { flexDirection: "row" },
  close: { width: 44, height: 44, borderRadius: 22, alignSelf: "flex-start", alignItems: "center", justifyContent: "center", backgroundColor: colors.muted },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 16, rowGap: 4 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%" },
  metaLabel: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.mutedForeground },
  metaValue: { fontSize: 13, lineHeight: 18, fontWeight: "700", color: colors.foreground, flexShrink: 1, fontVariant: ["tabular-nums"] },
  silent: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 7, paddingHorizontal: 10, borderRadius: radius.lg },
  silentTitle: { fontSize: 14, lineHeight: 18, fontWeight: "800", color: colors.foreground },
  silentNote: { fontSize: 12, lineHeight: 16, color: colors.mutedForeground },
  strip: { flexDirection: "row", borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: isDark ? colors.muted : "#f3f6fb" },
  cell: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", gap: 1, paddingVertical: 7, paddingHorizontal: 2 },
  cellLine: { borderRightWidth: 1, borderRightColor: colors.border },
  cellTop: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, maxWidth: "100%" },
  cellValue: { fontSize: 15, lineHeight: 18, fontWeight: "800", flexShrink: 1, fontVariant: ["tabular-nums"] },
  cellLabel: { fontSize: 11, lineHeight: 13, fontWeight: "600", color: colors.mutedForeground },
  addr: { flexDirection: "row", alignItems: "flex-start", gap: 6, minWidth: 0 },
  addrLabel: { fontWeight: "700", color: colors.mutedForeground },
  addrText: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  addrWhen: { fontWeight: "500", color: colors.mutedForeground },
  actions: { flexDirection: "row", alignItems: "center", gap: 6 },
  actionsInset: { paddingHorizontal: 14 },
  follow: { flexDirection: "row", alignItems: "center", gap: 5, height: 48, paddingHorizontal: 16, borderRadius: 14, backgroundColor: colors.primary },
  followOn: { backgroundColor: colors.primaryDark },
  followOff: { backgroundColor: colors.muted },
  followText: { fontSize: 14, fontWeight: "700", color: colors.primaryForeground },
  tray: { flex: 1, minWidth: 0, flexDirection: "row", padding: 1, gap: 2, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted },
  trayBtn: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, height: 44, borderRadius: 12 },
  trayPressed: { backgroundColor: colors.background },
  trayText: { fontSize: 13, fontWeight: "700", color: colors.foreground, flexShrink: 1 }
}));
