import { TrialNotice } from "@/loads/TrialNotice";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, RefreshControl, ScrollView, Text, View } from "react-native";
import { Banner, Chip, EmptyState, ListSkeleton, ScreenHeader, SearchBox } from "@/components/kit";
import { FadeInUp, LoadingBar, PressableScale } from "@/components/motion";
import { Button } from "@/components/ui";
import { useFleet, useNow } from "@/fleet/FleetProvider";
import { Ionicons } from "@expo/vector-icons";
import { AlertsBell } from "@/loads/AlertsBell";
import { loadsApi } from "@/loads/api";
import { countLoads, driverState, filterLoads, licenceChip, LOAD_FILTERS, loadState, type DriverItem, type LoadFilter, type LoadSummary } from "@/loads/model";
import { BigSwitch, CountTile, LoadCard, PlainRow } from "@/loads/parts";
import { Locked } from "@/loads/Locked";
import { useRole } from "@/loads/RoleProvider";
import { usePolled } from "@/loads/useLoads";
import { colors, radius, space, themed, type } from "@/theme";

type Side = "drivers" | "loads";

/**
 * Carriers: "Driver + Load" (owner's reference): a big Drivers | Load switch and plain rows.
 * Brokers: "Loads" (B1): on time / late / location off tiles, search, filters and load cards.
 */
export default function JobsScreen() {
  const { role, locked } = useRole();
  if (locked("loads")) return <LockedLoads />;
  return role === "broker" ? <BrokerLoads /> : <DriverAndLoad />;
}

function LockedLoads() {
  const { orgName } = useFleet();
  const { role } = useRole();
  return (
    <View style={styles.wrap}>
      <ScreenHeader org={orgName} title={role === "broker" ? "Loads" : "Driver + Load"} brandRight={<AlertsBell />} />
      <Locked what="Loads" />
    </View>
  );
}

function NewButton({ onPress }: { onPress: () => void }) {
  return (
    <PressableScale onPress={onPress} style={styles.newBtn} accessibilityRole="button" accessibilityLabel="New load">
      <Ionicons name="add" size={18} color={colors.primaryForeground} />
      <Text style={styles.newText}>New load</Text>
    </PressableScale>
  );
}

function DriverAndLoad() {
  const router = useRouter();
  const { can } = useRole();
  const { orgName, units } = useFleet();
  const params = useLocalSearchParams<{ side?: string }>();
  const [side, setSide] = useState<Side>("drivers");
  const [pulling, setPulling] = useState(false);
  useEffect(() => {
    if (params.side === "loads" || params.side === "drivers") setSide(params.side);
  }, [params.side]);

  // 100 drivers per page; scrolling near the end asks for the next page (big fleets stay quick).
  const [pages, setPages] = useState(1);
  const drivers = usePolled(() => loadsApi.driverPages(pages), [pages]);
  const driverList = drivers.data?.items ?? [];
  const moreDrivers = !!drivers.data && driverList.length < drivers.data.total;
  const loads = usePolled(() => loadsApi.list("all"));
  const current = side === "drivers" ? drivers : loads;
  const openLoads = useMemo(() => (loads.data ?? []).filter((l) => !["delivered", "cancelled", "declined"].includes(l.status)), [loads.data]);

  async function onPull() {
    setPulling(true);
    await Promise.all([drivers.refresh(), loads.refresh()]);
    setPulling(false);
  }

  const header = (
    <ScreenHeader org={orgName} title="Driver + Load" brandRight={<AlertsBell />} right={side === "loads" && can("loads.write") ? <NewButton onPress={() => router.push("/load/new")} /> : undefined}>
      <BigSwitch label="Drivers or loads" value={side} onChange={setSide} options={[{ value: "drivers", label: "Drivers" }, { value: "loads", label: "Load" }]} />
    </ScreenHeader>
  );

  const driverRow = ({ item }: { item: DriverItem }) => {
    const st = driverState(item, Date.now(), (k) => units.fmtSpeed(k));
    const lic = licenceChip(item.licenseExpiresOn);
    return (
      <PlainRow
        icon="person"
        title={item.name}
        rest={item.vehicle?.name ?? null}
        sub={item.load ? `${st.label} · ${item.load.reference}` : st.label}
        chip={lic.tone === "warn" || lic.tone === "bad" ? lic : null}
        chipBelow
        onPress={() => router.push({ pathname: "/driver-detail/[id]", params: { id: item.id } })}
        label={`${item.name}${item.vehicle ? `, ${item.vehicle.name}` : ""}, ${st.label}`}
      />
    );
  };
  const loadRow = ({ item }: { item: LoadSummary }) => {
    const st = loadState(item);
    const who = [item.vehicle?.name, item.driverName].filter(Boolean).join(" · ");
    return (
      <PlainRow
        icon="cube-outline"
        title={`Load ${item.reference}`}
        sub={who ? `Assigned to ${who}` : "No driver yet"}
        chip={{ label: st.label, tone: st.tone }}
        onPress={() => router.push({ pathname: "/load/[id]", params: { id: item.id } })}
        label={`Load ${item.reference}, ${st.label}`}
      />
    );
  };

  const empty =
    side === "drivers" ? (
      <EmptyState icon="person-outline" tone="brand" title="No drivers yet" note="Add drivers on the website: Drivers & loads › Add driver." />
    ) : (
      <EmptyState icon="cube-outline" tone="brand" title="No open loads" note="Create a load and send it to a driver.">
        {can("loads.write") ? <Button title="New load" icon="add" onPress={() => router.push("/load/new")} /> : null}
      </EmptyState>
    );

  return (
    <View style={styles.wrap}>
      {header}
      <LoadingBar active={current.loading} />
      <TrialNotice />
      {current.error && current.data ? <Banner text={`Showing the last update. ${current.error}`} /> : null}
      {current.loading && !current.data ? (
        <ListSkeleton />
      ) : current.error && !current.data ? (
        <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't load" note={current.error}>
          <Button title="Try again" icon="refresh" onPress={() => void current.refresh()} />
        </EmptyState>
      ) : (
        <FadeInUp key={side} style={styles.flex} distance={8}>
          {side === "drivers" ? (
            <FlatList
              data={driverList}
              keyExtractor={(d) => d.id}
              renderItem={driverRow}
              onEndReachedThreshold={0.5}
              onEndReached={() => {
                if (moreDrivers && driverList.length >= pages * 100) setPages((n) => n + 1);
              }}
              initialNumToRender={12}
              windowSize={9}
              contentContainerStyle={driverList.length ? styles.list : styles.emptyList}
              ItemSeparatorComponent={Gap}
              ListEmptyComponent={empty}
              refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}
            />
          ) : (
            <FlatList
              data={openLoads}
              keyExtractor={(l) => l.id}
              renderItem={loadRow}
              contentContainerStyle={openLoads.length ? styles.list : styles.emptyList}
              ItemSeparatorComponent={Gap}
              ListEmptyComponent={empty}
              refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}
            />
          )}
        </FadeInUp>
      )}
    </View>
  );
}

