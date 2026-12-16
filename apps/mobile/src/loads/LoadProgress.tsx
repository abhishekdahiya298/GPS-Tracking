/**
 * A load's progress bar (canvas F3, F2, F4, O4): a thin track filled to where the truck is, a dot
 * for each stop (filled once reached) and the truck marker, with "Stop 2 of 4 · 228 of 541 km done".
 * The maths lives in @rio-gps/core/load-progress, shared with the website.
 *
 * - `inline` (list cards): the bar takes the free width, the text sits on its right.
 * - `detail` (load summary): a taller bar with a truck in the marker and the line under it.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { loadProgress, progressLine, type LoadProgressInput } from "@rio-gps/core/load-progress";
import type { UnitSystem } from "@rio-gps/core/units";
import { memo, useMemo, type ReactNode } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, ink, isDark, themed } from "../theme";

export const LoadProgress = memo(function LoadProgress({ load, system, variant = "inline", text, after, color, style }: {
  load: LoadProgressInput;
  system: UnitSystem;
  variant?: "inline" | "detail";
  /** Replaces the default "Stop 2 of 4 · 228 of 541 km done" (e.g. "Stop 2 of 4 · ETA 4:05 PM"). */
  text?: string | null;
  /** Something after the text on the same line, such as "· On time" in its colour. */
  after?: ReactNode;
  /** The bar's colour when the load's state says so (late red, location off grey, delivered green). Default brand blue. */
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useMemo(() => loadProgress(load), [load]);
  const line = text !== undefined ? text : progressLine(p, system, load.status);
  const blue = color ?? ink("#133a8f");
  const detail = variant === "detail";
  const dot = detail ? 10 : 8;
  const mark = detail ? 22 : 12;
  const h = mark;
  const label = [line, `${Math.round(p.pct)}% of the way`].filter(Boolean).join(" · ");

  const bar = (
    <View style={[styles.bar, { height: h }, detail ? null : styles.flex]} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(p.pct) }}>
      <View style={[styles.track, { top: (h - (detail ? 6 : 4)) / 2, height: detail ? 6 : 4 }]} />
      <View style={[styles.fill, { top: (h - (detail ? 6 : 4)) / 2, height: detail ? 6 : 4, width: `${p.pct}%`, backgroundColor: blue }]} />
      {p.stops.map((s, i) => (
        <View
          key={i}
          style={[
            styles.dot,
            { width: dot, height: dot, borderRadius: dot / 2, top: (h - dot) / 2, left: `${s.pct}%`, marginLeft: s.pct >= 100 ? -dot : s.pct <= 0 ? 0 : -dot / 2 },
            s.done || p.pct >= s.pct ? { backgroundColor: blue, borderColor: blue } : null
          ]}
        />
      ))}
      <View style={[styles.marker, { width: mark, height: mark, borderRadius: mark / 2, borderWidth: detail ? 2 : 4, borderColor: blue, left: `${p.pct}%`, marginLeft: p.pct <= 0 ? 0 : p.pct >= 100 ? -mark : -mark / 2 }]}>
        {detail ? <MaterialCommunityIcons name="truck" size={12} color={blue} /> : null}
      </View>
    </View>
  );

  if (detail) {
    return (
      <View style={[styles.detail, style]}>
        {bar}
        {line || after ? (
          <Text style={styles.detailText}>
            {line}
            {after}
          </Text>
        ) : null}
      </View>
    );
  }
  return (
    <View style={[styles.inline, style]}>
      {bar}
      {/* The note after the stop words ("· Missed Fri, Dec 11 · 11:58 AM EST appt · 4 d ago") is long:
          one text that may take two lines next to the bar, never past the card's edge. */}
      {line || after ? (
        <Text style={[styles.inlineText, after ? styles.inlineWrap : null]} numberOfLines={after ? 2 : 1}>
          {line}
          {after}
        </Text>
      ) : null}
    </View>
  );
});

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 48 },
  inline: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 16 },
  inlineText: { fontSize: 12, lineHeight: 16, color: colors.foreground, flexShrink: 0, fontVariant: ["tabular-nums"] },
  inlineWrap: { flexShrink: 1, maxWidth: "78%" },
  detail: { gap: 8 },
  detailText: { fontSize: 13, lineHeight: 18, color: colors.foreground, fontVariant: ["tabular-nums"] },
  bar: { position: "relative", justifyContent: "center" },
  track: { position: "absolute", left: 0, right: 0, borderRadius: 3, backgroundColor: isDark ? colors.border : "#c6cdd8" },
  fill: { position: "absolute", left: 0, borderRadius: 3 },
  dot: { position: "absolute", borderWidth: 2, borderColor: colors.borderStrong, backgroundColor: colors.background },
  marker: { position: "absolute", top: 0, alignItems: "center", justifyContent: "center", backgroundColor: colors.background }
}));
