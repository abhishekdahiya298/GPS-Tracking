import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { legsByDay } from "@rio-gps/core/driver-miles";
import { MilesSplit } from "@/components/MilesSplit";
import { driver, type DriverMilesLeg, type DriverMilesReply, type MilesRange } from "@/driver/api";
import { driverStyles as ds } from "@/driver/parts";
import { colors, space, themed } from "@/theme";

const RANGES: { value: MilesRange; label: string }[] = [
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "last_month", label: "Last month" }
];

/**
 * My miles (owner, 2026-12-17): every trip the driver is paid for, loaded and empty, by map
 * distance. When the office changes or removes a trip, the driver sees it here with the reason,
 * so there is nothing hidden. A closed (paid) period says so.
 */
export default function MyMiles() {
  const insets = useSafeAreaInsets();
  const [range, setRange] = useState<MilesRange>("week");
  const [data, setData] = useState<DriverMilesReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await driver.miles(range));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load your miles.");
    }
  }, [range]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const metric = data?.unitSystem === "metric";
  const unit = metric ? "km" : "mi";
  const v = (m: number) => Math.round(metric ? m / 1000 : m / 1609.344).toLocaleString();
  const t = data?.totals ?? (data ? { loaded: Math.round(metric ? data.miles.loadedM / 1000 : data.miles.loadedM / 1609.344), empty: Math.round(metric ? data.miles.emptyM / 1000 : data.miles.emptyM / 1609.344), total: 0, loads: data.miles.loads } : null);
  const total = t ? (t.total || t.loaded + t.empty) : 0;
  const changed = data?.miles.legs.filter((l) => l.change) ?? [];

  return (
    <ScrollView
      style={ds.screen}
      contentContainerStyle={[ds.body, { paddingTop: space.lg, paddingBottom: insets.bottom + space.xl }]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }
    >
      <View style={styles.seg} accessibilityRole="tablist">
        {RANGES.map((r) => (
          <Pressable key={r.value} onPress={() => setRange(r.value)} style={[styles.segBtn, range === r.value && styles.segOn]} accessibilityRole="tab" accessibilityState={{ selected: range === r.value }}>
            <Text style={[styles.segText, range === r.value && styles.segTextOn]}>{r.label}</Text>
          </Pressable>
        ))}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!data && !error ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} /> : null}

      {data && t ? (
        <>
          <View style={styles.hero}>
            <Text style={styles.heroLabel}>{range === "week" ? "THIS WEEK" : range === "month" ? "THIS MONTH" : "LAST MONTH"}</Text>
            <Text style={styles.heroValue}>
              {total.toLocaleString()} {unit}
            </Text>
            <Text style={styles.heroSub}>
              {t.loads} {t.loads === 1 ? "load" : "loads"}
            </Text>
            <MilesSplit loaded={t.loaded} empty={t.empty} unit={unit} onDark />
          </View>

          {data.closed ? (
            <View style={[styles.note, styles.noteGood]}>
              <Ionicons name="lock-closed" size={16} color={colors.success} />
              <Text style={styles.noteText}>
                Closed by the office on {new Date(data.closed.at).toLocaleDateString([], { month: "short", day: "numeric" })}
                {data.closed.note ? ` · ${data.closed.note}` : ""}. These miles are final.
              </Text>
            </View>
          ) : null}
          {changed.length > 0 ? (
            <View style={[styles.note, styles.noteWarn]}>
              <Ionicons name="create-outline" size={16} color={colors.warning} />
              <Text style={styles.noteText}>
                The office changed {changed.length} trip{changed.length === 1 ? "" : "s"}. The reason is under each one.
              </Text>
            </View>
          ) : null}

          {data.miles.legs.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.sub}>No loads in this period yet.</Text>
            </View>
          ) : null}
          {/* By day, newest first; inside a day in driving order: a load, then the empty drive to the next pickup. */}
          {legsByDay(data.miles.legs, (iso) => new Date(iso).toDateString()).map((g) => (
            <View key={g.day} style={styles.day}>
              <Text style={styles.dayTitle} accessibilityRole="header">
                {new Date(g.legs[0]!.at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}
              </Text>
              {g.legs.map((l, i) => (l.kind === "loaded" ? <Leg key={`${l.reference}-l-${i}`} l={l} unit={unit} v={v} /> : <EmptyLeg key={`${l.reference}-e-${i}`} l={l} unit={unit} v={v} />))}
            </View>
          ))}
          <Text style={styles.fine}>
            Loaded miles are each load from pickup to delivery through every stop. Empty miles are from one delivery to your next pickup. Map distance, not GPS{data.miles.estimated ? "; “about” is an estimate" : ""}.
          </Text>
        </>
      ) : null}
    </ScrollView>
  );
}