function BrokerLoads() {
  const router = useRouter();
  const { can } = useRole();
  const { orgName } = useFleet();
  const now = useNow();
  const [filter, setFilter] = useState<LoadFilter>("active");
  const [search, setSearch] = useState("");
  const [pulling, setPulling] = useState(false);
  const loads = usePolled(() => loadsApi.list("all"));
  const all = loads.data ?? [];
  const counts = useMemo(() => countLoads(all), [all]);
  const rows = useMemo(() => filterLoads(all, filter, search), [all, filter, search]);
  const open = useCallback((id: string) => router.push({ pathname: "/load/[id]", params: { id } }), [router]);

  async function onPull() {
    setPulling(true);
    await loads.refresh();
    setPulling(false);
  }

  const header = (
    <ScreenHeader org={orgName} title="Loads" badge={loads.data ? String(counts.active) : undefined} brandRight={<AlertsBell />} right={can("loads.write") ? <NewButton onPress={() => router.push("/load/new")} /> : undefined}>
      <View style={styles.tiles}>
        <CountTile value={counts.onTime} label="On time" tone="good" onPress={() => setFilter("active")} />
        <CountTile value={counts.late} label="Late" tone="bad" onPress={() => setFilter("attention")} />
        <CountTile value={counts.off} label="No signal" tone="bad" onPress={() => setFilter("attention")} />
        <CountTile value={counts.waiting} label="Not started" tone="warn" onPress={() => setFilter("waiting")} />
      </View>
      <SearchBox value={search} onChangeText={setSearch} placeholder="Load #, carrier, driver or city" label="Search loads" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chips}>
        {LOAD_FILTERS.map((f) => (
          <Chip key={f.key} label={f.label} count={loads.data ? counts[f.key] : undefined} selected={f.key === filter} dot={f.key === "attention" ? colors.danger : f.key === "waiting" ? colors.warning : undefined} onPress={() => setFilter(f.key)} />
        ))}
      </ScrollView>
    </ScreenHeader>
  );

  return (
    <View style={styles.wrap}>
      {header}
      <LoadingBar active={loads.loading} />
      <TrialNotice />
      {loads.error && loads.data ? <Banner text={`Showing the last update. ${loads.error}`} /> : null}
      {loads.loading && !loads.data ? (
        <ListSkeleton />
      ) : loads.error && !loads.data ? (
        <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't load your loads" note={loads.error}>
          <Button title="Try again" icon="refresh" onPress={() => void loads.refresh()} />
        </EmptyState>
      ) : (
        <FadeInUp key={filter} style={styles.flex} distance={8}>
          <FlatList
            data={rows}
            keyExtractor={(l) => l.id}
            renderItem={({ item }) => <LoadCard load={item} broker onPress={open} now={now} />}
            contentContainerStyle={rows.length ? styles.list : styles.emptyList}
            ItemSeparatorComponent={Gap}
            keyboardDismissMode="on-drag"
            refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}
            ListEmptyComponent={
              all.length === 0 ? (
                <EmptyState icon="cube-outline" tone="brand" title="No loads yet" note="Send a load to any driver by their mobile number.">
                  {can("loads.write") ? <Button title="New load" icon="add" onPress={() => router.push("/load/new")} /> : null}
                </EmptyState>
              ) : (
                <EmptyState icon="search" title="Nothing here" note="Try another filter or search." />
              )
            }
          />
        </FadeInUp>
      )}
    </View>
  );
}

const Gap = () => <View style={{ height: space.sm }} />;

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  flex: { flex: 1 },
  list: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xl },
  emptyList: { flexGrow: 1 },
  tiles: { flexDirection: "row", gap: 6 },
  chipScroll: { marginHorizontal: -space.lg },
  chips: { paddingHorizontal: space.lg, gap: 6 },
  newBtn: { flexDirection: "row", alignItems: "center", gap: 4, height: 38, paddingHorizontal: 12, borderRadius: radius.lg, backgroundColor: colors.primary },
  newText: { ...type.small, color: colors.primaryForeground, fontWeight: "700" }
}));
