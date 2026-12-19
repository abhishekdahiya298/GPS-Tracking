import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { CountSegmented } from "@/components/chips";
import { MilesSplit } from "@/components/MilesSplit";
import { driver, type DriverMilesReply } from "@/driver/api";
import { DoneLoadRow, OpenLoadCard } from "@/driver/cards";
import { useDriverData } from "@/driver/DriverData";
import { useDriverSession } from "@/driver/DriverSession";
import { currentLoad, doneByDay, uniqueLoads } from "@/driver/model";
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
  const [refreshing, setRefreshing] = useState(false);
  // Done tab: this week's loaded and empty miles on top of the history (opens My miles).
  const [week, setWeek] = useState<DriverMilesReply | null>(null);
  useEffect(() => {
    if (tab !== "done") return;
    let live = true;
    driver.miles("week").then((r) => live && setWeek(r)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [tab, refreshing]);
  if (state.status !== "signedIn") return null;
  const all = uniqueLoads(data.loads ?? []);
  const open = all.filter((l) => l.status !== "delivered");
  const me = state.me;
  const now = currentLoad(open, { vehicleId: me.vehicle?.id, companyId: me.vehicle?.company?.id ?? me.company.id });
  const groups = doneByDay(all);
  const doneCount = groups.reduce((n, g) => n + g.loads.length, 0);

  return (
    <View style={ds.screen}>
      <DriverHeader company={state.me.company.name} />
      <ScrollView
        contentContainerStyle={ds.body}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await data.refresh();
              setRefreshing(false);
            }}
          />
        }
      >
        <Text style={ds.h1} accessibilityRole="header">
          Loads
        </Text>
        <CountSegmented
          label="Show loads"
          value={tab}
          onChange={setTab}
          options={[
            // No numbers until the list has come: "Open 0" while loading reads as "no loads".
            { value: "open", label: "Open", count: data.loads ? open.length : undefined, tone: "brand", meaning: "open" },
            { value: "done", label: "Done", count: data.loads ? doneCount : undefined, tone: "good", meaning: "done" }
          ]}
        />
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
            {week ? <WeekMiles data={week} /> : null}
            {groups.map((g) => (
              <View key={g.title} style={styles.group}>
                <Text style={ds.h2} accessibilityRole="header">{g.title}</Text>
                {g.loads.map((l) => (
                  <DoneLoadRow key={l.id} load={l} />
                ))}
              </View>
            ))}
            {data.loads && doneCount === 0 ? (
              <View style={styles.empty}>
                <Ionicons name="checkmark-done-outline" size={28} color={colors.mutedForeground} />
                <Text style={styles.emptyText}>Nothing delivered in the last 7 days.</Text>
              </View>
            ) : null}
            <Text style={styles.foot}>Loads you finished in the last 7 days. Older ones are in My reports.</Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** This week's miles: loaded vs empty, and a way into My miles (every trip, with the office's changes). */
function WeekMiles({ data }: { data: DriverMilesReply }) {
  const metric = data.unitSystem === "metric";
  const unit = metric ? "km" : "mi";
  const conv = (m: number) => Math.round(metric ? m / 1000 : m / 1609.344);
  const loaded = data.totals?.loaded ?? conv(data.miles.loadedM);
  const empty = data.totals?.empty ?? conv(data.miles.emptyM);
  return (
    <Pressable onPress={() => router.push("/driver/miles")} style={({ pressed }) => [styles.week, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityHint="Opens My miles">
      <View style={styles.weekHead}>
        <Text style={styles.weekTitle}>This week · {(loaded + empty).toLocaleString()} {unit}</Text>
        <View style={styles.weekLink}>
          <Text style={styles.weekLinkText}>My miles</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.primary} />
        </View>
      </View>
      <MilesSplit loaded={loaded} empty={empty} unit={unit} />
    </Pressable>
  );
}

const styles = themed(() => ({
  week: { gap: space.sm, padding: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  weekHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  weekTitle: { flexShrink: 1, fontSize: 15, fontWeight: "700", color: colors.foreground },
  weekLink: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44 },
  weekLinkText: { fontSize: 14, fontWeight: "700", color: colors.primary },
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
