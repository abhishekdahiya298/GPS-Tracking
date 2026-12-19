import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { CountSegmented } from "@/components/chips";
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
  const router = useRouter();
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

const styles = themed(() => ({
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
