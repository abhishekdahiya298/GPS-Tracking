import { TrialNotice } from "@/loads/TrialNotice";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, Text, View } from "react-native";
import { Banner, EmptyState, ListSkeleton, ScreenHeader, SearchBox } from "@/components/kit";
import { FadeInUp, LoadingBar, PressableScale } from "@/components/motion";
import { Button } from "@/components/ui";
import { useFleet, useNow } from "@/fleet/FleetProvider";
import { Ionicons } from "@expo/vector-icons";
import { AlertsBell } from "@/loads/AlertsBell";
import { loadsApi } from "@/loads/api";
import { type DriverItem, type LoadSummary } from "@/loads/model";
import { FilterChipRow } from "@/components/chips";
import { lazyChip, MEANINGS } from "@/components/chipMeaning";
import { BandButton, BandTabs, BrandBand, FilterSheet, SearchFilterRow, UnderlineTabs, type UnderlineTab } from "@/components/listHeader";
import { LOAD_ROW_HEIGHT, LoadListRow } from "@/loads/LoadListRow";
import { DRIVER_ROW_HEIGHT, DriverRow } from "@/loads/DriverRow";
import { driverChips, filterCarrierLoads, filterDrivers, inWhen, loadChips, LOAD_SORT_OPTIONS, sortCarrierLoads, WHEN_OPTIONS, type CarrierLoadFilter, type DriverFilter, type LoadSort, type When } from "@/loads/carrierModel";
import { SortButton } from "@/loads/SortButton";
import { BrokerLoadCard } from "@/loads/BrokerLoadCard";
import { DEFAULT_LOAD_WINDOW } from "@rio-gps/core/load-list";
import { LoadStageSheet } from "@/loads/StagePill";
import { BROKER_FILTERS, brokerList, loadsWindow, type BrokerFilter, type LoadWindow } from "@/loads/brokerModel";
import { WhenPicker } from "@/loads/WhenPicker";
import { Locked } from "@/loads/Locked";
import { useRole } from "@/loads/RoleProvider";
import { usePolled } from "@/loads/useLoads";
import { colors, radius, space, themed, type } from "@/theme";

type Side = "drivers" | "loads";
/** Finished loads per page on the Loads list. */
const ENDED_PAGE = 30;

