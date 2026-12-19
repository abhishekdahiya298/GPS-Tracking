import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { driver, type DriverMilesReply, type DriverStats, type StatsRange } from "@/driver/api";
import { ago, hoursMinutes } from "@/driver/model";
import { driverStyles as ds } from "@/driver/parts";
import { colors, space, themed } from "@/theme";

const RANGES: { value: StatsRange; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "7 days" },
  { value: "month", label: "30 days" }
];
const KM_PER_MI = 1.609344;

/** R9: how much the driver drove (today, week, month), split by company. */
export default function DriverReports() {
  const insets = useSafeAreaInsets();
  const [range, setRange] = useState<StatsRange>("today");
  const [stats, setStats] = useState<DriverStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // The company's units (rule 9); the driver can flip them by tapping the distance. Until the
  // first answer (and on older servers, which don't say), miles.
  const [choice, setChoice] = useState<boolean | null>(null);
  const miles = choice ?? (stats?.units ? stats.units === "imperial" : true);
  const setMiles = (f: (m: boolean) => boolean) => setChoice(f(miles));

  // Load miles (map distance): this week for Today / 7 days, this month for 30 days.
  const [loadMiles, setLoadMiles] = useState<DriverMilesReply | null>(null);
  const milesRange = range === "month" ? "month" : "week";

  const load = useCallback(async () => {
    driver
      .miles(milesRange)
      .then(setLoadMiles)
      .catch(() => setLoadMiles(null));
    try {
      setStats(await driver.stats(range));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load your reports.");
    }
  }, [range, milesRange]);
  useEffect(() => {
    setStats(null);
    void load();
  }, [load]);

  const dist = (km: number) => (miles ? `${(km / KM_PER_MI).toFixed(km / KM_PER_MI >= 100 ? 0 : 1)} mi` : `${km.toFixed(km >= 100 ? 0 : 1)} km`);
  const peak = stats ? Math.max(1, ...stats.days.map((d) => d.distanceKm)) : 1;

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
          <Pressable key={r.value} onPress={() => setRange(r.value)} hitSlop={{ top: 3, bottom: 3 }} style={[styles.segBtn, range === r.value && styles.segOn]} accessibilityRole="tab" accessibilityState={{ selected: range === r.value }}>
            <Text style={[styles.segText, range === r.value && styles.segTextOn]}>{r.label}</Text>
          </Pressable>
        ))}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!stats && !error ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} /> : null}

      {stats ? (
        <>
          <View style={styles.hero}>
            <Text style={styles.heroLabel}>{range === "today" ? "DROVE TODAY" : range === "week" ? "LAST 7 DAYS" : "LAST 30 DAYS"}</Text>
            <Pressable onPress={() => setMiles((m) => !m)} accessibilityRole="button" accessibilityLabel="Switch miles and kilometres">
              <Text style={styles.heroValue}>{dist(stats.totals.distanceKm)}</Text>
            </Pressable>
            <View style={styles.facts}>
              <Fact value={hoursMinutes(stats.totals.drivingMin)} label="Driving" />
              <Fact value={String(stats.totals.trips)} label={stats.totals.trips === 1 ? "Trip" : "Trips"} />
              <Fact value={hoursMinutes(stats.totals.idleMin)} label="Idling" />
            </View>
          </View>

          {/* Load-first (owner, 2026-12-20): miles on loads, then the loads themselves. */}
          {loadMiles ? <LoadMilesCard reply={loadMiles} miles={miles} /> : null}
          {loadMiles ? <LoadsCard reply={loadMiles} miles={miles} /> : null}

          {range !== "today" ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Each day</Text>
              <View style={styles.chart}>
                {stats.days.map((d) => (
                  <View key={d.day} style={styles.col} accessibilityLabel={`${d.day}: ${dist(d.distanceKm)}`}>
                    <View style={[styles.bar, { height: Math.max(2, (d.distanceKm / peak) * 110), backgroundColor: d.distanceKm ? colors.primary : colors.border }]} />
                  </View>
                ))}
              </View>
              <View style={styles.axis}>
                <Text style={styles.axisText}>{shortDay(stats.from)}</Text>
                <Text style={styles.axisText}>{shortDay(stats.to)}</Text>
              </View>
              <Text style={styles.sub}>
                Drove on {stats.totals.daysDriven} of {stats.days.length} days
                {stats.totals.maxSpeedKph ? ` · top speed ${miles ? `${Math.round(stats.totals.maxSpeedKph / KM_PER_MI)} mph` : `${stats.totals.maxSpeedKph} km/h`}` : ""}
              </Text>
            </View>
          ) : null}

          {stats.byCompany.length > 1 ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>By company</Text>
              {stats.byCompany.map((c) => (
                <View key={c.company.id} style={styles.row}>
                  <Ionicons name="business-outline" size={18} color={colors.primary} />
                  <Text style={styles.rowName} numberOfLines={1}>
                    {c.company.name}
                  </Text>
                  <Text style={styles.rowValue}>{dist(c.distanceKm)}</Text>
                  <Text style={styles.rowSub}>{hoursMinutes(c.drivingMin)}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {stats.totals.distanceKm === 0 ? <Text style={styles.sub}>No driving recorded for this period yet. Trips show here a few minutes after you drive with the app signed in.</Text> : null}
          <Text style={styles.fine}>From your phone&apos;s location while signed in. {stats.updatedAt ? `Updated ${ago(stats.updatedAt)}.` : "Updates every few minutes."}</Text>
        </>
      ) : null}
    </ScrollView>
  );
}

const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });

