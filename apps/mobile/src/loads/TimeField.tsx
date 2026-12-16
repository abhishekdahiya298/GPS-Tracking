/**
 * An optional time for a stop (pickup time, appointment, FCFS opens/closes): a field that opens a
 * sheet with the month calendar (any month, not just this week), then a time every 30 minutes on
 * the chosen day. Days and times are the stop's own time zone (the company's before an address
 * is chosen), never the phone's. No native picker needed.
 */
import { Ionicons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Keyboard, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { stopHour, stopSlots, stopTime, stopZone } from "@rio-gps/core/stop-time";
import { addDays, toWallTime, zoneAbbr } from "@rio-gps/core/timezones";
import { MonthCalendar } from "../calendar/MonthCalendar";
import { firstSlotIndex, relativeDayText } from "../calendar/model";
import { Button } from "../components/ui";
import { useCompanyTimeZone } from "../fleet/FleetProvider";
import { haptic } from "../haptics";
import { colors, radius, size, space, themed, type } from "../theme";

/** A time row is 44 tall with a 6 gap, two to a row. */
const ROW = 50;

export function TimeField({ label, a11yLabel = label, value, onChange, place }: { label: string; /** What a screen reader says ("Pickup 2 appointment"). */ a11yLabel?: string; value: Date | null; onChange: (d: Date | null) => void; place: { latitude: number; longitude: number } | null }) {
  // Before an address is chosen: the company's time zone (not the phone's), like the website.
  const companyZone = useCompanyTimeZone();
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const zone = stopZone(place, companyZone || Intl.DateTimeFormat().resolvedOptions().timeZone);
  const today = toWallTime(Date.now(), zone).slice(0, 10);
  const [day, setDay] = useState(today);
  const [step, setStep] = useState<"day" | "time">("day");
  // A load can be written up after the fact or booked far ahead: a year back, two years on.
  const min = addDays(today, -365);
  const max = addDays(today, 730);
  const times = useMemo(() => stopSlots(day, zone), [day, zone]);
  const first = useMemo(() => firstSlotIndex(times.map((t) => t.getTime()), value?.getTime() ?? null, Date.now(), day === today), [times, value, day, today, open]);
  const fmt = (d: Date) => stopTime({ timeZone: zone }, d);
  const title = label + " · " + zoneAbbr(zone, value ?? Date.now());
  function show() {
    Keyboard.dismiss();
    // With a time already set, open on its day's times (the day is one tap away); else the calendar.
    setDay(value ? toWallTime(value, zone).slice(0, 10) : today);
    setStep(value ? "time" : "day");
    setOpen(true);
  }
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{title}</Text>
      <Pressable onPress={show} style={styles.box} accessibilityRole="button" accessibilityLabel={`${a11yLabel}: ${value ? fmt(value) : "not set"}`}>
        <Ionicons name="time-outline" size={18} color={colors.mutedForeground} />
        <Text style={[styles.value, !value && styles.placeholder]} numberOfLines={1}>{value ? fmt(value) : "Optional"}</Text>
        {value ? (
          <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Clear ${a11yLabel.toLowerCase()}`}>
            <Ionicons name="close-circle" size={18} color={colors.mutedForeground} />
          </Pressable>
        ) : null}
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.scrim} onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]} accessibilityViewIsModal>
          <View style={styles.grab} />
          <View style={styles.head}>
            <Text style={[type.title, styles.flex]} accessibilityRole="header" numberOfLines={1}>{title}</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={8} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.mutedForeground} />
            </Pressable>
          </View>
          {step === "day" ? (
            <>
              <Text style={type.small}>Choose the day, then the time.</Text>
              {open ? (
                <MonthCalendar
                  value={day}
                  today={today}
                  min={min}
                  max={max}
                  onPick={(d) => {
                    setDay(d);
                    setStep("time");
                  }}
                />
              ) : null}
            </>
          ) : (
            <>
              <Pressable
                onPress={() => {
                  haptic.tap();
                  setStep("day");
                }}
                style={({ pressed }) => [styles.dayRow, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`Day: ${relativeDayText(day, today)}. Change the day`}
              >
                <Ionicons name="calendar-outline" size={18} color={colors.primary} />
                <Text style={styles.dayRowText} numberOfLines={1}>{relativeDayText(day, today)}</Text>
                <Text style={styles.change}>Change day</Text>
              </Pressable>
              <ScrollView key={day} style={styles.times} contentContainerStyle={styles.timeGrid} contentOffset={{ x: 0, y: Math.floor(first / 2) * ROW }}>
                {times.map((t) => {
                  const on = value?.getTime() === t.getTime();
                  return (
                    <Pressable
                      key={t.getTime()}
                      onPress={() => {
                        haptic.tap();
                        onChange(t);
                        setOpen(false);
                      }}
                      style={[styles.time, on && styles.timeOn]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                    >
                      <Text style={[styles.timeText, on && styles.timeTextOn]}>{stopHour({ timeZone: zone }, t)}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </>
          )}
          <Button variant="outline" title="No time" onPress={() => (onChange(null), setOpen(false))} />
        </View>
      </Modal>
    </View>
  );
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  // Same label as every other field (components/ui Field): 13 / 18 Semibold, ink.
  field: { gap: 6 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  box: { height: size.control, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.lg, backgroundColor: colors.background, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 },
  value: { flex: 1, fontSize: 15, color: colors.foreground },
  placeholder: { color: colors.offline },
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)" },
  sheet: { backgroundColor: colors.canvas, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
  grab: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: -10 },
  pressed: { opacity: 0.7 },
  dayRow: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  dayRowText: { flex: 1, fontSize: 15, fontWeight: "700", color: colors.foreground },
  change: { fontSize: 13, fontWeight: "600", color: colors.primary },
  times: { height: 5 * ROW + 44, flexGrow: 0 },
  timeGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 6 },
  time: { width: "48.5%", height: 44, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" },
  timeOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  timeText: { fontSize: 14, fontWeight: "600", color: colors.foreground },
  timeTextOn: { color: colors.primaryForeground }
}));
