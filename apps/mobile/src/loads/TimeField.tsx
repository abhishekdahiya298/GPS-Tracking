import { useCompanyTimeZone } from "../fleet/FleetProvider";
import { stopZone, stopSlots, stopTime } from "@rio-gps/core/stop-time";
/**
 * An optional time for a stop (pickup time, appointment): a field that opens a sheet with a day
 * (today and the next 6) and a time every 30 minutes. No native picker needed.
 */
import { Ionicons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../components/ui";
import { colors, radius, size, space, themed, type } from "../theme";

import { addDays, toWallTime, zoneAbbr } from "@rio-gps/core/timezones";

export function TimeField({ label, a11yLabel = label, value, onChange, place }: { label: string; /** What a screen reader says ("Pickup 2 appointment"). */ a11yLabel?: string; value: Date | null; onChange: (d: Date | null) => void; place: { latitude: number; longitude: number } | null }) {
  // Before an address is chosen: the company's time zone (not the phone's), like the website.
  const companyZone = useCompanyTimeZone();
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const zone = stopZone(place, companyZone || Intl.DateTimeFormat().resolvedOptions().timeZone);
  const today = toWallTime(Date.now(), zone).slice(0, 10);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, i)), [today]);
  const [day, setDay] = useState(0);
  const times = useMemo(() => stopSlots(days[day]!, zone).filter(t => day !== 0 || t.getTime() > Date.now()), [days, day, zone, open]);
  const fmt = (d: Date) => stopTime({ timeZone: zone }, d);
  const title = label + " · " + zoneAbbr(zone, value ?? Date.now());
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{title}</Text>
      <Pressable onPress={() => { setDay(value ? Math.max(0, days.indexOf(toWallTime(value, zone).slice(0, 10))) : 0); setOpen(true); }} style={styles.box} accessibilityRole="button" accessibilityLabel={`${a11yLabel}: ${value ? fmt(value) : "not set"}`}>
        <Ionicons name="time-outline" size={18} color={colors.mutedForeground} />
        <Text style={[styles.value, !value && styles.placeholder]} numberOfLines={1}>{value ? fmt(value) : "Optional"}</Text>
        {value ? (
          <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Clear ${a11yLabel.toLowerCase()}`}>
            <Ionicons name="close-circle" size={18} color={colors.mutedForeground} />
          </Pressable>
        ) : null}
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.scrim} onPress={() => setOpen(false)} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]}>
          <Text style={type.title}>{title}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
            {days.map((d, i) => (
              <Pressable key={i} onPress={() => setDay(i)} style={[styles.day, i === day && styles.dayOn]} accessibilityRole="button" accessibilityState={{ selected: i === day }}>
                <Text style={[styles.dayText, i === day && styles.dayTextOn]}>{i === 0 ? "Today" : i === 1 ? "Tomorrow" : new Date(d + "T12:00:00Z").toLocaleDateString([], { timeZone: "UTC", weekday: "short", day: "numeric" })}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <ScrollView style={styles.times} contentContainerStyle={styles.timeGrid}>
            {times.map((t) => (
              <Pressable
                key={t.getTime()}
                onPress={() => {
                  onChange(t);
                  setOpen(false);
                }}
                style={[styles.time, value?.getTime() === t.getTime() && styles.dayOn]}
                accessibilityRole="button"
              >
                <Text style={[styles.dayText, value?.getTime() === t.getTime() && styles.dayTextOn]}>{stopTime({ timeZone: zone }, t, "12h", true)}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Button variant="outline" title="No time" onPress={() => (onChange(null), setOpen(false))} />
        </View>
      </Modal>
    </View>
  );
}

const styles = themed(() => ({
  // Same label as every other field (components/ui Field): 13 / 18 Semibold, ink.
  field: { gap: 6 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  box: { height: size.control, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.lg, backgroundColor: colors.background, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 },
  value: { flex: 1, fontSize: 15, color: colors.foreground },
  placeholder: { color: colors.offline },
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)" },
  sheet: { backgroundColor: colors.canvas, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: space.lg, gap: space.md, maxHeight: "75%" },
  days: { gap: 6 },
  day: { height: 38, paddingHorizontal: 14, borderRadius: 19, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, justifyContent: "center" },
  dayOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  dayText: { fontSize: 14, fontWeight: "600", color: colors.foreground },
  dayTextOn: { color: colors.primaryForeground },
  times: { maxHeight: 300 },
  timeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  time: { width: "48%", minHeight: 44, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" }
}));
