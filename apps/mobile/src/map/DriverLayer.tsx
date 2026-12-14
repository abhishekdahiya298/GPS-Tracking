/**
 * Drivers on the live map (canvas N12): their pins, the strip of drivers down the left, and the
 * list behind "Find a driver". A driver's pin is their picture (or initials) in a ring of their
 * status colour with their first name under it, so a person is never mistaken for a truck.
 */
import { Ionicons } from "@expo/vector-icons";
import { ViewAnnotation } from "@maplibre/maplibre-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Modal, Platform, Pressable, Text, View } from "react-native";
import { Marker } from "react-native-maps";
import { SafeAreaView } from "react-native-safe-area-context";
import { Avatar, type PhotoSource } from "../components/Avatar";
import { FilterChipRow, StatusPill, toneColors } from "../components/chips";
import { TONES } from "../components/chipMeaning";
import { EmptyState, SearchBox } from "../components/kit";
import { PressableScale } from "../components/motion";
import { driverChips, filterDrivers, type DriverFilter } from "../loads/carrierModel";
import { driverState, type DriverItem } from "../loads/model";
import { colors, elevation, radius, space, themed, type } from "../theme";
import { driversTitle, firstName, railDrivers, type DriverPin, type PinGroup } from "./driverMapModel";

export const photoOf = (d: { id: string; photoVersion?: number | null }): PhotoSource | null => (d.photoVersion ? { kind: "driver", driverId: d.id, version: d.photoVersion } : null);

/* ---------- Pins ---------- */

const PIN = 38;

/** The picture in its status ring with the first name on a small tag. */
const PinFace = memo(function PinFace({ pin, selected }: { pin: DriverPin; selected: boolean }) {
  const ring = TONES[pin.tone].color;
  const box = selected ? PIN + 8 : PIN;
  return (
    <View style={styles.pin} accessible accessibilityLabel={[pin.name, pin.truck, pin.label].filter(Boolean).join(", ")}>
      <View style={[styles.pinRing, { width: box + 6, height: box + 6, borderRadius: (box + 6) / 2 }, selected && { backgroundColor: ring }]}>
        <Avatar name={pin.name} photo={photoOf(pin)} size={box} ring={ring} />
      </View>
      <View style={[styles.pinTag, selected && { backgroundColor: colors.primary }]}>
        <Text style={[styles.pinName, selected && { color: colors.primaryForeground }]} numberOfLines={1}>
          {pin.first}{pin.truck ? " · " + pin.truck : ""}
        </Text>
      </View>
    </View>
  );
});

const GroupFace = ({ count }: { count: number }) => (
  <View style={styles.group} accessible accessibilityLabel={`${count} drivers here`}>
    <Text style={styles.groupText}>{count}</Text>
  </View>
);

