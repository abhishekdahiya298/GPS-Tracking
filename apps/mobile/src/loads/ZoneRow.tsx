/**
 * The stop's time zone (N4): worked out from the address, shown as "Time zone: EST · from the
 * address", and changeable for the places where the address alone gets it wrong (a border town,
 * a yard that keeps its head office's clock). Times on the stop are entered and shown in it.
 */
import { Ionicons } from "@expo/vector-icons";
import { stopZone } from "@rio-gps/core/stop-time";
import { NORTH_AMERICA_ZONES, zoneAbbr } from "@rio-gps/core/timezones";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { OptionSheet, type SheetOption } from "../components/OptionSheet";
import { useCompanyTimeZone } from "../fleet/FleetProvider";
import { haptic } from "../haptics";
import { colors, radius, space, themed } from "../theme";
import type { StopPlace } from "./stops";

const AUTO = "auto";

export function ZoneRow({ name, place, at, onChange }: { name: string; place: StopPlace | null; at: Date | null; onChange: (timeZone: string | null) => void }) {
  const company = useCompanyTimeZone();
  const [open, setOpen] = useState(false);
  // Abbreviations follow the stop's date (EST in winter, EDT in summer); today when no time is set.
  const atMs = at?.getTime();
  const when = useMemo(() => atMs ?? Date.now(), [atMs]);
  const fromAddress = stopZone(place ? { latitude: place.latitude, longitude: place.longitude } : null, company || undefined);
  const chosen = place?.timeZone ?? null;
  const zone = chosen ?? fromAddress;
  const options = useMemo<SheetOption<string>[]>(
    () => [
      { value: AUTO, label: `From the address · ${zoneAbbr(fromAddress, when)}`, note: "Recommended. Follows the stop's address.", icon: "location-outline" },
      ...NORTH_AMERICA_ZONES.filter((z) => z.region !== "Other").map((z) => ({ value: z.id, label: `${zoneAbbr(z.id, when)} · ${z.label}`, note: z.region }))
    ],
    [fromAddress, when]
  );
  if (!place) return null;
  return (
    <View>
      <Pressable
        onPress={() => {
          haptic.tap();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`${name} time zone: ${zoneAbbr(zone, when)}${chosen ? ", chosen by you" : ", from the address"}. Change`}
      >
        <Ionicons name="globe-outline" size={16} color={colors.mutedForeground} />
        <Text style={styles.text} numberOfLines={1}>{`Time zone: ${zoneAbbr(zone, when)}`}</Text>
        <Text style={styles.sub} numberOfLines={1}>{chosen ? "chosen by you" : "from the address"}</Text>
        <Text style={styles.change}>Change</Text>
      </Pressable>
      <OptionSheet visible={open} title={`${name} time zone`} note="Times on this stop are entered and shown in this zone." options={options} value={chosen ?? AUTO} onPick={(v) => onChange(v === AUTO ? null : v)} onClose={() => setOpen(false)} />
    </View>
  );
}

const styles = themed(() => ({
  row: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  pressed: { opacity: 0.6 },
  text: { fontSize: 13, lineHeight: 18, fontWeight: "700", color: colors.foreground },
  sub: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.mutedForeground },
  change: { fontSize: 13, lineHeight: 18, fontWeight: "700", color: colors.primary }
}));
