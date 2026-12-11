/**
 * A bottom sheet with a short list to pick from (sort order, time zone, what to do with a load).
 * One look for every picker so they read the same on iPhone and Android; rows are 52 px tall.
 * `value` set = a choice list (radio rows); left out = an action list (each row does something).
 */
import { Ionicons } from "@expo/vector-icons";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { haptic } from "../haptics";
import { colors, radius, space, themed, type } from "../theme";

export interface SheetOption<T extends string> {
  value: T;
  label: string;
  /** A second, smaller line ("Stops, times and driver stay as they are"). */
  note?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  /** Red text: an action that removes something. */
  danger?: boolean;
  disabled?: boolean;
}

export function OptionSheet<T extends string>({ visible, title, note, options, value, onPick, onClose }: { visible: boolean; title: string; note?: string; options: readonly SheetOption<T>[]; value?: T; onPick: (value: T) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const choosing = value !== undefined;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]} accessibilityViewIsModal>
        <View style={styles.grab} />
        <View style={styles.head}>
          <View style={styles.flex}>
            <Text style={type.title} accessibilityRole="header">{title}</Text>
            {note ? <Text style={type.small}>{note}</Text> : null}
          </View>
          <Pressable onPress={onClose} hitSlop={8} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
            <Ionicons name="close" size={22} color={colors.mutedForeground} />
          </Pressable>
        </View>
        <ScrollView style={styles.list} contentContainerStyle={styles.listIn} accessibilityRole={choosing ? "radiogroup" : undefined}>
          {options.map((o) => {
            const on = choosing && o.value === value;
            const ink = o.danger ? colors.danger : colors.foreground;
            return (
              <Pressable
                key={o.value}
                disabled={o.disabled}
                onPress={() => {
                  haptic.tap();
                  onPick(o.value);
                  onClose();
                }}
                style={({ pressed }) => [styles.row, on && styles.rowOn, o.disabled && styles.off, pressed && styles.pressed]}
                accessibilityRole={choosing ? "radio" : "button"}
                accessibilityState={choosing ? { selected: on, disabled: o.disabled } : { disabled: o.disabled }}
                accessibilityLabel={o.note ? `${o.label}. ${o.note}` : o.label}
              >
                {o.icon ? <Ionicons name={o.icon} size={20} color={o.danger ? colors.danger : colors.mutedForeground} /> : null}
                <View style={styles.flex}>
                  <Text style={[type.rowTitle, { color: ink }]} numberOfLines={2}>{o.label}</Text>
                  {o.note ? <Text style={type.small} numberOfLines={3}>{o.note}</Text> : null}
                </View>
                {choosing ? <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={22} color={on ? colors.primary : colors.borderStrong} /> : <Ionicons name="chevron-forward" size={18} color={colors.borderStrong} />}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)" },
  sheet: { backgroundColor: colors.canvas, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.md, maxHeight: "80%" },
  grab: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: -10 },
  list: { flexGrow: 0 },
  listIn: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 52, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  rowOn: { borderColor: colors.primary, borderWidth: 2 },
  off: { opacity: 0.5 },
  pressed: { opacity: 0.7 }
}));
