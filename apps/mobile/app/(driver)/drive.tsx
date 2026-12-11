import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusPill } from "@/components/chips";
import { DriveMap } from "@/driver/DriveMap";
import { navigateTo, useDriverData } from "@/driver/DriverData";
import { useDriverSession } from "@/driver/DriverSession";
import { driverStop, currentLoad, driveMarkers, loadStage, placeName } from "@/driver/model";
import { colors, elevation, space, themed } from "@/theme";

/** The phone's own position while this screen is open (the last known fix, then a fresh one). */
function usePhoneFix(on: boolean) {
  const [fix, setFix] = useState<{ latitude: number; longitude: number; at: number | null } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!on) return;
      let live = true;
      const read = async () => {
        const last = await Location.getLastKnownPositionAsync().catch(() => null);
        if (live && last) setFix({ latitude: last.coords.latitude, longitude: last.coords.longitude, at: Number.isFinite(last.timestamp) ? last.timestamp : null });
        const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
        if (live && now) setFix({ latitude: now.coords.latitude, longitude: now.coords.longitude, at: Number.isFinite(now.timestamp) ? now.timestamp : Date.now() });
      };
      void read();
      const t = setInterval(() => void read(), 30_000);
      return () => {
        live = false;
        clearInterval(t);
      };
    }, [on])
  );
  return fix;
}

/** Map (D10): me on the map and the next stop, with Navigate. */
export default function Drive() {
  const insets = useSafeAreaInsets();
  const data = useDriverData();
  const { state } = useDriverSession();
  const me = state.status === "signedIn" ? state.me : null;
  const load = currentLoad(data.loads ?? [], { vehicleId: me?.vehicle?.id, companyId: me?.vehicle?.company?.id ?? me?.company.id });
  const st = load ? loadStage(load.status) : null;
  const s = load ? driverStop(load) : null;
  const sharing = data.permission !== "off" && data.locationEnabled;
  const fix = usePhoneFix(sharing);
  // Truck-tracked load: the truck's position first ("Truck 101"), You only from a fresh phone fix.
  const nextStop = s && st?.next ? { lat: s.lat, lon: s.lon, kind: s.kind, title: placeName(s) } : null;
  const markers = driveMarkers(load, fix, data.loads ?? [], nextStop, Date.now(), me?.vehicle ? { id: me.vehicle.id, name: me.vehicle.name } : null);
  return (
    <View style={styles.screen}>
      <DriveMap main={markers.main} you={markers.you} fit={markers.fit} stop={nextStop} />
      {/* Owner decision 2026-12-10: say nothing while location is on; only "Location is off" when it's off. */}
      {sharing ? null : (
        <View style={[styles.chip, { top: insets.top + space.sm }]}>
          <StatusPill meaning="location_off" label="Location is off" />
        </View>
      )}
      {s && st?.next && load ? (
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={[styles.icon, { backgroundColor: s.kind === "pickup" ? "#c8e8d2" : "#f6cdcd" }]}>
              <Ionicons name="location" size={20} color={s.kind === "pickup" ? "#136c35" : "#ad1f1f"} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.label}>
                NEXT STOP · {s.kind === "pickup" ? "PICKUP" : "DELIVERY"} · {load.reference}
              </Text>
              <Text style={styles.name}>{placeName(s)}</Text>
              <Text style={styles.addr} numberOfLines={1}>
                {s.address}
              </Text>
            </View>
          </View>
          <Pressable onPress={() => navigateTo(s.lat, s.lon, placeName(s))} style={styles.nav} accessibilityRole="button">
            <Ionicons name="navigate" size={18} color="#ffffff" />
            <Text style={styles.navText}>Navigate</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.canvas },
  flex: { flex: 1 },
  chip: { position: "absolute", left: space.lg, padding: 6, borderRadius: 99, backgroundColor: colors.background, ...elevation.md },
  card: { position: "absolute", left: space.md, right: space.md, bottom: space.md, gap: space.md, padding: 14, borderRadius: 18, backgroundColor: colors.background, ...elevation.lg },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 11, fontWeight: "800", letterSpacing: 0.4, color: colors.mutedForeground },
  name: { fontSize: 16, fontWeight: "700", color: colors.foreground },
  addr: { fontSize: 13, color: colors.mutedForeground },
  nav: { height: 48, borderRadius: 14, backgroundColor: colors.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  navText: { fontSize: 15, fontWeight: "700", color: "#ffffff" }
}));
