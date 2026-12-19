/**
 * The three chips of the canvas (MD "Chips"), the same on every screen, plus the counted
 * segmented switch (D9):
 * - FilterChip narrows a list (38 high in a 44 tap area, with a count).
 * - StatusPill says how a driver, vehicle or load is doing (24 high, always a word, icon or dot).
 * - InfoChip names a thing: vehicle, paperwork count, Tracker or Phone, extra stops. Never a button.
 * - CountSegmented: two to four choices with counts, each in its own colour (Open blue, Done green).
 *
 * Meanings, tones and icons come from chipMeaning.ts, so one meaning looks the same everywhere.
 */
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { memo, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { haptic } from "../haptics";
import { colors, elevation, ink, isDark, radius, softTint, space, themed } from "../theme";
import { MEANINGS, TONES, visibleChips, type ChipIcon, type ChipTone, type Meaning } from "./chipMeaning";

export type { ChipIcon, ChipTone, Meaning } from "./chipMeaning";

/** Text and tint of a tone on the current surface (brighter in dark mode). */
export function toneColors(tone: ChipTone): { fg: string; bg: string } {
  if (tone === "quiet") return { fg: colors.mutedForeground, bg: colors.muted };
  const t = TONES[tone];
  return { fg: ink(t.color), bg: softTint(t.color, t.soft) };
}

/** One icon from either set, by meaning or explicit icon. */
export function ChipGlyph({ icon, size, color }: { icon: ChipIcon; size: number; color: string }) {
  return icon.set === "ion" ? <Ionicons name={icon.name} size={size} color={color} /> : <MaterialCommunityIcons name={icon.name} size={size} color={color} />;
}

const iconOf = (meaning?: Meaning, icon?: ChipIcon | null): ChipIcon | null => (icon !== undefined ? icon : meaning ? MEANINGS[meaning].icon : null);

/* ---------- Status pill ---------- */

/**
 * "Driving · 74 km/h": the status word (and an optional short detail) on its tint, with the
 * meaning's 14 px icon, or an 8 px dot where the meaning has none.
 */
export const StatusPill = memo(function StatusPill({ label, detail, meaning, tone, icon, style, menu }: { label: string; detail?: string | null; meaning?: Meaning; tone?: ChipTone; icon?: ChipIcon | null; style?: StyleProp<ViewStyle>; /** A small down arrow: the pill opens a list of choices (its parent is the button). */ menu?: boolean }) {
  const t = toneColors(tone ?? (meaning ? MEANINGS[meaning].tone : "quiet"));
  const glyph = iconOf(meaning, icon);
  const text = detail ? `${label} · ${detail}` : label;
  return (
    <View style={[styles.pill, { backgroundColor: t.bg }, style]} accessible accessibilityLabel={text}>
      {glyph ? <ChipGlyph icon={glyph} size={14} color={t.fg} /> : <View style={[styles.pillDot, { backgroundColor: t.fg }]} />}
      <Text style={[styles.pillText, { color: t.fg }]} numberOfLines={1}>{text}</Text>
      {menu ? <Ionicons name="chevron-down" size={12} color={t.fg} /> : null}
    </View>
  );
});

/* ---------- Info chip ---------- */

/** A neutral name tag: icon (or a small vehicle picture) + text. Not a button: the row is the target. */
export const InfoChip = memo(function InfoChip({ label, meaning, icon, picture, style }: { label: string; meaning?: Meaning; icon?: ChipIcon | null; picture?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const glyph = iconOf(meaning, icon);
  return (
    <View style={[styles.info, picture ? styles.infoPicture : null, style]} accessible accessibilityLabel={label}>
      {picture ?? (glyph ? <ChipGlyph icon={glyph} size={14} color={colors.mutedForeground} /> : null)}
      <Text style={styles.infoText} numberOfLines={1}>{label}</Text>
    </View>
  );
});

/* ---------- Filter chip ---------- */

/**
 * A filter chip with a count. Plain chips are white; a chip with a status wears its colour
 * (12% fill, 40% line). Selected: navy fill, white label. Every chip starts with its icon.
 */
export const FilterChip = memo(function FilterChip({ label, count, meaning, icon, tone, selected, onPress, raised, compact }: { label: string; count?: number; meaning?: Meaning; icon?: ChipIcon | null; tone?: ChipTone; selected: boolean; onPress: () => void; /** A soft shadow, for chips floating over the map. */ raised?: boolean; /** Smaller (32 high), for the list headers (owner, 2026-12-20). */ compact?: boolean }) {
  const glyph = iconOf(meaning, icon);
  const t = tone ?? (meaning ? MEANINGS[meaning].tone : "quiet");
  const status = t !== "quiet" && !selected ? ink(TONES[t].color) : null;
  const fg = selected ? "#ffffff" : status ?? colors.foreground;
  const fill = selected ? (isDark ? colors.primary : "#0f1f4d") : status ? `${status}1f` : colors.background;
  const line = selected ? fill : status ? `${status}66` : colors.border;
  return (
    <Pressable
      onPress={() => {
        if (!selected) haptic.tap();
        onPress();
      }}
      style={[styles.filterHit, compact && styles.filterHitSm]}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
    >
      {({ pressed }) => (
        <View style={[styles.filter, compact && styles.filterSm, raised && styles.raised, { backgroundColor: raised && status ? colors.background : fill, borderColor: line }, pressed && styles.pressed]}>
          {glyph ? <ChipGlyph icon={glyph} size={compact ? 14 : 16} color={fg} /> : null}
          <Text style={[styles.filterText, { color: fg, fontWeight: status ? "700" : "600" }]} numberOfLines={1}>{label}</Text>
          {count !== undefined ? (
            <View style={[styles.bubble, { backgroundColor: selected ? "rgba(255,255,255,0.22)" : status ? colors.background : colors.canvas }]}>
              <Text style={[styles.bubbleText, { color: fg }]}>{count}</Text>
            </View>
          ) : null}
        </View>
      )}
    </Pressable>
  );
});

export interface FilterOption<K extends string> {
  key: K;
  label: string;
  count?: number;
  meaning?: Meaning;
  tone?: ChipTone;
}

/** One sideways-scrolling row of filter chips (gap 8). Empty ones hide, except All and the chosen one. */
export function FilterChipRow<K extends string>({ options, value, onChange, label, style }: { options: readonly FilterOption<K>[]; value: K; onChange: (key: K) => void; label: string; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.filterRow, style]} accessibilityLabel={label} keyboardShouldPersistTaps="handled">
      {visibleChips(options, value).map((o) => (
        <FilterChip key={o.key} label={o.label} count={o.count} meaning={o.meaning} tone={o.tone} selected={o.key === value} onPress={() => onChange(o.key)} />
      ))}
    </ScrollView>
  );
}

