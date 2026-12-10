/**
 * Change driver (F4, carriers): give a load that hasn't ended to another of the company's drivers,
 * like the website's Change driver. Before pickup the load follows the new driver's truck tracker
 * when they have one, else their phone; under way it keeps how it is followed (changeDriverPlan).
 */
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError } from "../api";
import { Button, ErrorNote } from "../components/ui";
import { colors, radius, space, themed, type } from "../theme";
import { loadsApi } from "./api";
import { changeDriverPlan, currentLoad, isLoadDriver, pendingRequest } from "./carrierModel";
import type { DriverItem, LoadSummary } from "./model";

export function ChangeDriverSheet({ visible, load, onClose, onDone }: { visible: boolean; load: LoadSummary; onClose: () => void; onDone: (name: string) => void }) {
  const insets = useSafeAreaInsets();
  const [drivers, setDrivers] = useState<DriverItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setChosen(null);
    setError(null);
    setListError(null);
    let live = true;
    loadsApi
      .drivers()
      .then((ds) => live && setDrivers(ds))
      .catch((e) => live && setListError(e instanceof ApiError ? e.message : "Couldn't load your drivers. Check your connection."));
    return () => {
      live = false;
    };
  }, [visible]);

  const rows = useMemo(
    () =>
      [...(drivers ?? [])]
        .filter((d) => d.status === "active" && d.link.state === "active")
        .map((d) => ({ d, now: isLoadDriver(load, d), free: !currentLoad(d) && !pendingRequest(d) }))
        .sort((a, b) => Number(b.now) - Number(a.now) || Number(b.free) - Number(a.free) || a.d.name.localeCompare(b.d.name)),
    [drivers, load]
  );
  const pick = rows.find((r) => r.d.id === chosen)?.d ?? null;
  const plan = pick ? changeDriverPlan(load, pick) : null;

  async function save() {
    if (!pick || !plan?.patch) return;
    setSaving(true);
    setError(null);
    try {
      await loadsApi.update(load.id, plan.patch);
      onDone(pick.name);
      onClose();
    } catch (e) {
      // The server says why in words ("How a load is tracked can only change before pickup").
      setError(e instanceof ApiError ? e.message : "Couldn't change the driver. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]} accessibilityViewIsModal>
        <View style={styles.grab} />
        <View style={styles.head}>
          <Text style={[type.title, styles.flex]} accessibilityRole="header">{`Change driver · ${load.reference}`}</Text>
          <Pressable onPress={onClose} hitSlop={8} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
            <Ionicons name="close" size={22} color={colors.mutedForeground} />
          </Pressable>
        </View>
        <ScrollView style={styles.list} contentContainerStyle={styles.listIn}>
          {listError ? <ErrorNote text={listError} /> : null}
          {!drivers && !listError ? <Text style={type.small}>Loading drivers…</Text> : null}
          {drivers && rows.length === 0 ? <Text style={type.small}>No drivers yet. Add them on the website.</Text> : null}
          {rows.map(({ d, now, free }) => {
            const on = chosen === d.id;
            const busyWith = currentLoad(d)?.reference ?? pendingRequest(d)?.reference ?? null;
            return (
              <Pressable key={d.id} disabled={now} onPress={() => setChosen(d.id)} style={[styles.pick, on && styles.pickOn, now && styles.pickNow]} accessibilityRole="radio" accessibilityState={{ selected: on, disabled: now }}>
                <View style={styles.flex}>
                  <Text style={type.rowTitle} numberOfLines={2}>{now ? `${d.name} · now` : d.name}</Text>
                  <Text style={type.small} numberOfLines={1}>{[d.vehicle?.name ?? "No truck", free ? "free now" : busyWith ? `on ${busyWith}` : null].filter(Boolean).join(" · ")}</Text>
                </View>
                {now ? null : <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={22} color={on ? colors.primary : colors.borderStrong} />}
              </Pressable>
            );
          })}
        </ScrollView>
        {plan ? <Text style={plan.patch ? type.caption : [type.caption, styles.warn]}>{plan.note}</Text> : null}
        {error ? <ErrorNote text={error} /> : null}
        <Button title={pick ? `Give it to ${pick.name.split(" ")[0]}` : "Pick a driver"} icon="swap-horizontal" disabled={!plan?.patch} loading={saving} onPress={() => void save()} />
      </View>
    </Modal>
  );
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)" },
  sheet: { backgroundColor: colors.canvas, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.md, maxHeight: "80%" },
  grab: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: -10 },
  list: { flexGrow: 0 },
  listIn: { gap: space.sm },
  pick: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  pickOn: { borderColor: colors.primary, borderWidth: 2 },
  pickNow: { opacity: 0.7 },
  warn: { color: colors.danger }
}));
