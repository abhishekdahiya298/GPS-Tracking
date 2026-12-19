import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { CountSegmented } from "@/components/chips";
import { DoneLoadRow, OpenLoadCard } from "@/driver/cards";
import { useDriverData } from "@/driver/DriverData";
import { useDriverSession } from "@/driver/DriverSession";
import { currentLoad, DONE_WHEN, doneByDay, filterDone, uniqueLoads, type DoneWhen, type DriverLoad } from "@/driver/model";
import { driver } from "@/driver/api";
import { DriverHeader, driverStyles as ds } from "@/driver/parts";
import { colors, radius, space, themed } from "@/theme";

/**
 * Loads (D9): Open (blue) and Done (green) with counts. Open loads are compact cards with
 * progress, the next stop and chips; loads from outside companies say who sees the driver and can
 * be stopped. Done lists the last 7 days by day. Tap a load for its details (D5B).
 */
export default function Loads() {
  const { state } = useDriverSession();
  const data = useDriverData();
  const [tab, setTab] = useState<"open" | "done">("open");
  // My reports › "See all my loads" opens Done.
  const params = useLocalSearchParams<{ tab?: string }>();
  useEffect(() => {
    if (params.tab === "done" || params.tab === "open") setTab(params.tab);
  }, [params.tab]);
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();
  // Done: every delivered load, 30 at a time as the list scrolls (owner, 2026-12-20), with filters.
  const [doneWhen, setDoneWhen] = useState<DoneWhen>("all");
  const [doneSearch, setDoneSearch] = useState("");
  const [past, setPast] = useState<{ loads: DriverLoad[]; more: boolean; busy: boolean; failed: boolean }>({ loads: [], more: true, busy: false, failed: false });
  const loadedPast = useRef(0);
  const morePast = useCallback(async (reset = false) => {
    const offset = reset ? 0 : loadedPast.current;
    setPast((p) => ({ ...p, busy: true, failed: false }));
    try {
      const page = await driver.doneLoads(DONE_PAGE, offset);
      setPast((p) => {
        const base = reset ? [] : p.loads;
        const ids = new Set(base.map((l) => l.id));
        const loads = [...base, ...page.loads.filter((l) => !ids.has(l.id))];
        loadedPast.current = loads.length;
        return { loads, more: page.more, busy: false, failed: false };
      });
    } catch {
      setPast((p) => ({ ...p, busy: false, failed: true }));
    }
  }, []);
  useEffect(() => {
    if (tab === "done" && past.loads.length === 0 && past.more && !past.busy && !past.failed) void morePast(true);
  }, [tab, past, morePast]);
  const doneList = useMemo(() => filterDone([...past.loads, ...(data.loads ?? [])], doneWhen, doneSearch), [past.loads, data.loads, doneWhen, doneSearch]);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (tab !== "done" || !past.more || past.busy || past.failed) return;
    const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
    if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 600) void morePast();
  };
  if (state.status !== "signedIn") return null;
  const all = uniqueLoads(data.loads ?? []);
  const open = all.filter((l) => l.status !== "delivered");
  const me = state.me;
  const now = currentLoad(open, { vehicleId: me.vehicle?.id, companyId: me.vehicle?.company?.id ?? me.company.id });
  const groups = doneByDay(doneList);
  const doneCount = doneList.length;

  return (
    <View style={ds.screen}>
      <DriverHeader company={state.me.company.name} />
      {/* Fixed while the list scrolls (owner, 2026-12-20): title, Open | Done and Done's filters. */}
      <View style={styles.top}>
        {/* My miles next to the loads they come from (owner, 2026-12-19), not only under Account. */}
          <View style={styles.titleRow}>
            <Text style={[ds.h1, styles.flex]} accessibilityRole="header">
              Loads
            </Text>
            <Pressable
              onPress={() => router.push("/driver/miles")}
              style={({ pressed }) => [styles.milesBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="My miles"
              accessibilityHint="Your loaded and empty miles by week or month"
            >
              <Ionicons name="speedometer-outline" size={18} color={colors.primary} />
              <Text style={styles.milesText}>My miles</Text>
              <Ionicons name="chevron-forward" size={14} color={colors.primary} />
            </Pressable>
          </View>
          <CountSegmented
            label="Show loads"
            value={tab}
            onChange={setTab}
            options={[
              // No numbers until the list has come: "Open 0" while loading reads as "no loads".
              { value: "open", label: "Open", count: data.loads ? open.length : undefined, tone: "brand", meaning: "open" },
              { value: "done", label: "Done", count: tab === "done" && !past.more ? doneCount : undefined, tone: "good", meaning: "done" }
            ]}
          />
          {tab === "done" ? (
            <>
            <View style={styles.search}>
                <Ionicons name="search" size={18} color={colors.mutedForeground} />
                <TextInput value={doneSearch} onChangeText={setDoneSearch} placeholder="Load #, city or company" placeholderTextColor={colors.mutedForeground} style={styles.searchInput} accessibilityLabel="Search your finished loads" returnKeyType="search" clearButtonMode="while-editing" autoCorrect={false} />
              </View>
              <View style={styles.whenRow} accessibilityRole="radiogroup" accessibilityLabel="When">
                {DONE_WHEN.map((w) => (
                  <Pressable key={w.value} onPress={() => setDoneWhen(w.value)} style={[styles.whenPill, doneWhen === w.value && styles.whenOn]} accessibilityRole="radio" accessibilityState={{ selected: doneWhen === w.value }}>
                    <Text style={[styles.whenText, doneWhen === w.value && styles.whenTextOn]}>{w.label}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
      </View>
      <ScrollView
        contentContainerStyle={ds.body}
        onScroll={onScroll}
        scrollEventThrottle={200}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await Promise.all([data.refresh(), tab === "done" ? morePast(true) : Promise.resolve()]);
              setRefreshing(false);
            }}
          />
        }
      >
        {data.loadsError && !data.loads ? (
          <View style={styles.errorBox} accessibilityLiveRegion="polite">
            <Text style={styles.note}>Can&apos;t load your loads right now. Check your connection.</Text>
            <Pressable onPress={() => void data.refresh()} style={({ pressed }) => [styles.retry, pressed && { opacity: 0.75 }]} accessibilityRole="button" accessibilityLabel="Try loading your loads again">
              <Ionicons name="refresh" size={18} color={colors.primary} />
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : !data.loads ? (
          <View style={styles.empty} accessibilityLabel="Loading your loads">
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : null}

        {tab === "open" ? (
          <>
            {open.map((l) => (
              <OpenLoadCard key={l.id} load={l} current={l.id === now?.id} myVehicle={state.me.vehicle ?? null} onShare={(x, action) => data.answerLoad(x.id, action)} />
            ))}
            {data.loads && open.length === 0 ? (
              <View style={styles.empty}>
                <Ionicons name="cube-outline" size={28} color={colors.mutedForeground} />
                <Text style={styles.emptyText}>No open loads. You&apos;re still on the map; new loads show here with a notification.</Text>
              </View>
            ) : null}
            <View style={styles.tip}>
              <Ionicons name="checkmark-circle-outline" size={18} color={colors.mutedForeground} />
              <Text style={styles.tipText}>Arrived and left are marked for you at each stop from your location.</Text>
            </View>
          </>
        ) : (
          <>
            {groups.map((g) => (
              <View key={g.title} style={styles.group}>
                <Text style={ds.h2} accessibilityRole="header">{g.title}</Text>
                {g.loads.map((l) => (
                  <DoneLoadRow key={l.id} load={l} />
                ))}
              </View>
            ))}
            {!past.busy && !past.more && doneCount === 0 ? (
              <View style={styles.empty}>
                <Ionicons name="checkmark-done-outline" size={28} color={colors.mutedForeground} />
                <Text style={styles.emptyText}>{doneSearch ? "Nothing matches." : doneWhen === "all" ? "No delivered loads yet." : "Nothing delivered in this time."}</Text>
              </View>
            ) : null}
            {past.busy ? <ActivityIndicator style={styles.more} color={colors.primary} /> : null}
            {past.failed ? (
              <Pressable onPress={() => void morePast(past.loads.length === 0)} style={styles.retry} accessibilityRole="button" accessibilityLabel="Load more loads again">
                <Ionicons name="refresh" size={18} color={colors.primary} />
                <Text style={styles.retryText}>Couldn&apos;t load more. Try again</Text>
              </Pressable>
            ) : null}
            {!past.more && doneCount > 0 ? <Text style={styles.foot}>{`That's all · ${doneCount} ${doneCount === 1 ? "load" : "loads"}`}</Text> : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** Delivered loads per page on the Done tab. */
const DONE_PAGE = 30;

const styles = themed(() => ({
  top: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm, gap: space.md },
  search: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, borderRadius: 10, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  searchInput: { flex: 1, fontSize: 16, color: colors.foreground, paddingVertical: 8 },
  whenRow: { flexDirection: "row", gap: space.sm },
  whenPill: { minHeight: 36, paddingHorizontal: space.md + 2, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, justifyContent: "center" },
  whenOn: { backgroundColor: colors.success, borderColor: colors.success },
  whenText: { fontSize: 14, fontWeight: "600", color: colors.foreground },
  whenTextOn: { color: "#ffffff" },
  more: { paddingVertical: space.lg },
  titleRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  flex: { flex: 1 },
  milesBtn: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.md, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  milesText: { fontSize: 14, fontWeight: "700", color: colors.primary },
  pressed: { opacity: 0.7 },
  note: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.danger },
  errorBox: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  retry: { minHeight: 44, minWidth: 44, paddingHorizontal: space.md, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
  retryText: { fontSize: 14, fontWeight: "700", color: colors.primary },
  group: { gap: space.sm },
  empty: { alignItems: "center", gap: space.sm, padding: space.xl },
  emptyText: { fontSize: 14, lineHeight: 20, textAlign: "center", color: colors.mutedForeground },
  tip: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md, borderRadius: radius.xl, backgroundColor: colors.muted },
  tipText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  foot: { fontSize: 13, lineHeight: 18, textAlign: "center", color: colors.mutedForeground }
}));