/* ---------- Segmented with counts ---------- */

export interface CountOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  /** The option's own colour: Open brand blue, Done green. */
  tone?: ChipTone;
  meaning?: Meaning;
}

/**
 * Two to four choices, one always picked, each with a count and its own colour (D9: Open blue,
 * Done green). The chosen one is filled in its colour with a white label and a white count bubble.
 */
export function CountSegmented<T extends string>({ options, value, onChange, label }: { options: readonly CountOption<T>[]; value: T; onChange: (value: T) => void; label: string }) {
  return (
    <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.value === value;
        const tone = o.tone ?? (o.meaning ? MEANINGS[o.meaning].tone : "brand");
        const t = toneColors(tone);
        const solid = tone === "quiet" ? colors.foreground : t.fg;
        const glyph = o.meaning ? MEANINGS[o.meaning].icon : null;
        const fg = on ? (isDark ? colors.canvas : "#ffffff") : solid;
        return (
          <Pressable
            key={o.value}
            onPress={() => {
              if (on) return;
              haptic.tap();
              onChange(o.value);
            }}
            style={[styles.segmentItem, on && [styles.segmentOn, { backgroundColor: solid }]]}
            // The item is 34 high inside the 44 high bar: the touch area covers the whole bar (44 pt).
            hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.count === undefined ? o.label : `${o.label}, ${o.count}`}
          >
            {glyph ? <ChipGlyph icon={glyph} size={16} color={fg} /> : null}
            <Text style={[styles.segmentText, { color: fg, fontWeight: on ? "700" : "600" }]} numberOfLines={1}>{o.label}</Text>
            {o.count !== undefined ? (
              <View style={[styles.bubble, { backgroundColor: on ? fg : t.bg }]}>
                <Text style={[styles.bubbleText, { color: solid }]}>{o.count}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/* ---------- Card edge ---------- */

/** The 4 px left edge and light wash of a status card (U1), in the status colour. */
export function StatusEdge({ tone }: { tone: ChipTone }) {
  const t = toneColors(tone);
  return <View pointerEvents="none" style={[styles.edge, { backgroundColor: t.fg }]} />;
}

const styles = themed(() => ({
  pill: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: space.xs, height: 24, paddingHorizontal: space.sm, borderRadius: 999, maxWidth: "100%" },
  pillDot: { width: 8, height: 8, borderRadius: 4 },
  pillText: { fontSize: 12, lineHeight: 16, fontWeight: "700", fontVariant: ["tabular-nums"], flexShrink: 1 },
  info: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: space.xs, height: 24, paddingHorizontal: space.sm, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, maxWidth: "100%" },
  infoPicture: { paddingLeft: space.xs },
  infoText: { fontSize: 12, lineHeight: 16, fontWeight: "600", color: colors.foreground, flexShrink: 1 },
  filterHit: { height: 44, justifyContent: "center", flexShrink: 0 },
  filter: { flexDirection: "row", alignItems: "center", gap: space.sm, height: 38, paddingLeft: space.md, paddingRight: space.sm, borderRadius: radius.lg, borderWidth: 1 },
  filterHitSm: { height: 40 },
  filterSm: { height: 32, gap: 6, paddingLeft: 10, paddingRight: 6, borderRadius: 16 },
  filterText: { fontSize: 13, lineHeight: 18 },
  filterRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg },
  pressed: { opacity: 0.75 },
  raised: { ...elevation.sm },
  bubble: { minWidth: 20, height: 20, paddingHorizontal: space.xs, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  bubbleText: { fontSize: 12, lineHeight: 16, fontWeight: "700", fontVariant: ["tabular-nums"] },
  segment: { flexDirection: "row", gap: space.xs, height: 44, padding: space.xs, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  segmentItem: { flex: 1, minWidth: 0, height: 34, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, borderRadius: radius.md },
  segmentOn: { ...elevation.sm },
  segmentText: { fontSize: 14, lineHeight: 20, flexShrink: 1 },
  edge: { position: "absolute", left: 0, top: 10, bottom: 10, width: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4 }
}));
