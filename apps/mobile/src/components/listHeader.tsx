import { Ionicons } from "@expo/vector-icons";
import { useState, type ReactNode } from "react";
import { Image, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { haptic } from "../haptics";
import { OptionSheet } from "./OptionSheet";
import { TONES, type ChipTone } from "./chipMeaning";
import { colors, ink, isDark, space, themed, type } from "../theme";

/*
 * Compact list headers (owner, 2026-12-19, from his reference picture): the list gets the screen.
 *
 *   ┌ navy band ─────────────────────────────┐
 *   │ [logo] | Company                  bell │
 *   │ Drivers 6   Loads 58        [+ New]   │  ← BandTabs (underline on the chosen one)
 *   └────────────────────────────────────────┘
 *   [ Search…                 ] [ Filters ]     ← SearchFilterRow
 *   All 58   Late 2   In transit 4   More ▾     ← UnderlineTabs
 *
 * About 190 pt from the top of the screen to the first row (was about 330).
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports -- React Native loads images with require()
const LOGO = require("../../assets/logo.png") as number;
/** The band stays deep navy in light and dark mode (the brand colour, not a surface). */
const BAND = isDark ? "#132a57" : "#173d94";

export function BrandBand({ org, right, children }: { org: string; right?: ReactNode; children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.band, { paddingTop: insets.top + space.xs }]}>
      <View style={styles.brandRow}>
        <View style={styles.logoTile}>
          <Image source={LOGO} style={styles.logo} resizeMode="contain" accessibilityLabel="RIO GPS" />
        </View>
        {org ? <View style={styles.rule} /> : null}
        <Text style={styles.org} numberOfLines={1}>{org}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

export interface BandTab<T extends string> {
  value: T;
  label: string;
  count?: number;
}

/** The screen's own tabs inside the band (Drivers | Loads, Trackers | Cameras), white on navy. */
export function BandTabs<T extends string>({ options, value, onChange, label, right }: { options: readonly BandTab<T>[]; value: T; onChange: (v: T) => void; label: string; right?: ReactNode }) {
  return (
    <View style={styles.bandTabs}>
      <View style={styles.bandTabList} accessibilityRole="tablist" accessibilityLabel={label}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => {
                if (on) return;
                haptic.tap();
                onChange(o.value);
              }}
              style={styles.bandTab}
              hitSlop={{ top: 6, bottom: 6 }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={o.count === undefined ? o.label : `${o.label}, ${o.count}`}
            >
              <View style={styles.bandTabInner}>
                <Text style={[styles.bandTabText, on && styles.bandTabTextOn]} numberOfLines={1}>{o.label}</Text>
                {o.count !== undefined ? (
                  <View style={[styles.bandCount, on && styles.bandCountOn]}>
                    <Text style={styles.bandCountText}>{o.count}</Text>
                  </View>
                ) : null}
              </View>
              <View style={[styles.bandBar, on && styles.bandBarOn]} />
            </Pressable>
          );
        })}
      </View>
      {right}
    </View>
  );
}

/** A white button on the band ("+ New load"). */
export function BandButton({ title, icon = "add", onPress }: { title: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.bandBtn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={title}>
      <Ionicons name={icon} size={18} color="#173d94" />
      <Text style={styles.bandBtnText}>{title}</Text>
    </Pressable>
  );
}