/** An empty drive between loads: a dashed amber step, lighter than a load card. */
function EmptyLeg({ l, unit, v }: { l: DriverMilesLeg; unit: string; v: (m: number) => string }) {
  const map = l.mapMeters ?? l.meters;
  return (
    <View style={styles.emptyLeg} accessibilityLabel={`Empty drive to ${l.reference}, ${l.removed ? 0 : v(l.meters)} ${unit}${l.change ? `. Office: ${l.change.reason}` : ""}`}>
      <View style={styles.dash} />
      <View style={styles.emptyBody}>
        <View style={styles.legRow}>
          <Ionicons name="return-down-forward" size={16} color={colors.warning} />
          <View style={styles.flex}>
            <Text style={[styles.emptyTitle, l.removed && styles.struck]} numberOfLines={2}>
              Empty to {l.reference}
            </Text>
            {l.from || l.to ? (
              <Text style={styles.legPlace} numberOfLines={2}>
                {l.from ?? "—"} → {l.to ?? "—"}
              </Text>
            ) : null}
          </View>
          <View style={styles.right}>
            <Text style={[styles.emptyValue, l.change && { color: colors.warning }]}>
              {l.removed ? "0" : v(l.meters)} {unit}
            </Text>
            {l.change || l.estimated ? (
              <Text style={[styles.legMap, l.change && styles.struck]}>
                {l.estimated ? "about " : "map "}
                {v(map)}
              </Text>
            ) : null}
          </View>
        </View>
        {l.change ? <Why l={l} /> : null}
      </View>
    </View>
  );
}

function Why({ l }: { l: DriverMilesLeg }) {
  if (!l.change) return null;
  return (
    <View style={styles.why}>
      <Ionicons name="information-circle" size={15} color={colors.warning} />
      <Text style={styles.whyText}>
        <Text style={styles.bold}>{l.change.action === "remove" ? "Removed by the office" : "Changed by the office"}</Text>
        {` · ${new Date(l.change.at).toLocaleDateString([], { month: "short", day: "numeric" })}\n${l.change.reason}`}
      </Text>
    </View>
  );
}

function Leg({ l, unit, v }: { l: DriverMilesLeg; unit: string; v: (m: number) => string }) {
  const map = l.mapMeters ?? l.meters;
  const loaded = l.kind === "loaded";
  return (
    <View style={styles.leg} accessibilityLabel={`${loaded ? `Load ${l.reference}` : `Empty to ${l.reference}`}, ${l.removed ? 0 : v(l.meters)} ${unit}${l.change ? `. Office: ${l.change.reason}` : ""}`}>
      <View style={styles.legRow}>
        <View style={[styles.kind, { backgroundColor: loaded ? colors.successSoft : colors.warningSoft }]}>
          <Text style={[styles.kindText, { color: loaded ? colors.success : colors.warning }]}>{loaded ? "Loaded" : "Empty"}</Text>
        </View>
        <View style={styles.flex}>
          <Text style={[styles.legTitle, l.removed && styles.struck]} numberOfLines={2}>
            {loaded ? `Load ${l.reference}` : `${l.fromReference ?? "Last load"} → ${l.reference}`}
          </Text>
          {l.from || l.to ? (
            <Text style={styles.legPlace} numberOfLines={2}>
              {l.from ?? "—"} → {l.to ?? "—"}
              {loaded && (l.stops ?? 0) > 0 ? ` · ${l.stops} ${l.stops === 1 ? "stop" : "stops"} between` : ""}
            </Text>
          ) : null}
          {l.locked ? <Text style={styles.legSub}>Closed</Text> : null}
        </View>
        <View style={styles.right}>
          <Text style={[styles.legValue, l.change && { color: colors.warning }]}>
            {l.removed ? "0" : v(l.meters)} {unit}
          </Text>
          {l.change || l.estimated ? (
            <Text style={[styles.legMap, l.change && styles.struck]}>
              {l.estimated ? "about " : "map "}
              {v(map)}
            </Text>
          ) : null}
        </View>
      </View>
      {l.change ? <Why l={l} /> : null}
    </View>
  );
}

