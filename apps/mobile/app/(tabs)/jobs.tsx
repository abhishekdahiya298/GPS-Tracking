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
import { countLoads, filterLoads, LOAD_FILTERS, type DriverItem, type LoadFilter, type LoadSummary } from "@/loads/model";
import { CountTile, LoadCard } from "@/loads/parts";
import { CountSegmented, FilterChipRow } from "@/components/chips";
import { CarrierLoadCard, DriverCard, SearchWithWhen } from "@/loads/CarrierCards";
import { driverChips, filterCarrierLoads, filterDrivers, inWhen, loadChips, type CarrierLoadFilter, type DriverFilter, type When } from "@/loads/carrierModel";
import { Locked } from "@/loads/Locked";
import { useRole } from "@/loads/RoleProvider";
import { usePolled } from "@/loads/useLoads";
import { colors, radius, space, themed, type } from "@/theme";

type Side = "drivers" | "loads";

/**
 * Carriers: "Driver + Load" (F3 Drivers, F2 Loads): Drivers | Loads with counts, search (Loads: with When),
 * filter chips with counts and compact cards with status pills, progress and where now.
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
  const { orgName, units, timeZone } = useFleet();
  const now = useNow();
  const params = useLocalSearchParams<{ side?: string }>();
  const [side, setSide] = useState<Side>("drivers");
  const [pulling, setPulling] = useState(false);
  const [driverFilter, setDriverFilter] = useState<DriverFilter>("all");
  const [loadFilter, setLoadFilter] = useState<CarrierLoadFilter>("all");
  const [driverSearch, setDriverSearch] = useState("");
  const [loadSearch, setLoadSearch] = useState("");
  const [when, setWhen] = useState<When>("week");
  useEffect(() => {
    if (params.side === "loads" || params.side === "drivers") setSide(params.side);
  }, [params.side]);

  // 100 drivers per page; scrolling near the end asks for the next page (big fleets stay quick).
  const [pages, setPages] = useState(1);
  const drivers = usePolled(() => loadsApi.driverPages(pages), [pages]);
  const driverList = useMemo(() => drivers.data?.items ?? [], [drivers.data]);
  const moreDrivers = !!drivers.data && driverList.length < drivers.data.total;
  const loads = usePolled(() => loadsApi.list("all"));
  const current = side === "drivers" ? drivers : loads;
  const loadsInWindow = useMemo(() => (loads.data ?? []).filter((l) => inWhen(l, when, now, timeZone)), [loads.data, when, now, timeZone]);
  const dChips = useMemo(() => driverChips(driverList, now), [driverList, now]);
  const lChips = useMemo(() => loadChips(loadsInWindow), [loadsInWindow]);
  const driverRows = useMemo(() => filterDrivers(driverList, driverFilter, driverSearch, now), [driverList, driverFilter, driverSearch, now]);
  const loadRows = useMemo(() => filterCarrierLoads(loadsInWindow, loadFilter, loadSearch), [loadsInWindow, loadFilter, loadSearch]);
  const fmtSpeed = useCallback((k: number) => units.fmtSpeed(k), [units]);
  const openDriver = useCallback((id: string) => router.push({ pathname: "/driver-detail/[id]", params: { id } }), [router]);
  const openLoad = useCallback((id: string) => router.push({ pathname: "/load/[id]", params: { id } }), [router]);
  const newLoad = useCallback((driver: string) => router.push({ pathname: "/load/new", params: { driver } }), [router]);
  const openDocs = useCallback((d: DriverItem) => router.push({ pathname: "/driver-docs/[id]", params: { id: d.id, name: d.name } }), [router]);

  async function onPull() {
    setPulling(true);
    await Promise.all([drivers.refresh(), loads.refresh()]);
    setPulling(false);
  }

  const header = (
    <ScreenHeader org={orgName} title="Driver + Load" brandRight={<AlertsBell />} right={side === "loads" && can("loads.write") ? <NewButton onPress={() => router.push("/load/new")} /> : undefined}>
      <CountSegmented
        label="Drivers or loads"
        value={side}
        onChange={setSide}
        options={[
          { value: "drivers", label: "Drivers", count: drivers.data?.total, meaning: "drivers", tone: "brand" },
          { value: "loads", label: "Loads", count: loads.data ? lChips[0]!.count : undefined, meaning: "open", tone: "brand" }
        ]}
      />
      {side === "drivers" ? (
        <SearchBox value={driverSearch} onChangeText={setDriverSearch} placeholder="Search name, phone or truck" label="Search drivers" />
      ) : (
        <SearchWithWhen value={loadSearch} onChangeText={setLoadSearch} placeholder="Search loads" when={when} onWhen={setWhen} />
      )}
      <View style={styles.chipScroll}>
        {side === "drivers" ? (
          <FilterChipRow label="Show drivers" options={dChips} value={driverFilter} onChange={setDriverFilter} />
        ) : (
          <FilterChipRow label="Show loads" options={lChips} value={loadFilter} onChange={setLoadFilter} />
        )}
      </View>
    </ScreenHeader>
  );

  const driverRow = ({ item }: { item: DriverItem }) => (
    <DriverCard d={item} now={now} system={units.system} fmtSpeed={fmtSpeed} canWrite={can("loads.write")} onOpen={openDriver} onOpenLoad={openLoad} onNewLoad={newLoad} onDocs={openDocs} />
  );
  const loadRow = ({ item }: { item: LoadSummary }) => <CarrierLoadCard load={item} now={now} system={units.system} onOpen={openLoad} />;

  const filtered = side === "drivers" ? driverList.length > 0 : loadsInWindow.length > 0;
  const empty = filtered ? (
    <EmptyState icon="search" title="Nothing here" note="Try another filter or search." />
  ) : side === "drivers" ? (
    <EmptyState icon="person-outline" tone="brand" title="No drivers yet" note="Add drivers on the website: Drivers & loads › Add driver." />
  ) : (
    <EmptyState icon="cube-outline" tone="brand" title="No loads" note={when === "any" ? "Create a load and send it to a driver." : "No open loads, and none finished in this time. Change When to see older ones."}>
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
              data={driverRows}
              keyExtractor={(d) => d.id}
              renderItem={driverRow}
              onEndReachedThreshold={0.5}
              onEndReached={() => {
                if (moreDrivers && driverList.length >= pages * 100) setPages((n) => n + 1);
              }}
              initialNumToRender={8}
              windowSize={9}
              contentContainerStyle={driverRows.length ? styles.list : styles.emptyList}
              ItemSeparatorComponent={Gap}
              ListEmptyComponent={empty}
              keyboardDismissMode="on-drag"
              refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}
            />
          ) : (
            <FlatList
              data={loadRows}
              keyExtractor={(l) => l.id}
              renderItem={loadRow}
              initialNumToRender={8}
              contentContainerStyle={loadRows.length ? styles.list : styles.emptyList}
              ItemSeparatorComponent={Gap}
              ListEmptyComponent={empty}
              keyboardDismissMode="on-drag"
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