/**
 * Carriers: "Driver + Load" (F3 Drivers, F2 Loads): Drivers | Loads with counts, search (Loads: with When),
 * filter chips with counts and compact cards with status pills, progress and where now.
 * Brokers: "Loads" (B1): search with This week / Today / All time inside, filter chips with counts
 * (All, On the road, At pickup, Late, Location off, Not started, Done) and compact load cards.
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
  const [when, setWhen] = useState<When>(DEFAULT_LOAD_WINDOW);
  /** The load whose status pill was tapped (its stage sheet is open). */
  const [stageFor, setStageFor] = useState<LoadSummary | null>(null);
  const [sort, setSort] = useState<LoadSort>("soonest");
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => {
    if (params.side === "loads" || params.side === "drivers") setSide(params.side);
  }, [params.side]);

  // 100 drivers per page; scrolling near the end asks for the next page (big fleets stay quick).
  const [pages, setPages] = useState(1);
  const drivers = usePolled(() => loadsApi.driverPages(pages), [pages]);
  const driverList = useMemo(() => drivers.data?.items ?? [], [drivers.data]);
  const moreDrivers = !!drivers.data && driverList.length < drivers.data.total;
  // Open loads all at once (a handful); finished ones 30 at a time as the list scrolls (owner, 2026-12-20).
  const loads = usePolled(() => loadsApi.list("active"));
  const [ended, setEnded] = useState<{ loads: LoadSummary[]; total: number; done: boolean }>({ loads: [], total: 0, done: false });
  const [endedBusy, setEndedBusy] = useState(false);
  const moreEnded = useCallback(async (reset = false) => {
    if (endedBusy) return;
    setEndedBusy(true);
    try {
      const offset = reset ? 0 : ended.loads.length;
      const page = await loadsApi.page("ended", ENDED_PAGE, offset);
      setEnded((prev) => {
        const base = reset ? [] : prev.loads;
        const seen = new Set(base.map((l) => l.id));
        const next = [...base, ...page.loads.filter((l) => !seen.has(l.id))];
        return { loads: next, total: page.total, done: !page.paged || page.loads.length < ENDED_PAGE || next.length >= page.total };
      });
    } catch {
      // The open loads still show; the next scroll or pull tries again.
    } finally {
      setEndedBusy(false);
    }
  }, [endedBusy, ended.loads.length]);
  useEffect(() => {
    void moreEnded(true);
  }, []);
  // Archived loads are read only when their chip is open (they are off every other list).
  const archived = usePolled(() => (loadFilter === "archived" ? loadsApi.archived() : Promise.resolve([] as LoadSummary[])), [loadFilter === "archived"]);
  const current = side === "drivers" ? drivers : loads;
  const loadsInWindow = useMemo(() => [...[...(loads.data ?? []), ...ended.loads].filter((l) => inWhen(l, when, now, timeZone)), ...(archived.data ?? [])], [loads.data, ended.loads, archived.data, when, now, timeZone]);
  // No counts until each list has loaded: "All" with no number, never "All 0" (bug 18).
  const dChips = useMemo(() => driverChips(drivers.data ? driverList : null, now), [drivers.data, driverList, now]);
  // Archived is read only when opened: no number until then, so the chip stays reachable.
  const lChips = useMemo(() => lazyChip(loadChips(loads.data ? loadsInWindow : null), "archived", loadFilter), [loads.data, loadsInWindow, loadFilter]);
  const driverRows = useMemo(() => filterDrivers(driverList, driverFilter, driverSearch, now), [driverList, driverFilter, driverSearch, now]);
  const loadRows = useMemo(() => sortCarrierLoads(filterCarrierLoads(loadsInWindow, loadFilter, loadSearch), sort), [loadsInWindow, loadFilter, loadSearch, sort]);
  const fmtSpeed = useCallback((k: number) => units.fmtSpeed(k), [units]);
  const openDriver = useCallback((id: string) => router.push({ pathname: "/driver-detail/[id]", params: { id } }), [router]);
  const openLoad = useCallback((id: string) => router.push({ pathname: "/load/[id]", params: { id } }), [router]);

  async function onPull() {
    setPulling(true);
    await Promise.all([drivers.refresh(), loads.refresh(), archived.refresh(), moreEnded(true)]);
    setPulling(false);
  }

  // Compact header (owner, 2026-12-19, his reference): navy band with Drivers | Loads, search + Filters, underlined filters.
  const toTabs = <K extends string>(chips: readonly { key: K; label: string; count?: number; meaning?: keyof typeof MEANINGS; tone?: UnderlineTab<K>["tone"] }[]): UnderlineTab<K>[] =>
    // "All" is enough beside the band's "Loads 60" / "Drivers 6".
    chips.map((c) => ({ key: c.key, label: c.key === "all" ? "All" : c.label, count: c.count, tone: c.tone ?? (c.meaning ? MEANINGS[c.meaning].tone : undefined) }));
  const filtersSet = (when !== DEFAULT_LOAD_WINDOW ? 1 : 0) + (sort !== "soonest" ? 1 : 0);
  const header = (
    <>
      <BrandBand org={orgName} right={<AlertsBell onBand />}>
        <BandTabs
          label="Drivers or loads"
          value={side}
          onChange={setSide}
          options={[
            { value: "drivers", label: "Drivers", count: drivers.data?.total },
            // Every load, also the finished ones not scrolled to yet.
            { value: "loads", label: "Loads", count: loads.data ? loads.data.length + ended.total : undefined }
          ]}
          right={side === "loads" && can("loads.write") ? <BandButton title="New load" onPress={() => router.push("/load/new")} /> : undefined}
        />
      </BrandBand>
      <View style={styles.underBand}>
        {side === "drivers" ? (
          <SearchFilterRow value={driverSearch} onChangeText={setDriverSearch} placeholder="Search name, phone or truck" label="Search drivers" />
        ) : (
          <SearchFilterRow value={loadSearch} onChangeText={setLoadSearch} placeholder="Search loads" label="Search loads" onFilters={() => setFiltersOpen(true)} active={filtersSet} />
        )}
        {side === "drivers" ? (
          <UnderlineTabs label="Show drivers" options={toTabs(dChips)} value={driverFilter} onChange={setDriverFilter} />
        ) : (
          <UnderlineTabs label="Show loads" options={toTabs(lChips)} value={loadFilter} onChange={setLoadFilter} />
        )}
      </View>
    </>
  );

  // Calm rows like Vehicles (owner, 2026-12-17); the load's details are on the Loads tab and the driver's page.
  const driverRow = ({ item }: { item: DriverItem }) => <DriverRow d={item} now={now} fmtSpeed={fmtSpeed} onOpen={openDriver} />;
  const loadRow = ({ item }: { item: LoadSummary }) => <LoadListRow load={item} now={now} onOpen={openLoad} onStatus={can("loads.write") ? setStageFor : undefined} />;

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
              getItemLayout={(_, index) => ({ length: DRIVER_ROW_HEIGHT, offset: DRIVER_ROW_HEIGHT * index + space.xs, index })}
              onEndReachedThreshold={0.5}
              onEndReached={() => {
                if (moreDrivers && driverList.length >= pages * 100) setPages((n) => n + 1);
              }}
              initialNumToRender={8}
              windowSize={9}
              contentContainerStyle={driverRows.length ? styles.driverList : styles.emptyList}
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
              contentContainerStyle={loadRows.length ? styles.driverList : styles.emptyList}
              getItemLayout={(_, index) => ({ length: LOAD_ROW_HEIGHT, offset: LOAD_ROW_HEIGHT * index + space.sm, index })}
              ListEmptyComponent={empty}
              keyboardDismissMode="on-drag"
              onEndReachedThreshold={0.6}
              onEndReached={() => {
                if (!ended.done) void moreEnded();
              }}
              ListFooterComponent={!ended.done && loadRows.length > 0 ? <ActivityIndicator style={styles.more} color={colors.primary} /> : null}
              refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}
            />
          )}
        </FadeInUp>
      )}
      {/* The sheet serves both sides: a load's card, and the load on a driver's card. */}
      <FilterSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        onReset={filtersSet ? () => (setWhen(DEFAULT_LOAD_WINDOW), setSort("soonest")) : undefined}
        sections={[
          { title: "When", options: WHEN_OPTIONS, value: when, onPick: (v) => setWhen(v as When) },
          { title: "Sort", options: LOAD_SORT_OPTIONS, value: sort, onPick: (v) => setSort(v as LoadSort) }
        ]}
      />
      <LoadStageSheet load={stageFor} onClose={() => setStageFor(null)} onChanged={() => void Promise.all([loads.refresh(), drivers.refresh()])} />
    </View>
  );
}