/** Load miles: loaded on loads, empty from one delivery to the next pickup (map distance, not GPS). */
function LoadMilesCard({ reply, miles }: { reply: DriverMilesReply; miles: boolean }) {
  const router = useRouter();
  const m = reply.miles;
  const v = (meters: number) => (miles ? `${Math.round(meters / 1609.344).toLocaleString()} mi` : `${Math.round(meters / 1000).toLocaleString()} km`);
  const loadedPct = m.totalM > 0 ? 100 - m.emptyPct : 0;
  return (
    <Pressable onPress={() => router.push("/driver/miles")} style={styles.card} accessibilityRole="button" accessibilityLabel={`Load miles: ${v(m.loadedM)} loaded, ${v(m.emptyM)} empty. Open every trip`}>
      <View style={styles.cardHead}>
        <Text style={[styles.cardTitle, styles.flexOne]}>Load miles · {reply.range === "month" ? "this month" : "this week"}</Text>
        <Text style={styles.open}>Every trip</Text>
        <Ionicons name="chevron-forward" size={16} color={colors.primary} />
      </View>
      {reply.changes ? <Text style={[styles.sub, { color: colors.warning }]}>The office changed {reply.changes} trip{reply.changes === 1 ? "" : "s"}. Tap to see why.</Text> : null}
      <View style={styles.milesRow}>
        <View style={styles.milesCell}>
          <Text style={[styles.milesValue, { color: colors.success }]}>{v(m.loadedM)}</Text>
          <Text style={styles.milesLabel}>Loaded</Text>
        </View>
        <View style={styles.milesCell}>
          <Text style={[styles.milesValue, { color: colors.warning }]}>{v(m.emptyM)}</Text>
          <Text style={styles.milesLabel}>Empty</Text>
        </View>
        <View style={styles.milesCell}>
          <Text style={styles.milesValue}>{m.loads}</Text>
          <Text style={styles.milesLabel}>{m.loads === 1 ? "Load" : "Loads"}</Text>
        </View>
      </View>
      {m.totalM > 0 ? (
        <View style={styles.split}>
          <View style={{ flex: loadedPct, backgroundColor: colors.success }} />
          <View style={{ flex: m.emptyPct, backgroundColor: colors.warning }} />
        </View>
      ) : null}
      <Text style={styles.sub}>{m.totalM > 0 ? `${m.emptyPct}% empty. Empty miles run from one delivery to your next pickup.` : "No loads in this period yet."}</Text>
    </Pressable>
  );
}

