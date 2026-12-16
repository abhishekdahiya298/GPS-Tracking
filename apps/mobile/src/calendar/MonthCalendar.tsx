/**
 * The app's one calendar: a month at a time, with arrows to any month (and a year at a time),
 * so a date is never limited to the next few days. Used by DateField (expiry, service date),
 * the appointment TimeField and Trip history. Maths in ./model.
 */
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { haptic } from "../haptics";
import { colors, themed } from "../theme";
import { dayAllowed, daySpoken, monthGrid, monthMoves, monthTitle, openingMonth, WEEKDAYS, type DayLimits } from "./model";

type IconName = keyof typeof Ionicons.glyphMap;

export function MonthCalendar({ value, today, min, max, onPick }: { /** The chosen day (YYYY-MM-DD), if any. */ value: string | null; /** Today in the company's (or the stop's) time zone. */ today: string; onPick: (day: string) => void } & DayLimits) {
  const limits = { min, max };
  const [month, setMonth] = useState(() => openingMonth(value, today, limits));
  const moves = monthMoves(month, limits);
  const arrow = (to: string | null, icon: IconName, label: string) => (
    <Pressable
      onPress={() => {
        if (!to) return;
        haptic.tap();
        setMonth(to);
      }}
      disabled={!to}
      hitSlop={4}
      style={({ pressed }) => [styles.arrow, !to && styles.dim, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !to }}
    >
      <Ionicons name={icon} size={20} color={colors.foreground} />
    </Pressable>
  );
  return (
    <View>
      <View style={styles.head}>
        {arrow(moves.prevYear, "play-back", "Previous year")}
        {arrow(moves.prev, "chevron-back", "Previous month")}
        <Text style={styles.month} accessibilityRole="header" accessibilityLiveRegion="polite">{monthTitle(month)}</Text>
        {arrow(moves.next, "chevron-forward", "Next month")}
        {arrow(moves.nextYear, "play-forward", "Next year")}
      </View>
      <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {WEEKDAYS.map((d) => (
          <Text key={d} style={styles.weekday}>{d}</Text>
        ))}
      </View>
      {monthGrid(month).map((week, w) => (
        <View key={w} style={styles.week}>
          {week.map((day, c) => {
            if (!day) return <View key={c} style={styles.cell} />;
            const on = day === value;
            const off = !dayAllowed(day, limits);
            const isToday = day === today;
            return (
              <Pressable
                key={c}
                onPress={() => {
                  haptic.tap();
                  onPick(day);
                }}
                disabled={off}
                style={styles.cell}
                accessibilityRole="button"
                accessibilityLabel={`${daySpoken(day)}${isToday ? ", today" : ""}`}
                accessibilityState={{ selected: on, disabled: off }}
              >
                {({ pressed }) => (
                  <View style={[styles.day, isToday && styles.dayToday, on && styles.dayOn, pressed && styles.pressed]}>
                    <Text style={[styles.dayText, isToday && styles.dayTextToday, off && styles.dayTextOff, on && styles.dayTextOn]}>{Number(day.slice(8))}</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = themed(() => ({
  head: { flexDirection: "row", alignItems: "center", gap: 2, marginBottom: 4 },
  month: { flex: 1, textAlign: "center", fontSize: 16, lineHeight: 22, fontWeight: "700", color: colors.foreground },
  arrow: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  dim: { opacity: 0.25 },
  pressed: { opacity: 0.6 },
  week: { flexDirection: "row" },
  weekday: { flex: 1, textAlign: "center", fontSize: 12, lineHeight: 20, fontWeight: "600", color: colors.mutedForeground },
  cell: { flex: 1, height: 42, alignItems: "center", justifyContent: "center" },
  day: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "transparent" },
  dayToday: { borderColor: colors.primary },
  dayOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  dayText: { fontSize: 15, fontWeight: "500", color: colors.foreground, fontVariant: ["tabular-nums"] },
  dayTextToday: { fontWeight: "700", color: colors.primary },
  dayTextOff: { color: colors.offline, opacity: 0.45, fontWeight: "400" },
  dayTextOn: { color: colors.primaryForeground, fontWeight: "700" }
}));
