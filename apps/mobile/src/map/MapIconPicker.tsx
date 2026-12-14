import { Image, Text, View } from "react-native";
import { Card, Segmented } from "@/components/kit";
import { PressableScale } from "@/components/motion";
import { haptic } from "@/haptics";
import { colors, radius, space, themed, type } from "@/theme";
import { hasOwnIconPrefs, resetIconPrefs, setIconPrefs, useIconPrefs } from "./iconPrefs";
import { iconName, type IconStyle } from "./model";
import { fleetFrames } from "./liveFrames";
import { MAP_ICONS } from "./sprites";

const STYLES: ReadonlyArray<{ value: IconStyle; label: string }> = [
  { value: "photo", label: "Photo" },
  { value: "top", label: "Live 3D" },
];

/** Account → Map icons: how vehicles look on the maps. Kept on this phone; the map redraws at once. */
export function MapIconPicker() {
  const prefs = useIconPrefs();
  return (
    <Card style={styles.card}>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Map icon style">
        {STYLES.map((s) => {
          const on = prefs.style === s.value;
          const img = s.value === "top" ? fleetFrames["truck-moving-3"] : MAP_ICONS[iconName("truck", "moving", { style: s.value, color: prefs.color })];
          return (
            <PressableScale
              key={s.value}
              onPress={() => {
                haptic.tap();
                setIconPrefs({ style: s.value });
              }}
              scaleTo={0.95}
              outerStyle={styles.slot}
              style={[styles.option, on && styles.optionOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={s.label}
            >
              <View style={styles.preview}>{img ? <Image source={img} style={s.value === "top" ? styles.top : styles.pin} resizeMode="contain" /> : null}</View>
              <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1}>{s.label}</Text>
            </PressableScale>
          );
        })}
      </View>
      {prefs.style !== "top" ? (
        <Segmented
          label="Icon colour"
          value={prefs.color}
          onChange={(color) => setIconPrefs({ color })}
          options={[
            { value: "status", label: "By status" },
            { value: "type", label: "By vehicle type" }
          ]}
        />
      ) : null}
      <Text style={type.caption}>
        {hasOwnIconPrefs() ? "Your own choice on this phone. " : "Using the default set by RIO GPS. "}
        Vehicles show as dots only when the whole continent is in view.
      </Text>
      {hasOwnIconPrefs() ? (
        <PressableScale onPress={() => resetIconPrefs()} style={styles.reset} accessibilityRole="button">
          <Text style={styles.resetText}>Use the default</Text>
        </PressableScale>
      ) : null}
    </Card>
  );
}

const styles = themed(() => ({
  card: { gap: space.md },
  row: { flexDirection: "row", gap: space.sm },
  slot: { flex: 1 },
  option: { alignItems: "center", gap: 4, paddingVertical: space.sm, borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.muted },
  optionOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  preview: { height: 52, alignItems: "center", justifyContent: "center" },
  pin: { width: 40, height: 50 },
  top: { width: 55, height: 52 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: "600", color: colors.mutedForeground },
  labelOn: { color: colors.primary, fontWeight: "700" },
  reset: { alignSelf: "flex-start", minHeight: 32, justifyContent: "center" },
  resetText: { fontSize: 14, fontWeight: "700", color: colors.primary }
}));
