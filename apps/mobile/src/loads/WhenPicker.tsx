/** "This week ▾" inside the loads search box (B1): which finished loads to show. Active loads always show. */
import { Ionicons } from "@expo/vector-icons";
import { ActionSheetIOS, Alert, Platform, Pressable, Text } from "react-native";
import { haptic } from "../haptics";
import { colors, space, themed } from "../theme";
import { LOAD_WINDOWS, type LoadWindow } from "./brokerModel";

export function WhenPicker({ value, onChange }: { value: LoadWindow; onChange: (w: LoadWindow) => void }) {
  const current = LOAD_WINDOWS.find((w) => w.key === value) ?? LOAD_WINDOWS[0]!;
  const others = LOAD_WINDOWS.filter((w) => w.key !== value).map((w) => w.label).join(" or ");
  function open() {
    haptic.tap();
    const labels = LOAD_WINDOWS.map((w) => w.label);
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions({ title: "Show finished loads from", options: [...labels, "Cancel"], cancelButtonIndex: labels.length }, (i) => {
        const w = LOAD_WINDOWS[i];
        if (w) onChange(w.key);
      });
    } else {
      Alert.alert("Show finished loads from", undefined, [...LOAD_WINDOWS.map((w) => ({ text: w.label, onPress: () => onChange(w.key) })), { text: "Cancel", style: "cancel" as const }]);
    }
  }
  return (
    <Pressable onPress={open} style={({ pressed }) => [styles.btn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`When: ${current.label}. Change to ${others}`}>
      <Ionicons name="calendar-outline" size={18} color={colors.mutedForeground} />
      <Text style={styles.text} numberOfLines={1}>{current.label}</Text>
      <Ionicons name="chevron-down" size={16} color={colors.mutedForeground} />
    </Pressable>
  );
}

const styles = themed(() => ({
  btn: { flexDirection: "row", alignItems: "center", gap: space.xs, height: 44, paddingLeft: space.md, paddingRight: space.sm },
  pressed: { opacity: 0.6 },
  text: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground }
}));
