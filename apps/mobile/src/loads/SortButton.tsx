/** "Sort: Soonest first ▾" above the loads list (N1): opens the sort sheet. One order for the website and the apps (core sortLoads). */
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, Text } from "react-native";
import { OptionSheet } from "../components/OptionSheet";
import { haptic } from "../haptics";
import { colors, radius, space, themed } from "../theme";
import { LOAD_SORT_OPTIONS, type LoadSort } from "./carrierModel";

export function SortButton({ value, onChange }: { value: LoadSort; onChange: (s: LoadSort) => void }) {
  const [open, setOpen] = useState(false);
  const current = LOAD_SORT_OPTIONS.find((o) => o.value === value) ?? LOAD_SORT_OPTIONS[0]!;
  return (
    <>
      <Pressable
        onPress={() => {
          haptic.tap();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`Sort: ${current.label}. Change the order`}
      >
        <Ionicons name="swap-vertical" size={16} color={colors.foreground} />
        <Text style={styles.text} numberOfLines={1}>{`Sort: ${current.label}`}</Text>
        <Ionicons name="chevron-down" size={16} color={colors.mutedForeground} />
      </Pressable>
      <OptionSheet visible={open} title="Sort loads" options={LOAD_SORT_OPTIONS} value={value} onPick={onChange} onClose={() => setOpen(false)} />
    </>
  );
}

const styles = themed(() => ({
  btn: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: space.xs, height: 44, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  pressed: { opacity: 0.6 },
  text: { fontSize: 13, lineHeight: 18, fontWeight: "700", color: colors.foreground }
}));
