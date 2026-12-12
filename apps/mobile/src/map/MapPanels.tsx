/**
 * The pieces of the live map that are the same in Vehicles and in Drivers (canvas N11 / N12):
 * the Vehicles | Drivers switch, the small card that slides up, its rows and its action bar.
 *
 * The card rests low (name, status and one summary line) so the map stays big; slid up it shows
 * one row per fact, each with at most one button. Nothing is said twice.
 */
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { PressableScale } from "../components/motion";
import { haptic } from "../haptics";
import { colors, elevation, radius, size, space, themed } from "../theme";
import type { MapMode } from "./driverMapModel";

type IconName = keyof typeof Ionicons.glyphMap;

/* ---------- Vehicles | Drivers ---------- */

const MODES: ReadonlyArray<{ value: MapMode; label: string }> = [
  { value: "vehicles", label: "Vehicles" },
  { value: "drivers", label: "Drivers" }
];

/** Two icon buttons beside the search box: the map shows vehicles or drivers, never both. */
export function ModeSwitch({ value, onChange }: { value: MapMode; onChange: (m: MapMode) => void }) {
  return (
    <View style={styles.switch} accessibilityRole="tablist" accessibilityLabel="Show on the map">
      {MODES.map((m) => {
        const on = m.value === value;
        return (
          <Pressable
            key={m.value}
            onPress={() => {
              if (on) return;
              haptic.tap();
              onChange(m.value);
            }}
            style={[styles.switchSide, on && styles.switchOn]}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={m.label}
          >
            {m.value === "vehicles" ? <MaterialCommunityIcons name="truck-outline" size={22} color={on ? colors.primaryForeground : colors.foreground} /> : <Ionicons name="people-outline" size={20} color={on ? colors.primaryForeground : colors.foreground} />}
          </Pressable>
        );
      })}
    </View>
  );
}

/* ---------- The card ---------- */

/** "Slide up for details" / "Slide down for the map", under the handle. */
export function SlideHint({ up }: { up: boolean }) {
  return (
    <Text style={styles.hint} accessibilityElementsHidden importantForAccessibility="no">
      {up ? "Slide down for the map" : "Slide up for details"}
    </Text>
  );
}

/** The tinted top of the card: picture, name, status pill, when it was updated, and Close. */
export function PanelHead({ picture, name, pill, updated, tint, edge, onClose, closeLabel }: { picture: ReactNode; name: string; pill: ReactNode; updated?: string | null; /** Background and border in the status colour. */ tint: string; edge: string; onClose: () => void; closeLabel: string }) {
  return (
    <View style={[styles.head, { backgroundColor: tint, borderColor: edge }]}>
      {picture}
      <View style={styles.headText}>
        <Text style={styles.name} numberOfLines={1} accessibilityRole="header">
          {name}
        </Text>
        <View style={styles.pillRow}>
          {pill}
          {updated ? (
            <Text style={styles.updated} numberOfLines={1}>
              {updated}
            </Text>
          ) : null}
        </View>
      </View>
      <PressableScale onPress={onClose} hitSlop={6} scaleTo={0.9} style={styles.close} accessibilityRole="button" accessibilityLabel={closeLabel}>
        <Ionicons name="close" size={20} color={colors.foreground} />
      </PressableScale>
    </View>
  );
}

/** The one line under the low card: who drives it and where ("Harjit Singh · Woodstock, ON"). */
export function PeekLine({ left, strong, rest }: { left?: ReactNode; strong: string; rest?: string | null }) {
  return (
    <View style={styles.peek}>
      {left}
      <Text style={styles.peekText} numberOfLines={1}>
        <Text style={styles.peekStrong}>{strong}</Text>
        {rest ? ` · ${rest}` : ""}
      </Text>
    </View>
  );
}

