/**
 * The strip of vehicles down the left of the live map (owner's reference, F9): each vehicle's
 * colour picture on its status tint, its unit number and its name. Tap one to fly to it; the chosen one is
 * highlighted. Scrolls when the fleet is longer than the screen.
 */
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { FlatList, Text, View } from "react-native";
import { VehiclePicture } from "../components/kit";
import { PressableScale } from "../components/motion";
import { displayName, fleetState, STATE_META, type FleetDevice } from "../fleet/model";
import { colors, elevation, ink, radius, softTint, space, themed } from "../theme";
import { railLabel, railName, railOrder } from "./railModel";

export const RAIL_WIDTH = 64;
/** Every item is the same height so a long fleet scrolls without measuring (2,000 trucks stay smooth). */
const ITEM_H = 84;
const GAP = 4;
const STRIDE = ITEM_H + GAP;

const RailItem = memo(function RailItem({ device, on, state, onPick }: { device: FleetDevice; on: boolean; state: ReturnType<typeof fleetState>; onPick: (deviceId: string) => void }) {
  const name = displayName(device);
  const meta = STATE_META[state];
  const sub = railName(name);
  return (
    <PressableScale
      onPress={() => onPick(device.deviceId)}
      scaleTo={0.92}
      style={[styles.item, { backgroundColor: softTint(meta.color, meta.soft) }, on && styles.itemOn]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${name}, ${meta.label}`}
    >
      <VehiclePicture type={device.vehicle?.type} state={state} width={48} height={34} />
      <Text style={[styles.label, { color: ink(meta.color) }]} numberOfLines={1}>{railLabel(name)}</Text>
      {sub ? <Text style={styles.name} numberOfLines={2}>{sub}</Text> : null}
    </PressableScale>
  );
});

export const VehicleRail = memo(function VehicleRail({ devices, selectedId, onPick, now, top, bottom }: { devices: FleetDevice[]; selectedId: string | null; onPick: (deviceId: string) => void; now: number; top: number; bottom: number }) {
  const list = useMemo(() => railOrder(devices, displayName), [devices]);
  const ref = useRef<FlatList<FleetDevice>>(null);
  // Picked on the map: bring that vehicle into view on the rail too.
  useEffect(() => {
    if (!selectedId) return;
    const i = list.findIndex((d) => d.deviceId === selectedId);
    if (i >= 0) ref.current?.scrollToIndex({ index: i, viewPosition: 0.4, animated: true });
  }, [selectedId, list]);
  const renderItem = useCallback(({ item }: { item: FleetDevice }) => <RailItem device={item} on={item.deviceId === selectedId} state={fleetState(item, now)} onPick={onPick} />, [selectedId, now, onPick]);
  const layout = useCallback((_: unknown, index: number) => ({ length: STRIDE, offset: 5 + STRIDE * index, index }), []);
  if (list.length === 0) return null;
  return (
    <View style={[styles.rail, { top, bottom }]} accessibilityRole="list" accessibilityLabel="Vehicles">
      <FlatList
        ref={ref}
        data={list}
        keyExtractor={(d) => d.deviceId}
        renderItem={renderItem}
        getItemLayout={layout}
        extraData={`${selectedId}:${now}`}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={7}
        removeClippedSubviews
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        ItemSeparatorComponent={Separator}
        onScrollToIndexFailed={() => undefined}
      />
    </View>
  );
});

const Separator = () => <View style={{ height: GAP }} />;

const styles = themed(() => ({
  rail: { position: "absolute", left: space.sm, width: RAIL_WIDTH, backgroundColor: colors.background, borderRadius: radius.xl + 2, ...elevation.md, overflow: "hidden" },
  content: { paddingVertical: 5, alignItems: "center" },
  item: { width: RAIL_WIDTH - 8, height: ITEM_H, alignItems: "center", gap: 1, paddingTop: 4, paddingBottom: 5, paddingHorizontal: 2, borderRadius: radius.lg, borderWidth: 2, borderColor: "transparent" },
  itemOn: { borderColor: colors.primary },
  label: { fontSize: 13, fontWeight: "800", marginTop: 2 },
  name: { fontSize: 9.5, lineHeight: 11, fontWeight: "600", color: colors.foreground, textAlign: "center" }
}));