interface LayerProps {
  singles: DriverPin[];
  groups: PinGroup[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onGroup: (g: PinGroup) => void;
}

/** Driver pins on the phone's own map (Apple Maps on iPhone, Google Maps on Android). */
export function NativeDriverPins({ singles, groups, selectedId, onSelect, onGroup }: LayerProps) {
  // The map redraws a marker's view only while it is told to; long enough for a picture to load.
  const [settling, setSettling] = useState(true);
  const sig = `${selectedId}|${singles.map((p) => `${p.id}:${p.key}:${p.photoVersion ?? 0}`).join(",")}`;
  useEffect(() => {
    setSettling(true);
    const t = setTimeout(() => setSettling(false), 2500);
    return () => clearTimeout(t);
  }, [sig]);
  return (
    <>
      {singles.map((p) => (
        <Marker
          key={`d-${p.id}`}
          identifier={`d-${p.id}`}
          coordinate={{ latitude: p.lat, longitude: p.lng }}
          anchor={{ x: 0.5, y: 0.5 }}
          zIndex={p.id === selectedId ? 10 : 2}
          tracksViewChanges={settling}
          onPress={(e) => {
            e.stopPropagation();
            onSelect(p.id);
          }}
        >
          <PinFace pin={p} selected={p.id === selectedId} />
        </Marker>
      ))}
      {groups.map((g) => (
        <Marker
          key={g.key}
          coordinate={{ latitude: g.lat, longitude: g.lng }}
          anchor={{ x: 0.5, y: 0.5 }}
          tracksViewChanges={false}
          onPress={(e) => {
            e.stopPropagation();
            onGroup(g);
          }}
        >
          <GroupFace count={g.count} />
        </Marker>
      ))}
    </>
  );
}

/** Driver pins on the OpenStreetMap view. */
export function OsmDriverPins({ singles, groups, selectedId, onSelect, onGroup }: LayerProps) {
  return (
    <>
      {groups.map((g) => (
        <ViewAnnotation key={g.key} id={g.key} lngLat={[g.lng, g.lat]} anchor="center">
          <Pressable onPress={() => onGroup(g)} hitSlop={8} accessibilityRole="button">
            <GroupFace count={g.count} />
          </Pressable>
        </ViewAnnotation>
      ))}
      {singles.map((p) => (
        <ViewAnnotation key={`d-${p.id}`} id={`d-${p.id}`} lngLat={[p.lng, p.lat]} anchor="center">
          <Pressable onPress={() => onSelect(p.id)} hitSlop={6} accessibilityRole="button">
            <PinFace pin={p} selected={p.id === selectedId} />
          </Pressable>
        </ViewAnnotation>
      ))}
    </>
  );
}

/* ---------- Rail ---------- */

export const DRIVER_RAIL_WIDTH = 64;
const ITEM_H = 78;
const GAP = 4;
const STRIDE = ITEM_H + GAP;

type RailDriver = { d: DriverItem; key: string; tone: DriverPin["tone"]; label: string };

const RailItem = memo(function RailItem({ item, on, onPick }: { item: RailDriver; on: boolean; onPick: (id: string) => void }) {
  const t = toneColors(item.tone);
  return (
    <PressableScale onPress={() => onPick(item.d.id)} scaleTo={0.92} style={[styles.railItem, { backgroundColor: t.bg }, on && styles.railOn]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={[item.d.name, item.d.vehicle?.name, item.label].filter(Boolean).join(", ")}>
      <Avatar name={item.d.name} photo={photoOf(item.d)} size={32} ring={TONES[item.tone].color} />
      <Text style={[styles.railName, { color: t.fg }]} numberOfLines={1}>
        {firstName(item.d.name)}
      </Text>
      {item.d.vehicle?.name ? <Text style={styles.truckName} numberOfLines={1} ellipsizeMode="middle">{item.d.vehicle.name}</Text> : null}
    </PressableScale>
  );
});

/** Every driver down the left, who is driving first: tap one to fly to them. */
export const DriverRail = memo(function DriverRail({ drivers, selectedId, onPick, now, top, bottom }: { drivers: DriverItem[]; selectedId: string | null; onPick: (id: string) => void; now: number; top: number; bottom: number }) {
  const list = useMemo(() => {
    const rows: RailDriver[] = drivers.map((d) => {
      const s = driverState(d, now);
      return { d, key: s.key, tone: s.tone, label: s.label };
    });
    return railDrivers(rows.map((r) => ({ ...r, name: r.d.name })), (r) => r.key);
  }, [drivers, now]);
  const ref = useRef<FlatList<RailDriver>>(null);
  useEffect(() => {
    if (!selectedId) return;
    const i = list.findIndex((r) => r.d.id === selectedId);
    if (i >= 0) ref.current?.scrollToIndex({ index: i, viewPosition: 0.4, animated: true });
  }, [selectedId, list]);
  const renderItem = useCallback(({ item }: { item: RailDriver }) => <RailItem item={item} on={item.d.id === selectedId} onPick={onPick} />, [selectedId, onPick]);
  const layout = useCallback((_: unknown, index: number) => ({ length: STRIDE, offset: 5 + STRIDE * index, index }), []);
  if (list.length === 0) return null;
  return (
    <View style={[styles.rail, { top, bottom }]} accessibilityRole="list" accessibilityLabel="Drivers">
      <FlatList
        ref={ref}
        data={list}
        keyExtractor={(r) => r.d.id}
        renderItem={renderItem}
        getItemLayout={layout}
        extraData={selectedId}
        initialNumToRender={10}
        windowSize={7}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.railContent}
        ItemSeparatorComponent={Separator}
        onScrollToIndexFailed={() => undefined}
      />
    </View>
  );
});

const Separator = () => <View style={{ height: GAP }} />;

/* ---------- Rows and the search list ---------- */

export const DRIVER_ROW_H = 64;

/** One driver in a list: picture, name, truck, status. */
export const DriverRow = memo(function DriverRow({ d, now, fmtSpeed, onPress }: { d: DriverItem; now: number; fmtSpeed: (kph: number) => string; onPress: (id: string) => void }) {
  const s = driverState(d, now, fmtSpeed);
  return (
    <Pressable onPress={() => onPress(d.id)} style={({ pressed }) => [styles.listRow, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${d.name}, ${s.label}${d.where ? "" : ", no position yet"}`}>
      <Avatar name={d.name} photo={photoOf(d)} size={40} ring={TONES[s.tone].color} />
      <View style={styles.listText}>
        <Text style={styles.listName} numberOfLines={1}>
          {d.name}
        </Text>
        <Text style={type.small} numberOfLines={1}>
          {d.vehicle?.name ?? "No truck"}
          {d.where ? "" : " · no position yet"}
        </Text>
      </View>
      <StatusPill label={s.label} tone={s.tone} />
    </Pressable>
  );
});

/** "Find a driver": search and status chips over every driver; picking one flies the map to them. */
export function DriverListSheet({ visible, drivers, filter, onFilter, now, fmtSpeed, onPick, onClose }: { visible: boolean; drivers: DriverItem[]; filter: DriverFilter; onFilter: (f: DriverFilter) => void; now: number; fmtSpeed: (kph: number) => string; onPick: (id: string) => void; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const chips = useMemo(() => driverChips(drivers, now), [drivers, now]);
  const rows = useMemo(() => filterDrivers(drivers, filter, search, now), [drivers, filter, search, now]);
  const close = () => {
    setSearch("");
    onClose();
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"} onRequestClose={close}>
      <SafeAreaView style={styles.sheet} edges={Platform.OS === "ios" ? ["bottom"] : ["top", "bottom"]}>
        <View style={styles.sheetHead}>
          <Text style={type.title} accessibilityRole="header">
            {driversTitle(drivers.length)}
          </Text>
          <Pressable onPress={close} hitSlop={8} style={styles.sheetClose} accessibilityRole="button" accessibilityLabel="Back to the map">
            <Ionicons name="close" size={22} color={colors.foreground} />
          </Pressable>
        </View>
        <View style={styles.sheetSearch}>
          <SearchBox value={search} onChangeText={setSearch} placeholder="Search name, phone or truck" label="Search drivers" />
        </View>
        <View>
          <FilterChipRow label="Show drivers" options={chips} value={filter} onChange={onFilter} style={styles.sheetChips} />
        </View>
        <FlatList
          data={rows}
          keyExtractor={(d) => d.id}
          renderItem={({ item }) => (
            <DriverRow
              d={item}
              now={now}
              fmtSpeed={fmtSpeed}
              onPress={(id) => {
                setSearch("");
                onPick(id);
              }}
            />
          )}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          getItemLayout={(_, index) => ({ length: DRIVER_ROW_H, offset: DRIVER_ROW_H * index, index })}
          contentContainerStyle={rows.length === 0 ? styles.emptyList : undefined}
          ListEmptyComponent={<EmptyState icon="search" title="Nothing matches" note="Try another name, phone, truck or status." />}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = themed(() => ({
  pin: { alignItems: "center" },
  pinRing: { alignItems: "center", justifyContent: "center", backgroundColor: "#ffffff", ...elevation.md },
  pinTag: { marginTop: 2, maxWidth: 156, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 7, backgroundColor: colors.background, ...elevation.sm },
  pinName: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.foreground },
  group: { minWidth: 36, height: 36, paddingHorizontal: 8, borderRadius: 18, borderWidth: 3, borderColor: "#ffffff", backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", ...elevation.md },
  groupText: { fontSize: 13, fontWeight: "800", color: "#ffffff", fontVariant: ["tabular-nums"] },
  rail: { position: "absolute", left: space.sm, width: DRIVER_RAIL_WIDTH, backgroundColor: colors.background, borderRadius: radius.xl + 2, ...elevation.md, overflow: "hidden" },
  railContent: { paddingVertical: 5, alignItems: "center" },
  railItem: { width: DRIVER_RAIL_WIDTH - 8, height: ITEM_H, alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 2, borderRadius: radius.lg, borderWidth: 2, borderColor: "transparent" },
  railOn: { borderColor: colors.primary },
  truckName: { color: colors.mutedForeground, fontSize: 10, maxWidth: DRIVER_RAIL_WIDTH - 10 },
  railName: { fontSize: 11, lineHeight: 14, fontWeight: "700", maxWidth: DRIVER_RAIL_WIDTH - 12 },
  listRow: { flexDirection: "row", alignItems: "center", gap: space.md, height: DRIVER_ROW_H, paddingHorizontal: space.lg },
  pressed: { opacity: 0.6 },
  listText: { flex: 1, minWidth: 0 },
  listName: { fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  sheet: { flex: 1, backgroundColor: colors.canvas },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: space.lg, paddingRight: space.sm, paddingTop: space.md },
  sheetClose: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  sheetSearch: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  sheetChips: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  emptyList: { flexGrow: 1 }
}));