/** One fact: small label, the value in bold, and at most one button on the right. */
export function PanelRow({ left, icon, label, value, valueLines = 1, link, warn, action, last }: { left?: ReactNode; icon?: IconName; label: string; value: string; valueLines?: number; /** The value is a link colour (a load number). */ link?: boolean; warn?: boolean; action?: { icon: IconName; label: string; a11y?: string; onPress: () => void } | null; last?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.rowLine]}>
      <View style={styles.rowIcon}>{left ?? (icon ? <Ionicons name={icon} size={20} color={colors.mutedForeground} /> : null)}</View>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={[styles.rowValue, link && { color: colors.primary }, warn && { color: colors.warning }]} numberOfLines={valueLines}>
          {value}
        </Text>
      </View>
      {action ? (
        <PressableScale onPress={action.onPress} scaleTo={0.95} style={styles.rowBtn} hitSlop={4} accessibilityRole="button" accessibilityLabel={action.a11y ?? action.label}>
          <Ionicons name={action.icon} size={16} color={colors.foreground} />
          <Text style={styles.rowBtnText}>{action.label}</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

export interface PanelAction {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

/** The buttons at the bottom of the card: one filled main action, the others outlined, all 44 high. */
export function PanelActions({ main, items }: { main: PanelAction & { selected?: boolean }; items: PanelAction[] }) {
  return (
    <View style={styles.actions}>
      <PressableScale onPress={main.onPress} disabled={main.disabled} scaleTo={0.96} outerStyle={styles.grow} style={[styles.actionMain, main.disabled && styles.off]} accessibilityRole="button" accessibilityState={{ selected: !!main.selected, disabled: !!main.disabled }} accessibilityLabel={main.label}>
        <Ionicons name={main.icon} size={18} color={colors.primaryForeground} />
        <Text style={styles.actionMainText} numberOfLines={1}>
          {main.label}
        </Text>
      </PressableScale>
      {items.map((a) => (
        <PressableScale key={a.label} onPress={a.onPress} disabled={a.disabled} scaleTo={0.96} outerStyle={styles.grow} style={[styles.action, a.disabled && styles.off]} accessibilityRole="button" accessibilityState={{ disabled: !!a.disabled }} accessibilityLabel={a.label}>
          <Ionicons name={a.icon} size={17} color={colors.foreground} />
          <Text style={styles.actionText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
            {a.label}
          </Text>
        </PressableScale>
      ))}
    </View>
  );
}

/** A quiet note inside the card (a silent tracker, a phone with location off). */
export function PanelNote({ icon, title, note, bg, fg }: { icon: IconName; title: string; note?: string | null; bg: string; fg: string }) {
  return (
    <View style={[styles.note, { backgroundColor: bg }]}>
      <Ionicons name={icon} size={18} color={fg} />
      <View style={styles.rowText}>
        <Text style={[styles.noteTitle, { color: fg }]}>{title}</Text>
        {note ? <Text style={styles.noteText}>{note}</Text> : null}
      </View>
    </View>
  );
}

/** Heights the sheet needs before it has measured the card once. */
export const PEEK_LINE_H = 40;

const styles = themed(() => ({
  switch: { flexDirection: "row", gap: 2, padding: 4, height: size.control, borderRadius: radius.xl, backgroundColor: colors.background, ...elevation.md },
  switchSide: { width: 42, height: size.control - 8, borderRadius: radius.lg, alignItems: "center", justifyContent: "center" },
  switchOn: { backgroundColor: colors.primary },
  hint: { textAlign: "center", fontSize: 11.5, lineHeight: 14, fontWeight: "600", color: colors.mutedForeground, marginTop: -2, marginBottom: 6 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md, marginHorizontal: 14, paddingLeft: space.md, paddingRight: space.sm, paddingVertical: 10, borderRadius: radius.xl + 2, borderWidth: 1 },
  headText: { flex: 1, minWidth: 0, gap: 4 },
  name: { fontSize: 18, lineHeight: 23, fontWeight: "800", color: colors.foreground },
  pillRow: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  updated: { flexShrink: 1, fontSize: 12.5, lineHeight: 16, color: colors.mutedForeground },
  close: { width: size.controlSm, height: size.controlSm, borderRadius: size.controlSm / 2, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" },
  peek: { flexDirection: "row", alignItems: "center", gap: space.sm, height: PEEK_LINE_H, paddingHorizontal: 18 },
  peekText: { flex: 1, fontSize: 14, lineHeight: 19, color: colors.mutedForeground },
  peekStrong: { fontWeight: "700", color: colors.foreground },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 56, paddingVertical: 8 },
  rowLine: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowIcon: { width: 36, alignItems: "center", justifyContent: "center" },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { fontSize: 12, lineHeight: 15, color: colors.mutedForeground },
  rowValue: { fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  rowBtn: { flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background },
  rowBtnText: { fontSize: 13.5, fontWeight: "700", color: colors.foreground },
  actions: { flexDirection: "row", gap: 6, paddingTop: space.md },
  grow: { flex: 1, minWidth: 0 },
  actionMain: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: size.controlSm, borderRadius: radius.lg, backgroundColor: colors.primary },
  actionMainText: { fontSize: 14.5, fontWeight: "700", color: colors.primaryForeground },
  action: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, height: size.controlSm, paddingHorizontal: 4, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background },
  actionText: { flexShrink: 1, fontSize: 13.5, fontWeight: "700", color: colors.foreground },
  off: { opacity: 0.45 },
  note: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.xl, marginTop: space.sm },
  noteTitle: { fontSize: 14, lineHeight: 19, fontWeight: "700" },
  noteText: { fontSize: 12.5, lineHeight: 16, color: colors.foreground }
}));
