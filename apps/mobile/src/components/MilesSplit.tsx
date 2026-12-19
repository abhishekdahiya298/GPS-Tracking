import { milesSplit } from "@rio-gps/core/driver-miles";
import { Text, View } from "react-native";
import { colors, themed } from "@/theme";

/**
 * Loaded vs empty miles as one bar (green loaded, amber empty) with a legend: the same split the
 * website's Miles table shows. `onDark` for the dark hero card on My miles.
 */
export function MilesSplit({ loaded, empty, unit, onDark = false }: { loaded: number; empty: number; unit: string; onDark?: boolean }) {
  const { loadedPct, emptyPct } = milesSplit(loaded, empty);
  const ink = onDark ? "#ffffff" : colors.foreground;
  const muted = onDark ? "rgba(255,255,255,0.75)" : colors.mutedForeground;
  const loadedColor = onDark ? "#4ade80" : colors.success;
  const emptyColor = onDark ? "#fbbf24" : colors.warning;
  const nothing = loadedPct + emptyPct === 0;
  return (
    <View style={styles.wrap} accessibilityLabel={`${loaded.toLocaleString()} ${unit} loaded, ${empty.toLocaleString()} ${unit} empty, ${emptyPct}% empty`}>
      <View style={[styles.bar, { backgroundColor: onDark ? "rgba(255,255,255,0.15)" : colors.muted }]}>
        {!nothing && loadedPct > 0 ? <View style={{ flex: loadedPct, backgroundColor: loadedColor }} /> : null}
        {!nothing && emptyPct > 0 ? <View style={{ flex: emptyPct, backgroundColor: emptyColor }} /> : null}
      </View>
      <View style={styles.legend}>
        <View style={styles.item}>
          <View style={[styles.dot, { backgroundColor: loadedColor }]} />
          <Text style={[styles.value, { color: ink }]}>
            {loaded.toLocaleString()} {unit}
          </Text>
          <Text style={[styles.label, { color: muted }]}>loaded</Text>
        </View>
        <View style={styles.item}>
          <View style={[styles.dot, { backgroundColor: emptyColor }]} />
          <Text style={[styles.value, { color: ink }]}>
            {empty.toLocaleString()} {unit}
          </Text>
          <Text style={[styles.label, { color: muted }]}>empty · {emptyPct}%</Text>
        </View>
      </View>
    </View>
  );
}

const styles = themed(() => ({
  wrap: { gap: 8 },
  bar: { flexDirection: "row", height: 10, borderRadius: 5, overflow: "hidden" },
  legend: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 },
  item: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  value: { fontSize: 14, fontWeight: "700", fontVariant: ["tabular-nums"] },
  label: { fontSize: 12.5 }
}));
