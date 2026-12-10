/** Pieces the driver screens share: header, rows, pills, load facts. Load cards: driver/cards.tsx. */
import { Ionicons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, space, themed } from "@/theme";
import { loadMiles, type DriverLoad } from "./model";

/* eslint-disable-next-line @typescript-eslint/no-require-imports -- React Native loads images with require() */
const LOGO = require("../../assets/logo.png");

export function DriverHeader({ company }: { company: string }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
      <Image source={LOGO} style={styles.logo} resizeMode="contain" accessibilityLabel="RIO GPS" />
      <View style={styles.rule} />
      <Text style={styles.company} numberOfLines={1}>
        {company}
      </Text>
    </View>
  );
}

export function Tile({ icon, color, soft, size = 38 }: { icon: keyof typeof Ionicons.glyphMap; color: string; soft: string; size?: number }) {
  return (
    <View style={[styles.tile, { width: size, height: size, backgroundColor: soft }]}>
      <Ionicons name={icon} size={Math.round(size / 2)} color={color} />
    </View>
  );
}

export function Row({ icon, color, soft, title, detail, onPress, right }: { icon: keyof typeof Ionicons.glyphMap; color: string; soft: string; title: string; detail?: string | null; onPress?: () => void; right?: ReactNode }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : undefined} style={({ pressed }) => [styles.row, pressed && onPress && { opacity: 0.8 }]}>
      <Tile icon={icon} color={color} soft={soft} size={36} />
      <View style={styles.flex}>
        <Text style={styles.rowTitle}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} /> : null)}
    </Pressable>
  );
}

export function Group({ children }: { children: ReactNode }) {
  return <View style={styles.group}>{children}</View>;
}

export function Pill({ text, color, soft }: { text: string; color: string; soft: string }) {
  return (
    <View style={[styles.pill, { backgroundColor: soft }]}>
      <View style={[styles.pillDot, { backgroundColor: color }]} />
      <Text style={[styles.pillText, { color }]}>{text}</Text>
    </View>
  );
}

/** Miles and the pickup number, on every load card and screen. */
export function LoadFacts({ load }: { load: Pick<DriverLoad, "distance" | "units" | "pickupNumber"> }) {
  const miles = loadMiles(load);
  if (!miles && !load.pickupNumber) return null;
  return (
    <View style={styles.facts}>
      {miles ? (
        <View style={styles.fact} accessibilityLabel={`Distance ${miles}`}>
          <Ionicons name="git-commit-outline" size={14} color={colors.foreground} />
          <Text style={styles.factText}>{miles}</Text>
        </View>
      ) : null}
      {load.pickupNumber ? (
        <View style={styles.fact} accessibilityLabel={`Pickup number ${load.pickupNumber}`}>
          <Text style={styles.factLabel}>Pickup #</Text>
          <Text style={styles.factText} selectable>
            {load.pickupNumber}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export const driverStyles = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.canvas },
  body: { paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.md },
  h1: { fontSize: 24, lineHeight: 30, fontWeight: "700", letterSpacing: -0.4, color: colors.foreground },
  sub: { fontSize: 13, color: colors.mutedForeground },
  section: { fontSize: 13, fontWeight: "700", letterSpacing: 0.4, color: colors.mutedForeground, marginTop: space.sm },
  /** A section heading inside a tab (MD: Section 16 / 24 · Semibold 600): "Your load now", "Up next". */
  h2: { fontSize: 16, lineHeight: 24, fontWeight: "600", color: colors.foreground, marginTop: space.xs }
}));

const styles = themed(() => ({
  flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: colors.canvas },
  logo: { width: 70, height: 34 },
  rule: { width: 1, height: 24, backgroundColor: colors.border },
  company: { flex: 1, fontSize: 14, fontWeight: "600", color: colors.foreground },
  tile: { borderRadius: 12, alignItems: "center", justifyContent: "center" },
  group: { borderRadius: 16, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: 14, paddingVertical: 12, minHeight: 60, borderBottomWidth: 1, borderBottomColor: colors.muted },
  rowTitle: { fontSize: 15, fontWeight: "700", color: colors.foreground },
  rowDetail: { fontSize: 13, color: colors.mutedForeground },
  pill: { flexDirection: "row", alignItems: "center", gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 99 },
  pillDot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontSize: 12, fontWeight: "700" },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  fact: { flexDirection: "row", alignItems: "center", gap: 5, height: 28, paddingHorizontal: 10, borderRadius: 10, backgroundColor: colors.muted },
  factLabel: { fontSize: 12, fontWeight: "600", color: colors.mutedForeground },
  factText: { fontSize: 13, fontWeight: "800", color: colors.foreground }
}));