const styles = themed(() => ({
  seg: { flexDirection: "row", padding: 4, borderRadius: 14, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  segBtn: { flex: 1, height: 38, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.primary },
  segText: { fontSize: 14, fontWeight: "600", color: colors.foreground },
  segTextOn: { color: "#ffffff" },
  hero: { gap: space.sm, padding: 16, borderRadius: 20, backgroundColor: "#13286b" },
  heroLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 0.6, color: "rgba(255,255,255,0.75)" },
  heroValue: { fontSize: 38, fontWeight: "800", color: "#ffffff", letterSpacing: -0.8 },
  note: { flexDirection: "row", gap: 8, alignItems: "flex-start", padding: 12, borderRadius: 14, borderWidth: 1 },
  noteGood: { backgroundColor: colors.successSoft, borderColor: colors.border },
  noteWarn: { backgroundColor: colors.warningSoft, borderColor: colors.border },
  noteText: { flex: 1, fontSize: 13.5, lineHeight: 19, color: colors.foreground },
  card: { gap: 2, padding: 14, borderRadius: 16, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.foreground, marginBottom: 4 },
  leg: { gap: 6, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, borderLeftWidth: 4, borderLeftColor: colors.success, backgroundColor: colors.background },
  day: { gap: 6 },
  dayTitle: { fontSize: 13, fontWeight: "700", letterSpacing: 0.3, color: colors.mutedForeground, marginTop: 4 },
  emptyLeg: { flexDirection: "row", gap: 10, paddingLeft: 10 },
  dash: { width: 0, borderLeftWidth: 2, borderStyle: "dashed", borderColor: colors.warning, marginVertical: 2 },
  emptyBody: { flex: 1, gap: 6, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 12, backgroundColor: colors.warningSoft },
  emptyTitle: { fontSize: 13.5, fontWeight: "600", color: colors.foreground },
  emptyValue: { fontSize: 14, fontWeight: "800", color: colors.warning, fontVariant: ["tabular-nums"] },
  heroSub: { fontSize: 13, color: "rgba(255,255,255,0.8)", marginTop: -4 },
  legRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  kind: { width: 62, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  kindText: { fontSize: 11, fontWeight: "800" },
  flex: { flex: 1, minWidth: 0 },
  legTitle: { fontSize: 14, fontWeight: "600", color: colors.foreground },
  legSub: { fontSize: 12, color: colors.mutedForeground },
  legPlace: { fontSize: 12.5, color: colors.foreground, opacity: 0.85 },
  right: { alignItems: "flex-end" },
  legValue: { fontSize: 15, fontWeight: "800", color: colors.foreground, fontVariant: ["tabular-nums"] },
  legMap: { fontSize: 11.5, color: colors.mutedForeground, fontVariant: ["tabular-nums"] },
  struck: { textDecorationLine: "line-through", color: colors.mutedForeground },
  why: { flexDirection: "row", gap: 6, alignItems: "flex-start", padding: 8, borderRadius: 10, backgroundColor: colors.warningSoft },
  whyText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.foreground },
  bold: { fontWeight: "700" },
  sub: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  error: { fontSize: 14, color: colors.danger },
  fine: { fontSize: 12.5, lineHeight: 17, color: colors.mutedForeground, textAlign: "center" }
}));
