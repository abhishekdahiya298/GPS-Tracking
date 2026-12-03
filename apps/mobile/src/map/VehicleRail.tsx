/**
 * The strip of vehicles down the left of the live map (owner's reference, F9): each vehicle's
 * colour picture on its status tint, its unit number and its name. Tap one to fly to it; the chosen one is
 * highlighted. Scrolls when the fleet is longer than the screen.
 */
import { memo, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { VehiclePicture } from "../components/kit";
import { PressableScale } from "../components/motion";
import { displayName, fleetState, STATE_META, type FleetDevice } from "../fleet/model";
import { colors, elevation, ink, radius, softTint, space, themed } from "../theme";
import { railLabel, railName, railOrder } from "./railModel";

export const RAIL_WIDTH = 64;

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
              <VehiclePicture type={d.vehicle?.type} state={state} width={48} height={34} />
              <Text style={[styles.label, { color: ink(meta.color) }]} numberOfLines={1}>{railLabel(name)}</Text>
              {railName(name) ? <Text style={styles.name} numberOfLines={2}>{railName(name)}</Text> : null}
            </PressableScale>
          );
        })}
      </ScrollView>
    </View>
  );
});

const styles = themed(() => ({
  rail: { position: "absolute", left: space.sm, width: RAIL_WIDTH, backgroundColor: colors.background, borderRadius: radius.xl + 2, ...elevation.md, overflow: "hidden" },
  content: { paddingVertical: 5, gap: 4, alignItems: "center" },
  item: { width: RAIL_WIDTH - 8, alignItems: "center", gap: 1, paddingTop: 4, paddingBottom: 5, paddingHorizontal: 2, borderRadius: radius.lg, borderWidth: 2, borderColor: "transparent" },
  itemOn: { borderColor: colors.primary },
  label: { fontSize: 13, fontWeight: "800", marginTop: 2 },
  name: { fontSize: 9.5, lineHeight: 11, fontWeight: "600", color: colors.foreground, textAlign: "center" }
}));
