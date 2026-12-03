/**
 * Who drives this truck (F7), on the vehicle page: the driver with Change, or "Assign driver" when
 * nobody does. Picking opens a sheet of the company's drivers; a driver on another truck moves here.
 * Trailers need no driver.
 */
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../api";
import { Card } from "../components/kit";
import { Button } from "../components/ui";
import { colors, radius, space, themed, type } from "../theme";
import { loadsApi } from "./api";
import { driverState, type DriverItem } from "./model";
import { ToneChip } from "./parts";

export function DriverOfVehicle({ vehicle }: { vehicle: { id: string; name: string; type: string } }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [drivers, setDrivers] = useState<DriverItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => void loadsApi.drivers().then(setDrivers).catch(() => setDrivers([])), []);
  useEffect(load, [load]);

  if (vehicle.type === "trailer") return null;
  const current = drivers?.find((d) => d.vehicle?.id === vehicle.id) ?? null;

  async function assign() {
    if (!chosen) return;
    setSaving(true);
    try {
      await api.send(`drivers/${chosen}`, { method: "PATCH", body: { vehicleId: vehicle.id } });
      setOpen(false);
      setChosen(null);
      load();
    } catch (e) {
      Alert.alert("Couldn't assign the driver", e instanceof Error ? e.message : "Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={styles.icon}>
          <Ionicons name="person" size={18} color={colors.primary} />
        </View>
        <View style={styles.flex}>
          <Text style={type.caption}>Driver</Text>
          {current ? (
            <Pressable onPress={() => router.push({ pathname: "/driver-detail/[id]", params: { id: current.id } })} accessibilityRole="link">
              <Text style={type.rowTitle} numberOfLines={1}>{current.name}</Text>
            </Pressable>
          ) : (
            <Text style={type.rowTitle}>{drivers ? "No driver" : "…"}</Text>
          )}
        </View>
        {drivers ? (
          <Pressable onPress={() => setOpen(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel={current ? `Change the driver of ${vehicle.name}` : `Assign a driver to ${vehicle.name}`}>
            <ToneChip label={current ? "Change" : "Assign driver"} tone="brand" icon={current ? "swap-horizontal" : "add"} />
          </Pressable>
        ) : null}
      </View>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.scrim} onPress={() => setOpen(false)} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]}>
          <View style={styles.grab} />
          <Text style={type.title}>{`Who drives ${vehicle.name}?`}</Text>
          <ScrollView style={styles.list} contentContainerStyle={styles.listIn}>
            {[...(drivers ?? [])].sort((a, b) => Number(!!a.vehicle) - Number(!!b.vehicle)).map((d) => {
              const on = chosen === d.id;
              const elsewhere = d.vehicle && d.vehicle.id !== vehicle.id;
              return (
                <Pressable key={d.id} onPress={() => setChosen(d.id)} style={[styles.pick, on && styles.pickOn]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
                  <View style={styles.flex}>
                    <Text style={type.rowTitle} numberOfLines={1}>{d.name}</Text>
                    <Text style={type.small} numberOfLines={1}>{elsewhere ? `Drives ${d.vehicle!.name} · will move here` : d.vehicle?.id === vehicle.id ? "Drives this truck" : `No truck now · ${driverState(d).label}`}</Text>
                  </View>
                  <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={22} color={on ? colors.primary : colors.borderStrong} />
                </Pressable>
              );
            })}
            {drivers && drivers.length === 0 ? <Text style={type.small}>No drivers yet. Add them on the website.</Text> : null}
          </ScrollView>
          <Text style={type.caption}>Starts now. Trips and loads from now on show this driver.</Text>
          <Button title={chosen ? `Assign ${drivers?.find((d) => d.id === chosen)?.name.split(" ")[0] ?? ""}` : "Pick a driver"} icon="checkmark" disabled={!chosen} loading={saving} onPress={() => void assign()} />
        </View>
      </Modal>
    </Card>
  );
}

const styles = themed(() => ({
  card: { paddingVertical: space.md },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  flex: { flex: 1, minWidth: 0 },
  icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)" },
  sheet: { backgroundColor: colors.canvas, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.md, maxHeight: "80%" },
  grab: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  list: { flexGrow: 0 },
  listIn: { gap: space.sm },
  pick: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  pickOn: { borderColor: colors.primary, borderWidth: 2 }
}));
