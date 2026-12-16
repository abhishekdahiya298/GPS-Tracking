/**
 * A date in a form (document expiry, licence expiry, service date): a field that opens the month
 * calendar in a sheet. The value stays a calendar day, "YYYY-MM-DD" ("" = no date), exactly what
 * the forms and the server already use. DateSheet alone is the same sheet for a screen that has
 * its own button (Trip history).
 */
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Keyboard, Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../components/ui";
import { useCompanyTimeZone } from "../fleet/FleetProvider";
import { colors, font, radius, size, space, themed, type } from "../theme";
import { toWallTime } from "@rio-gps/core/timezones";
import { MonthCalendar } from "./MonthCalendar";
import { dayAllowed, dayText, type DayLimits } from "./model";

/** Today as a calendar day: in the company's time zone when there is one, else the phone's. */
export function useToday(timeZone?: string | null): string {
  const company = useCompanyTimeZone();
  return toWallTime(Date.now(), timeZone || company || Intl.DateTimeFormat().resolvedOptions().timeZone).slice(0, 10);
}

export function DateSheet({ visible, title, value, today, min, max, clearLabel, onPick, onClear, onClose }: { visible: boolean; title: string; value: string | null; today: string; /** Shows a button that removes the date ("No expiry date"). */ clearLabel?: string; onPick: (day: string) => void; onClear?: () => void; onClose: () => void } & DayLimits) {
  const insets = useSafeAreaInsets();
  const canToday = dayAllowed(today, { min, max });
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]} accessibilityViewIsModal>
        <View style={styles.grab} />
        <View style={styles.head}>
          <Text style={[type.title, styles.flex]} accessibilityRole="header" numberOfLines={1}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={8} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
            <Ionicons name="close" size={22} color={colors.mutedForeground} />
          </Pressable>
        </View>
        {/* Mounted only while open, so it always opens on the chosen day's month. */}
        {visible ? <MonthCalendar value={value} today={today} min={min} max={max} onPick={(day) => (onPick(day), onClose())} /> : null}
        {canToday || (clearLabel && onClear) ? (
          <View style={styles.actions}>
            {canToday ? <View style={styles.flex}><Button variant="outline" title="Today" onPress={() => (onPick(today), onClose())} /></View> : null}
            {clearLabel && onClear ? <View style={styles.flex}><Button variant="outline" title={clearLabel} onPress={() => (onClear(), onClose())} /></View> : null}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

export function DateField({ label, value, onChange, optional = false, timeZone, min, max, clearLabel = "No date" }: { label: string; /** "YYYY-MM-DD", or "" for none. */ value: string; onChange: (day: string) => void; /** Can be left empty: shows "Optional" and a way to clear it. */ optional?: boolean; /** For "today"; the company's zone when left out. */ timeZone?: string | null; clearLabel?: string } & DayLimits) {
  const [open, setOpen] = useState(false);
  const today = useToday(timeZone);
  const shown = value ? dayText(value) : "";
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={styles.box}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown || "not set"}. Opens the calendar`}
      >
        <Ionicons name="calendar-outline" size={size.icon} color={colors.mutedForeground} />
        <Text style={[styles.value, !shown && styles.placeholder]} numberOfLines={1}>{shown || (optional ? "Optional" : "Choose a date")}</Text>
        {optional && value ? (
          <Pressable onPress={() => onChange("")} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Clear ${label.toLowerCase()}`}>
            <Ionicons name="close-circle" size={18} color={colors.mutedForeground} />
          </Pressable>
        ) : (
          <Ionicons name="chevron-down" size={18} color={colors.mutedForeground} />
        )}
      </Pressable>
      <DateSheet visible={open} title={label} value={value || null} today={today} min={min} max={max} clearLabel={optional ? clearLabel : undefined} onPick={onChange} onClear={() => onChange("")} onClose={() => setOpen(false)} />
    </View>
  );
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  // Same label and box as every other field (components/ui Field).
  field: { gap: 6 },
  label: { fontSize: font.small, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  box: { height: size.control, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.lg, backgroundColor: colors.background, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 },
  value: { flex: 1, fontSize: 16, color: colors.foreground },
  placeholder: { color: colors.offline },
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)" },
  sheet: { backgroundColor: colors.canvas, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
  grab: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: -10 },
  actions: { flexDirection: "row", gap: space.sm, marginTop: space.xs }
}));
