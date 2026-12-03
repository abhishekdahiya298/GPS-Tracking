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

const fmt = (d: Date) => d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

export function TimeField({ label, value, onChange }: { label: string; value: Date | null; onChange: (d: Date | null) => void }) {
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const days = useMemo(() => {
    const out: Date[] = [];
    const t = new Date();
    t.setHours(0, 0, 0, 0);
    for (let i = 0; i < 7; i++) out.push(new Date(t.getTime() + i * 86_400_000));
    return out;
  }, []);
  const [day, setDay] = useState(0);
  // Today starts at the next half hour: no times that have already passed.
  const times = useMemo(() => {
    const all = Array.from({ length: 48 }, (_, i) => new Date(days[day]!.getTime() + i * 30 * 60_000));
    return day === 0 ? all.filter((t) => t.getTime() > Date.now()) : all;
  }, [days, day, open]);

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable onPress={() => setOpen(true)} style={styles.box} accessibilityRole="button" accessibilityLabel={`${label}: ${value ? fmt(value) : "not set"}`}>
        <Ionicons name="time-outline" size={18} color={colors.mutedForeground} />
        <Text style={[styles.value, !value && styles.placeholder]} numberOfLines={1}>{value ? fmt(value) : "Optional"}</Text>
        {value ? (
          <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Clear ${label.toLowerCase()}`}>
            <Ionicons name="close-circle" size={18} color={colors.mutedForeground} />
          </Pressable>
        ) : null}
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.scrim} onPress={() => setOpen(false)} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]}>
          <Text style={type.title}>{label}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
            {days.map((d, i) => (
              <Pressable key={i} onPress={() => setDay(i)} style={[styles.day, i === day && styles.dayOn]} accessibilityRole="button" accessibilityState={{ selected: i === day }}>
                <Text style={[styles.dayText, i === day && styles.dayTextOn]}>{i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString([], { weekday: "short", day: "numeric" })}</Text>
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
                <Text style={[styles.dayText, value?.getTime() === t.getTime() && styles.dayTextOn]}>{t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</Text>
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
  field: { gap: 5, flex: 1 },
  label: { fontSize: 12, fontWeight: "700", color: colors.mutedForeground },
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
  time: { width: "23%", height: 40, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" }
}));