/** The loads of the period, newest first: number, route, miles and day. "See all my loads" opens Done. */
function LoadsCard({ reply, miles }: { reply: DriverMilesReply; miles: boolean }) {
  const router = useRouter();
  const legs = reply.miles.legs.filter((l) => l.kind === "loaded" && !l.removed).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const v = (meters: number) => (miles ? `${Math.round(meters / 1609.344).toLocaleString()} mi` : `${Math.round(meters / 1000).toLocaleString()} km`);
  const day = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Text style={[styles.cardTitle, styles.flexOne]}>{`Your loads · ${reply.range === "month" ? "this month" : "this week"}`}</Text>
        <Text style={styles.count}>{legs.length}</Text>
      </View>
      {legs.length === 0 ? <Text style={styles.sub}>No loads in this period yet.</Text> : null}
      {legs.slice(0, 6).map((l, i) => (
        <View key={`${l.reference}-${l.at}`} style={[styles.loadRow, i > 0 && styles.loadLine]}>
          <View style={styles.loadDot} />
          <View style={styles.flexOne}>
            <Text style={styles.loadRef} numberOfLines={1}>{l.reference}</Text>
            <Text style={styles.sub} numberOfLines={1}>{[l.from && l.to ? `${l.from} → ${l.to}` : null, day(l.at)].filter(Boolean).join(" · ")}</Text>
          </View>
          <Text style={styles.rowValue}>{v(l.meters)}</Text>
        </View>
      ))}
      <Pressable onPress={() => router.push({ pathname: "/loads", params: { tab: "done" } })} style={({ pressed }) => [styles.allBtn, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel="See all my loads">
        <Ionicons name="list-outline" size={18} color={colors.primary} />
        <Text style={styles.open}>See all my loads</Text>
        <Ionicons name="chevron-forward" size={16} color={colors.primary} />
      </Pressable>
    </View>
  );
}

function Fact({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factValue} numberOfLines={1}>
        {value}
      </Text>
      <Text style={styles.factLabel}>{label}</Text>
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
  facts: { flexDirection: "row", gap: space.sm },
  fact: { flex: 1, padding: 10, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.1)" },
  factValue: { fontSize: 15, fontWeight: "700", color: "#ffffff" },
  factLabel: { fontSize: 11.5, color: "rgba(255,255,255,0.75)" },
  card: { gap: space.sm, padding: 14, borderRadius: 16, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.foreground },
  chart: { flexDirection: "row", alignItems: "flex-end", height: 116, gap: 2 },
  col: { flex: 1, alignItems: "stretch", justifyContent: "flex-end" },
  bar: { borderRadius: 3 },
  axis: { flexDirection: "row", justifyContent: "space-between" },
  axisText: { fontSize: 11, color: colors.mutedForeground },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 6 },
  rowName: { flex: 1, fontSize: 14, fontWeight: "600", color: colors.foreground },
  rowValue: { fontSize: 14, fontWeight: "700", color: colors.foreground },
  rowSub: { fontSize: 12, color: colors.mutedForeground, minWidth: 64, textAlign: "right" },
  milesRow: { flexDirection: "row", gap: space.sm },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 4 },
  flexOne: { flex: 1, minWidth: 0 },
  count: { fontSize: 13, fontWeight: "700", color: colors.mutedForeground, fontVariant: ["tabular-nums"] },
  loadRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 8 },
  loadLine: { borderTopWidth: 1, borderTopColor: colors.border },
  loadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
  loadRef: { fontSize: 14.5, fontWeight: "700", color: colors.foreground },
  allBtn: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginTop: 4 },
  open: { fontSize: 13, fontWeight: "700", color: colors.primary },
  milesCell: { flex: 1, gap: 2 },
  milesValue: { fontSize: 20, fontWeight: "800", color: colors.foreground },
  milesLabel: { fontSize: 12, color: colors.mutedForeground },
  split: { flexDirection: "row", height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: colors.border },
  sub: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  error: { fontSize: 14, color: colors.danger },
  fine: { fontSize: 12.5, lineHeight: 17, color: colors.mutedForeground, textAlign: "center" }
}));
