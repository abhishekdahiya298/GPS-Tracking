/**
 * The labelled action button of the load screens and cards: icon + words from the shared list
 * (actions.ts), so Call, Map, Change status, Add fuel receipt… look and read the same for
 * drivers, owners and brokers. 44 px tall (48 for the main one), outlined; "solid" fills it blue.
 * In an ActionRow two buttons sit side by side and wrap to the next line; the words shrink a
 * little before they are ever cut.
 */
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radius, space, themed } from "../theme";
import { ACTIONS, actionLabel, type ActionKey } from "./actions";
import { ChipGlyph } from "./chips";

export function ActionButton({ action, count, title, onPress, hint, label, variant = "outline", size = "regular", grow = true, loading, disabled, style }: {
  action: ActionKey;
  /** "View documents (3)". */
  count?: number | null;
  /** Other words for the same action ("Call dispatch" is its own action; use this only for a name: "Open PO-4466"). */
  title?: string;
  onPress: () => void;
  /** Screen readers: the full sentence ("Call Maple Haul"). */
  label?: string;
  hint?: string;
  variant?: "outline" | "solid";
  /** small: 36 px, beside a name in a row (Call). */
  size?: "regular" | "small";
  /** Fill the row's free width (two buttons share a line). Off: as wide as its words. */
  grow?: boolean;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const text = title ?? actionLabel(action, count);
  const fg = variant === "solid" ? "#ffffff" : colors.foreground;
  const small = size === "small";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      hitSlop={small ? { top: 4, bottom: 4 } : undefined}
      style={({ pressed }) => [styles.button, small && styles.small, grow && !small && styles.grow, variant === "solid" && styles.solid, (pressed || disabled) && styles.pressed, style]}
      accessibilityRole="button"
      accessibilityLabel={label ?? text}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled, busy: !!loading }}
    >
      {loading ? <ActivityIndicator color={variant === "solid" ? "#ffffff" : colors.primary} /> : <ChipGlyph icon={ACTIONS[action].icon} size={small ? 16 : 18} color={variant === "solid" ? "#ffffff" : colors.primary} />}
      <Text style={[styles.text, small && styles.textSmall, { color: fg }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{text}</Text>
    </Pressable>
  );
}

/** A row of action buttons: side by side, wrapping to the next line on a narrow screen. */
export function ActionRow({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

const styles = themed(() => ({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  button: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm - 2, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background },
  // Two to a line: each takes at least 46% of the row, a lone one takes the whole line.
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: "46%", minWidth: 0, paddingHorizontal: space.sm + 2 },
  small: { minHeight: 36, paddingHorizontal: space.md, borderRadius: 18, borderColor: colors.border, gap: 5, flexShrink: 0 },
  solid: { backgroundColor: colors.primary, borderColor: colors.primary },
  pressed: { opacity: 0.7 },
  text: { flexShrink: 1, fontSize: 14, lineHeight: 20, fontWeight: "700" },
  textSmall: { fontSize: 13, lineHeight: 18 }
}));