/** Search and a Filters button on one line. The button shows a number when filters are set. */
export function SearchFilterRow({ value, onChangeText, placeholder, label, onFilters, active = 0 }: { value: string; onChangeText: (t: string) => void; placeholder: string; label: string; onFilters?: () => void; active?: number }) {
  return (
    <View style={styles.searchRow}>
      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.mutedForeground} />
        <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.mutedForeground} style={styles.searchInput} accessibilityLabel={label} returnKeyType="search" clearButtonMode="while-editing" autoCorrect={false} />
      </View>
      {onFilters ? (
        <Pressable onPress={onFilters} style={({ pressed }) => [styles.filters, active > 0 && styles.filtersOn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={active > 0 ? `Filters, ${active} set` : "Filters"}>
          <Ionicons name="options-outline" size={18} color={colors.foreground} />
          <Text style={styles.filtersText}>Filters</Text>
          {active > 0 ? (
            <View style={styles.filtersDot}>
              <Text style={styles.filtersDotText}>{active}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
}

export interface UnderlineTab<K extends string> {
  key: K;
  label: string;
  count?: number;
  tone?: ChipTone;
  /** A colour of its own (vehicle statuses use their legend colours). */
  color?: string;
}

/**
 * Filter tabs as words with counts and an underline under the chosen one, each in its colour
 * (Late red, In transit green). The first `max` always show; the rest sit under "More".
 * Empty ones hide (All and the chosen one always show).
 */
export function UnderlineTabs<K extends string>({ options, value, onChange, label, max = 3 }: { options: readonly UnderlineTab<K>[]; value: K; onChange: (k: K) => void; label: string; max?: number }) {
  const [more, setMore] = useState(false);
  const shown = options.filter((o, i) => i === 0 || o.key === value || o.count === undefined || o.count > 0);
  let front = shown.slice(0, max);
  const chosen = shown.find((o) => o.key === value);
  if (chosen && !front.includes(chosen)) front = [...front.slice(0, max - 1), chosen];
  const rest = shown.filter((o) => !front.includes(o));
  const tab = (o: UnderlineTab<K>) => {
    const on = o.key === value;
    const own = !!o.color || (!!o.tone && o.tone !== "brand" && o.tone !== "quiet");
    const c = ink(o.color ?? TONES[o.tone ?? "brand"].color);
    const fg = own ? c : on ? colors.primary : colors.foreground;
    return (
      <Pressable
        key={o.key}
        onPress={() => {
          if (on) return;
          haptic.tap();
          onChange(o.key);
        }}
        style={styles.uTab}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={o.count === undefined ? o.label : `${o.label}, ${o.count}`}
      >
        <Text style={[styles.uTabText, { color: fg }, on && styles.uTabTextOn]} numberOfLines={1}>
          {o.label}
          {o.count !== undefined ? <Text style={styles.uCount}>{`  ${o.count}`}</Text> : null}
        </Text>
        <View style={[styles.uBar, on && { backgroundColor: own ? c : colors.primary }]} />
      </Pressable>
    );
  };
  return (
    <View style={styles.uRow}>
      <View style={styles.uList} accessibilityRole="tablist" accessibilityLabel={label}>
        {/* The words never get cut: they scroll sideways in their own lane; More stays put at the right. */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.uTabs} contentContainerStyle={styles.uTabsIn} keyboardShouldPersistTaps="handled">
          {front.map(tab)}
        </ScrollView>
        {rest.length ? (
          <Pressable onPress={() => setMore(true)} style={({ pressed }) => [styles.uMoreBtn, pressed && styles.pressed]} hitSlop={6} accessibilityRole="button" accessibilityLabel={`More filters: ${rest.map((o) => o.label).join(", ")}`}>
            <Text style={styles.uMoreText}>More</Text>
            <View style={styles.uMoreCount}>
              <Text style={styles.uMoreCountText}>{rest.length}</Text>
            </View>
            <Ionicons name="chevron-down" size={14} color={colors.foreground} />
          </Pressable>
        ) : null}
      </View>
      <OptionSheet
        visible={more}
        title={label}
        options={rest.map((o) => ({ value: o.key, label: o.count === undefined ? o.label : `${o.label} · ${o.count}` }))}
        onPick={(k) => {
          setMore(false);
          onChange(k);
        }}
        onClose={() => setMore(false)}
      />
    </View>
  );
}

export interface FilterSection {
  title: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onPick: (v: string) => void;
}

/** The Filters button's sheet: a few short choices per section as pills (When, Sort, Kind). */
export function FilterSheet({ visible, onClose, sections, onReset }: { visible: boolean; onClose: () => void; sections: readonly FilterSection[]; onReset?: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]} accessibilityViewIsModal>
        <View style={styles.grab} />
        <View style={styles.sheetHead}>
          <Text style={[type.title, styles.flex]} accessibilityRole="header">Filters</Text>
          {onReset ? (
            <Pressable onPress={onReset} hitSlop={8} style={styles.reset} accessibilityRole="button" accessibilityLabel="Reset filters">
              <Text style={styles.resetText}>Reset</Text>
            </Pressable>
          ) : null}
        </View>
        {sections.map((sec) => (
          <View key={sec.title} style={styles.section}>
            <Text style={styles.sectionTitle}>{sec.title}</Text>
            <View style={styles.pills} accessibilityRole="radiogroup" accessibilityLabel={sec.title}>
              {sec.options.map((o) => {
                const on = o.value === sec.value;
                return (
                  <Pressable key={o.value} onPress={() => (haptic.tap(), sec.onPick(o.value))} style={[styles.pill, on && styles.pillOn]} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={o.label}>
                    <Text style={[styles.pillText, on && styles.pillTextOn]}>{o.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
        <Pressable onPress={onClose} style={({ pressed }) => [styles.done, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Done">
          <Text style={styles.doneText}>Done</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = themed(() => ({
  band: { backgroundColor: BAND, paddingHorizontal: space.lg, gap: space.sm },
  brandRow: { flexDirection: "row", alignItems: "center", gap: space.sm + 2, minHeight: 40 },
  logoTile: { backgroundColor: "#ffffff", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 3 },
  logo: { width: 52, height: 26 },
  rule: { width: 1, height: 20, backgroundColor: "rgba(255,255,255,0.45)" },
  org: { flex: 1, fontSize: 15, lineHeight: 20, fontWeight: "600", color: "#ffffff" },
  bandTabs: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48 },
  bandTabList: { flex: 1, flexDirection: "row", alignItems: "flex-end", gap: space.lg },
  bandTab: { paddingTop: space.xs, gap: 6 },
  bandTabInner: { flexDirection: "row", alignItems: "center", gap: 6 },
  bandTabText: { fontSize: 20, lineHeight: 26, fontWeight: "700", color: "rgba(255,255,255,0.72)", letterSpacing: -0.2 },
  bandTabTextOn: { color: "#ffffff" },
  bandCount: { minWidth: 24, paddingHorizontal: 6, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.16)" },
  bandCountOn: { backgroundColor: "rgba(255,255,255,0.26)" },
  bandCountText: { fontSize: 13, fontWeight: "700", color: "#ffffff", fontVariant: ["tabular-nums"] },
  bandBar: { height: 3, borderRadius: 2, backgroundColor: "transparent" },
  bandBarOn: { backgroundColor: "#ffffff" },
  bandBtn: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.md, borderRadius: 10, backgroundColor: "#ffffff", marginBottom: 6 },
  bandBtnText: { fontSize: 15, fontWeight: "700", color: "#173d94" },
  pressed: { opacity: 0.75 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md },
  search: { flex: 1, minHeight: 42, flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, borderRadius: 10, backgroundColor: colors.muted },
  searchInput: { flex: 1, fontSize: 16, color: colors.foreground, paddingVertical: 8 },
  filters: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.md, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  filtersOn: { borderColor: colors.primary },
  filtersText: { fontSize: 15, fontWeight: "600", color: colors.foreground },
  filtersDot: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary },
  filtersDotText: { fontSize: 11, fontWeight: "700", color: colors.primaryForeground },
  uRow: { borderBottomWidth: 1, borderBottomColor: colors.border },
  uList: { flexDirection: "row", alignItems: "flex-end", gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm },
  uTabs: { flex: 1, minWidth: 0 },
  uTabsIn: { flexDirection: "row", alignItems: "flex-end", gap: space.lg, paddingRight: space.sm },
  uMoreBtn: { flexDirection: "row", alignItems: "center", gap: 4, height: 32, paddingHorizontal: 10, marginBottom: 8, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  uMoreText: { fontSize: 14, fontWeight: "600", color: colors.foreground },
  uMoreCount: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", backgroundColor: colors.muted },
  uMoreCountText: { fontSize: 11, fontWeight: "700", color: colors.mutedForeground, fontVariant: ["tabular-nums"] },
  uTab: { minHeight: 40, justifyContent: "flex-end", gap: 8 },
  uTabText: { fontSize: 15, lineHeight: 20, fontWeight: "600" },
  uTabTextOn: { fontWeight: "700" },
  uCount: { fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  uBar: { height: 3, borderRadius: 2, backgroundColor: "transparent" },
  muted: { color: colors.mutedForeground },
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)" },
  sheet: { backgroundColor: colors.canvas, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.lg },
  grab: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  sheetHead: { flexDirection: "row", alignItems: "center", minHeight: 44 },
  reset: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.sm },
  resetText: { fontSize: 15, fontWeight: "600", color: colors.primary },
  section: { gap: space.sm },
  sectionTitle: { fontSize: 13, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase", color: colors.mutedForeground },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  pill: { minHeight: 40, paddingHorizontal: space.md + 2, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, justifyContent: "center" },
  pillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillText: { fontSize: 15, fontWeight: "600", color: colors.foreground },
  pillTextOn: { color: colors.primaryForeground },
  done: { minHeight: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  doneText: { fontSize: 16, fontWeight: "700", color: colors.primaryForeground }
}));
