/**
 * The strip of vehicles down the left of the live map (owner's reference, F9): each vehicle's
 * picture in its status colour and its unit number. Tap one to fly to it; the chosen one is
 * highlighted. Scrolls when the fleet is longer than the screen.
 */
import { memo, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { VehicleAvatar } from "../components/kit";
import { PressableScale } from "../components/motion";
import { displayName, fleetState, STATE_META, type FleetDevice } from "../fleet/model";
import { colors, elevation, ink, radius, softTint, space, themed } from "../theme";
import { railLabel, railOrder } from "./railModel";

export const RAIL_WIDTH = 72;

export const VehicleRail = memo(function VehicleRail({ devices, selectedId, onPick, now, top, bottom }: { devices: FleetDevice[]; selectedId: string | null; onPick: (deviceId: string) => void; now: number; top: number; bottom: number }) {
  const list = useMemo(() => railOrder(devices, displayName), [devices]);
  if (list.length === 0) return null;
  return (
    <View style={[styles.rail, { top, bottom }]} accessibilityRole="list" accessibilityLabel="Vehicles">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        {list.map((d) => {
          const on = d.deviceId === selectedId;
          const name = displayName(d);
          const state = fleetState(d, now);
          const meta = STATE_META[state];
          return (
            <PressableScale
              key={d.deviceId}
              onPress={() => onPick(d.deviceId)}
              scaleTo={0.92}
              style={[styles.item, { backgroundColor: softTint(meta.color, meta.soft) }, on && styles.itemOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${name}, ${meta.label}`}
            >
              <VehicleAvatar type={d.vehicle?.type} state={state} size={44} />
              <Text style={[styles.label, { color: ink(meta.color) }]} numberOfLines={1}>{railLabel(name)}</Text>
            </PressableScale>
          );
        })}
      </ScrollView>
    </View>
  );
});

const styles = themed(() => ({
  rail: { position: "absolute", left: space.sm, width: RAIL_WIDTH, backgroundColor: colors.background, borderRadius: radius.xl + 2, ...elevation.md, overflow: "hidden" },
  content: { paddingVertical: 6, gap: 5, alignItems: "center" },
  item: { width: RAIL_WIDTH - 12, alignItems: "center", gap: 3, paddingVertical: 7, borderRadius: radius.lg, borderWidth: 2, borderColor: "transparent" },
  itemOn: { borderColor: colors.primary },
  label: { fontSize: 14, fontWeight: "800", maxWidth: RAIL_WIDTH - 16 }
}));
