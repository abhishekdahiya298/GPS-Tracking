import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Platform, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Banner, Chip, EmptyState, ListSkeleton, ScreenHeader, SearchBox, Segmented } from "@/components/kit";
import { FadeInUp, LoadingBar } from "@/components/motion";
import { Button } from "@/components/ui";
import { useFleet, useNow } from "@/fleet/FleetProvider";
import { FILTERS, STATE_META, countByFilter, isTracker, selectDevices, type FleetDevice, type FleetFilter } from "@/fleet/model";
import { ROW_HEIGHT, VehicleRow } from "@/fleet/VehicleRow";
import { Locked } from "@/loads/Locked";
import { useRole } from "@/loads/RoleProvider";
import { Ionicons } from "@expo/vector-icons";
import { colors, isDark, space, themed } from "@/theme";

type Kind = "all" | "truck" | "trailer" | "asset";
/** Anything with an engine (truck, semi, van, pickup, car, bus) is a vehicle; trailers on their own; equipment and other are assets. */
const kindOf = (type: string | null | undefined): Exclude<Kind, "all"> => (type === "trailer" ? "trailer" : type === "equipment" || type === "excavator" || type === "tractor" || type === "other" || !type ? "asset" : "truck");

export default function VehiclesScreen() {
  const router = useRouter();
  const { devices, loading, error, units, orgName, refresh } = useFleet();
  const now = useNow();
  const params = useLocalSearchParams<{ filter?: string }>();
  const [filter, setFilter] = useState<FleetFilter>("all");
  // GPS trackers | Cameras (U6): Cameras follows the plan (Console › Plans), locked until it's in.
  const { locked } = useRole();
  const camerasLocked = locked("cameras");
  const [view, setView] = useState<"gps" | "cameras">("gps");

  // Opened from a status tile on Home: start with that status chosen.
  useEffect(() => {
    const wanted = FILTERS.find((f) => f.key === params.filter);
    if (!wanted) return;
    setFilter(wanted.key);
    router.setParams({ filter: undefined });
  }, [params.filter, router]);
  const [search, setSearch] = useState("");
  const [pulling, setPulling] = useState(false);

  // Trucks / trailers / other assets, from each vehicle's type on the website.
  const [kind, setKind] = useState<Kind>("all");
  // Vehicles = GPS trackers (the website's rule): a driver's phone is on the Drivers list, not here.
  const ofKind = useMemo(() => devices.filter((d) => isTracker(d) && (kind === "all" || kindOf(d.vehicle?.type) === kind)), [devices, kind]);
  const counts = useMemo(() => countByFilter(ofKind), [ofKind]);
  const trackers = useMemo(() => devices.filter(isTracker).length, [devices]);
  const rows = useMemo(() => selectDevices(ofKind, filter, search), [ofKind, filter, search]);

  async function onPull() {
    setPulling(true);
    await refresh();
    setPulling(false);
  }

  const open = useCallback((deviceId: string) => router.push({ pathname: "/vehicle/[id]", params: { id: deviceId } }), [router]);
  const row = useCallback(
    ({ item }: { item: FleetDevice }) => (
      <VehicleRow device={item} fmtSpeed={units.fmtSpeed} now={now} onPress={open} />
    ),
    [now, open, units.fmtSpeed]
  );

  const header = (
    <ScreenHeader org={orgName} title="Vehicles" badge={loading ? undefined : String(trackers)}>
      <ViewTiles view={view} onChange={setView} camerasLocked={camerasLocked} live={trackers} />
      {view === "cameras" ? null : (
        <>
          <SearchBox value={search} onChangeText={setSearch} placeholder="Search name or plate" label="Search vehicles" />
          <Segmented
            label="Kind of vehicle"
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: "All" },
              { value: "truck", label: "Vehicles" },
              { value: "trailer", label: "Trailers" },
              { value: "asset", label: "Assets" }
            ]}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
            {FILTERS.map((f) => (
              <Chip key={f.key} label={f.label} count={loading ? undefined : counts[f.key]} selected={f.key === filter} dot={f.key === "all" ? undefined : STATE_META[f.key].color} glyph={f.key} onPress={() => setFilter(f.key)} />
            ))}
          </ScrollView>
        </>
      )}
    </ScreenHeader>
  );

  if (view === "cameras") {
    return (
      <View style={styles.wrap}>
        {header}
        {camerasLocked ? (
          <Locked what="Cameras" />
        ) : (
          <EmptyState icon="videocam-outline" tone="brand" title="No dash cams connected yet" note="When your dash cams are connected, live video and events show here next to each truck." />
        )}
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.wrap}>
        {header}
        <LoadingBar active />
        <View style={styles.loading}>
          <ListSkeleton />
        </View>
      </View>
    );
  }

  if (error && devices.length === 0) {
    return (
      <View style={styles.wrap}>
        {header}
        <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't load vehicles" note={error}>
          <Button title="Try again" icon="refresh" onPress={() => void refresh()} />
        </EmptyState>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      {header}
      {error ? <Banner text={`Showing the last update. ${error}`} /> : null}
      {/* Keyed by filter: choosing another status slides the new list in. */}
      <FadeInUp key={filter} style={styles.flex} distance={8}>
        <FlatList
          data={rows}
          keyExtractor={keyOf}
          renderItem={row}
          // Every row has the same height, so the list never has to measure one.
          getItemLayout={(_, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index + space.xs, index })}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={9}
          removeClippedSubviews={Platform.OS === "android"}
          contentContainerStyle={rows.length === 0 ? styles.emptyList : styles.list}
          ListEmptyComponent={
            devices.length === 0 ? (
              <EmptyState icon="car-outline" tone="brand" title="No vehicles yet" note="Trackers added on the website will appear here." />
            ) : (
              <EmptyState icon="search" title="Nothing matches" note="Try another name, plate or status.">
                <Button
                  variant="outline"
                  title="Clear search and filters"
                  onPress={() => {
                    setSearch("");
                    setFilter("all");
                  }}
                />
              </EmptyState>
            )
          }
        />
      </FadeInUp>
    </View>
  );
}