function BrokerLoads() {
  const router = useRouter();
  const { can } = useRole();
  const { orgName, timeZone } = useFleet();
  const now = useNow();
  const [filter, setFilter] = useState<BrokerFilter>("all");
  const [when, setWhen] = useState<LoadWindow>(DEFAULT_LOAD_WINDOW);
  /** The load whose status pill was tapped (its stage sheet is open). */
  const [stageFor, setStageFor] = useState<LoadSummary | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<LoadSort>("soonest");
  const [pulling, setPulling] = useState(false);
  const loads = usePolled(() => loadsApi.list("all"));
  // Archived loads are read only when their chip is open (they are off every other list).
  const archived = usePolled(() => (filter === "archived" ? loadsApi.archived() : Promise.resolve([] as LoadSummary[])), [filter === "archived"]);
  const all = useMemo(() => [...(loads.data ?? []), ...(archived.data ?? [])], [loads.data, archived.data]);
  // The week runs Monday to Sunday in the company's time zone (the website's rule); re-worked as the clock ticks.
  const window = useMemo(() => loadsWindow(when, timeZone, new Date(now)), [when, timeZone, now]);
  const { rows, counts } = useMemo(() => brokerList(all, { filter, q: search, window, sort }), [all, filter, search, window, sort]);
  const open = useCallback((id: string) => router.push({ pathname: "/load/[id]", params: { id } }), [router]);
  // Archived is read only when opened: no number until then, so the chip stays reachable.
  const options = useMemo(() => lazyChip(BROKER_FILTERS.map((f) => ({ ...f, count: loads.data ? counts[f.key] : undefined })), "archived", filter), [counts, loads.data, filter]);

  async function onPull() {
    setPulling(true);
    await Promise.all([loads.refresh(), archived.refresh()]);
    setPulling(false);
  }

  const header = (
    <ScreenHeader org={orgName} title="Loads" badge={loads.data ? String(counts.all) : undefined} brandRight={<AlertsBell />} right={can("loads.write") ? <NewButton onPress={() => router.push("/load/new")} /> : undefined}>
      <SearchBox value={search} onChangeText={setSearch} placeholder="Load #, driver or city" label="Search loads" right={<WhenPicker value={when} onChange={setWhen} />} />
      <View style={styles.chipRow}>
        <FilterChipRow label="Filters" options={options} value={filter} onChange={setFilter} />
      </View>
      <SortButton value={sort} onChange={setSort} />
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
            renderItem={({ item }) => <BrokerLoadCard load={item} onPress={open} now={now} onStatus={can("loads.write") ? setStageFor : undefined} />}
            contentContainerStyle={rows.length ? styles.list : styles.emptyList}
            ItemSeparatorComponent={Gap}
            initialNumToRender={8}
            windowSize={9}
            keyboardDismissMode="on-drag"
            refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}
            ListEmptyComponent={
              all.length === 0 ? (
                <EmptyState icon="cube-outline" tone="brand" title="No loads yet" note="Send a load to any driver by their mobile number.">
                  {can("loads.write") ? <Button title="New load" icon="add" onPress={() => router.push("/load/new")} /> : null}
                </EmptyState>
              ) : (
                <EmptyState icon="search" title="Nothing here" note={when === "any" ? "Try another filter or search." : "Try another filter or search, or show All time."} />
              )
            }
          />
        </FadeInUp>
      )}
      <LoadStageSheet load={stageFor} onClose={() => setStageFor(null)} onChanged={() => void loads.refresh()} />
    </View>
  );
}

const Gap = () => <View style={{ height: space.sm }} />;

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  flex: { flex: 1 },
  list: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xl },
  more: { paddingVertical: space.lg },
  underBand: { backgroundColor: colors.background, marginBottom: space.sm },
  // Driver rows carry their own side margin and gap (same as Vehicles).
  driverList: { paddingTop: space.xs, paddingBottom: space.lg },
  emptyList: { flexGrow: 1 },
  chipRow: { marginHorizontal: -space.lg },
  newBtn: { flexDirection: "row", alignItems: "center", gap: 4, height: 38, paddingHorizontal: 12, borderRadius: radius.lg, backgroundColor: colors.primary },
  newText: { ...type.small, color: colors.primaryForeground, fontWeight: "700" }
}));
