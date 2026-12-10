import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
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
            { value: "open", label: "Open", count: open.length, tone: "brand", meaning: "open" },
            { value: "done", label: "Done", count: doneCount, tone: "good", meaning: "done" }
          ]}
        />
        {data.loadsError && !data.loads ? <Text style={styles.note}>Can&apos;t load your loads right now. Pull down to try again.</Text> : null}

        {tab === "open" ? (
          <>
            {open.map((l) => (
              <OpenLoadCard key={l.id} load={l} current={l.id === now?.id} vehicleName={state.me.vehicle?.name ?? null} onShare={(x, action) => data.answerLoad(x.id, action)} />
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
  note: { fontSize: 13, color: colors.danger },
  group: { gap: space.sm },
  empty: { alignItems: "center", gap: space.sm, padding: space.xl },
  emptyText: { fontSize: 14, lineHeight: 20, textAlign: "center", color: colors.mutedForeground },
  tip: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md, borderRadius: radius.xl, backgroundColor: colors.muted },
  tipText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  foot: { fontSize: 13, lineHeight: 18, textAlign: "center", color: colors.mutedForeground }
}));