const keyOf = (d: FleetDevice) => d.deviceId;

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  flex: { flex: 1 },
  loading: { paddingTop: space.xs },
  list: { paddingTop: space.xs, paddingBottom: space.lg },
  emptyList: { flexGrow: 1 },
  // The chips run to the screen edge, so a chip half in view shows there are more to the side.
  chipScroll: { marginHorizontal: -space.lg },
  chips: { paddingHorizontal: space.lg, gap: 6 }
}));

/** GPS trackers | Cameras (U6): two big tiles. Cameras wears a lock and "Upgrade to unlock" when the plan doesn't include it. */
function ViewTiles({ view, onChange, camerasLocked, live }: { view: "gps" | "cameras"; onChange: (v: "gps" | "cameras") => void; camerasLocked: boolean; live: number }) {
  const tile = (key: "gps" | "cameras", icon: keyof typeof Ionicons.glyphMap, title: string, sub: string) => {
    const on = view === key;
    const locked = key === "cameras" && camerasLocked;
    return (
      <Pressable
        key={key}
        onPress={() => onChange(key)}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={`${title}. ${sub}`}
        style={[tiles.tile, on ? tiles.on : locked ? tiles.locked : tiles.off]}
      >
        <View style={[tiles.icon, { backgroundColor: on ? "rgba(255,255,255,0.18)" : locked ? "#fef3c7" : colors.muted }]}>
          <Ionicons name={icon} size={18} color={on ? "#ffffff" : locked ? "#92400e" : colors.primary} />
          {locked ? (
            <View style={tiles.lock}>
              <Ionicons name="lock-closed" size={9} color="#ffffff" />
            </View>
          ) : null}
        </View>
        <View style={tiles.flex}>
          <Text style={[tiles.title, { color: on ? "#ffffff" : locked ? "#78350f" : colors.foreground }]} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[tiles.sub, { color: on ? "rgba(255,255,255,0.85)" : locked ? "#b45309" : colors.mutedForeground }]} numberOfLines={1}>
            {sub}
          </Text>
        </View>
      </Pressable>
    );
  };
  return (
    <View style={tiles.row} accessibilityRole="tablist">
      {tile("gps", "radio-outline", "GPS trackers", `${live} vehicle${live === 1 ? "" : "s"}`)}
      {tile("cameras", "videocam-outline", "Cameras", camerasLocked ? "Upgrade to unlock" : "Dash cams")}
    </View>
  );
}

const tiles = themed(() => ({
  row: { flexDirection: "row", gap: 8 },
  flex: { flex: 1, minWidth: 0 },
  tile: { flex: 1, height: 56, borderRadius: 16, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, borderWidth: 1.5 },
  on: { backgroundColor: colors.primary, borderColor: colors.primary },
  off: { backgroundColor: colors.background, borderColor: colors.border },
  locked: { backgroundColor: isDark ? colors.background : "#fffbeb", borderColor: "#f3d38a" },
  icon: { width: 34, height: 34, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  lock: { position: "absolute", right: -4, bottom: -4, width: 18, height: 18, borderRadius: 9, backgroundColor: "#92400e", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: isDark ? colors.background : "#fffbeb" },
  title: { fontSize: 14.5, fontWeight: "800" },
  sub: { fontSize: 11.5, fontWeight: "700" }
}));
