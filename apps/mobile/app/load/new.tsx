import { Ionicons } from "@expo/vector-icons";
import { checkPhone } from "@rio-gps/core/phone";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, Text, View } from "react-native";
import { Card } from "@/components/kit";
import { PhoneField } from "@/components/PhoneField";
import { Button, ErrorNote, Field } from "@/components/ui";
import { loadsApi, type DriverLookup } from "@/loads/api";
import { driverState, type DriverItem } from "@/loads/model";
import { ToneChip } from "@/loads/parts";
import { AddStopButton, useExtraStops } from "@/loads/ExtraStops";
import { PlaceField, type PickedPlace } from "@/loads/PlaceField";
import { useRole } from "@/loads/RoleProvider";
import { useFleet } from "@/fleet/FleetProvider";
import { TimeField } from "@/loads/TimeField";
import { colors, radius, space, themed, type } from "@/theme";

/** Next free load number from the ones in use: "L-2062" after "L-2061". */
function nextReference(refs: string[], prefix: string): string {
  let best: { pre: string; n: number; width: number } | null = null;
  for (const r of refs) {
    const m = /^(.*?)(\d+)$/.exec(r.trim());
    if (!m) continue;
    const n = Number(m[2]);
    if (!best || n > best.n) best = { pre: m[1]!, n, width: m[2]!.length };
  }
  return best ? `${best.pre}${String(best.n + 1).padStart(best.width, "0")}` : `${prefix}1001`;
}

/**
 * New load, short form (F5 carriers, B4 brokers). Carriers pick one of their drivers (the truck's
 * tracker follows the load when the driver has a truck with one). Brokers type any driver's
 * mobile number: a driver on RIO GPS gets it in the app, anyone else gets a text.
 */
export default function NewLoadScreen() {
  const router = useRouter();
  const { role } = useRole();
  const { units } = useFleet();
  const broker = role === "broker";
  const params = useLocalSearchParams<{ driver?: string }>();

  const [drivers, setDrivers] = useState<DriverItem[] | null>(null);
  const [driverId, setDriverId] = useState<string | null>(params.driver ?? null);
  const [picking, setPicking] = useState(false);
  const [mode, setMode] = useState<"vehicle" | "phone">("vehicle");
  const [phone, setPhone] = useState("");
  const [lookup, setLookup] = useState<DriverLookup | null>(null);
  const [reference, setReference] = useState("");
  const [customer, setCustomer] = useState("");
  const [pickupNumber, setPickupNumber] = useState("");
  const [deliveryNumber, setDeliveryNumber] = useState("");
  const [carrier, setCarrier] = useState("");
  const extra = useExtraStops();
  const [pickup, setPickup] = useState<PickedPlace | null>(null);
  const [delivery, setDelivery] = useState<PickedPlace | null>(null);
  const [pickupAt, setPickupAt] = useState<Date | null>(null);
  const [apptAt, setApptAt] = useState<Date | null>(null);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void loadsApi
      .list("all")
      .then((ls) => setReference((r) => r || nextReference(ls.map((l) => l.reference), broker ? "NL-" : "L-")))
      .catch(() => setReference((r) => r || (broker ? "NL-1001" : "L-1001")));
    if (!broker)
      void loadsApi
        .drivers()
        .then((ds) => {
          setDrivers(ds);
          // A free driver first: on the map with no load, then any with no load, then the first.
          setDriverId((cur) => cur ?? ds.find((d) => !d.load && d.app.state === "sharing")?.id ?? ds.find((d) => !d.load)?.id ?? ds[0]?.id ?? null);
        })
        .catch(() => setDrivers([]));
  }, [broker]);

  const driver = useMemo(() => drivers?.find((d) => d.id === driverId) ?? null, [drivers, driverId]);
  const hasTracker = !!driver?.vehicle?.deviceId;
  useEffect(() => setMode(hasTracker ? "vehicle" : "phone"), [hasTracker]);

  // Broker: who is this number? (on RIO GPS → the app; else a text)
  const e164 = useMemo(() => {
    const c = checkPhone(phone);
    return c.ok ? c.e164 : null;
  }, [phone]);
  useEffect(() => {
    setLookup(null);
    if (!broker || !e164) return;
    const t = setTimeout(() => void loadsApi.lookup(e164).then(setLookup).catch(() => setLookup(null)), 400);
    return () => clearTimeout(t);
  }, [broker, e164]);

  async function create() {
    setError(null);
    if (!reference.trim()) return setError("Enter a load number.");
    if (extra.incomplete) return setError("Choose an address for every stop.");
    if (!pickup || !delivery) return setError("Choose the pickup and the delivery.");
    if (broker && !e164) return setError("Enter the driver's mobile number.");
    if (!broker && !driver) return setError("Choose a driver.");
    if (!broker && mode === "phone" && !driver?.phone) return setError(`${driver?.name ?? "This driver"} has no mobile number. Add it on the website, or follow the truck's tracker.`);
    setSaving(true);
    try {
      const r = await loadsApi.create({
        reference: reference.trim(),
        customerName: customer.trim() || null,
        pickupNumber: pickupNumber.trim() || null,
        deliveryNumber: deliveryNumber.trim() || null,
        carrierName: broker ? carrier.trim() || null : null,
        driverName: broker ? (lookup?.name ?? null) : driver!.name,
        driverPhone: broker ? e164 : driver!.phone,
        notes: notes.trim() || null,
        intermediateStops: extra.payload(),
        pickup: { ...pickup, appointmentAt: pickupAt?.toISOString() ?? null },
        delivery: { ...delivery, appointmentAt: apptAt?.toISOString() ?? null },
        trackingMode: broker ? "phone" : mode,
        vehicleId: !broker && mode === "vehicle" ? driver!.vehicle!.id : null,
        // Never texted from our number: the dispatcher sends the link from their own phone.
        sendInvite: false
      });
      router.replace({ pathname: "/load/[id]", params: { id: r.id } });
      if (r.share && !r.hasApp && r.share.message) void Share.share({ message: r.share.message }).catch(() => undefined);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Couldn't create the load.";
      setError(msg);
      Alert.alert("Couldn't create the load", msg);
    } finally {
      setSaving(false);
    }
  }

  const who = broker ? (lookup?.onRio ? "the driver's app" : "the driver") : (driver?.name.split(" ")[0] ?? "the driver");

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen
        options={{
          title: "New load",
          headerLeft: () => (
            <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel">
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
          )
        }}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {broker ? (
          <>
            <Text style={styles.step}>1 · Who drives it</Text>
            <PhoneField label="Driver's mobile number" value={phone} onChangeText={setPhone} />
            {e164 ? (
              <Card style={[styles.lookup, lookup?.onRio ? styles.lookupOk : null]}>
                <View style={styles.row}>
                  <Ionicons name={lookup?.onRio ? "checkmark-circle" : "chatbubble-ellipses-outline"} size={22} color={lookup?.onRio ? colors.success : colors.mutedForeground} />
                  <Text style={[type.rowTitle, styles.flex]}>{lookup ? (lookup.onRio ? `${lookup.name ?? "Driver"} · on RIO GPS` : "Not on RIO GPS yet") : "Checking the number…"}</Text>
                </View>
                <Text style={type.small}>{lookup?.onRio ? (lookup.appNow === false ? "Signed out right now. The load waits in their app until they sign in; send them the app link to remind them." : "They get the load in the app and tap Accept. You see them once they accept.") : "After you create it, send them the app link from your phone (Messages or WhatsApp). They install RIO GPS and tap Accept."}</Text>
              </Card>
            ) : null}
            <Field label="Carrier (optional)" value={carrier} onChangeText={setCarrier} placeholder="Company that hauls it" icon="business-outline" />
            <Text style={styles.step}>2 · Where and when</Text>
          </>
        ) : (
          <Card style={styles.driverCard}>
            {driver ? (
              <Pressable onPress={() => setPicking((p) => !p)} style={styles.row} accessibilityRole="button" accessibilityLabel={`Driver ${driver.name}. Change`}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initials(driver.name)}</Text>
                </View>
                <View style={styles.flex}>
                  <Text style={type.rowTitle}>{driver.name}</Text>
                  <Text style={type.small} numberOfLines={1}>{[driver.vehicle?.name, driverState(driver, Date.now(), (k) => units.fmtSpeed(k)).label].filter(Boolean).join(" · ")}</Text>
                </View>
                <ToneChip label={picking ? "Close" : "Change"} tone="brand" icon={picking ? "chevron-up" : "chevron-down"} />
              </Pressable>
            ) : (
              <Text style={type.small}>{drivers === null ? "Loading your drivers…" : "No drivers yet. Add one on the website."}</Text>
            )}
            {picking && drivers
              ? [...drivers].sort((a, b) => Number(!!a.load) - Number(!!b.load)).map((d) => (
                  <Pressable
                    key={d.id}
                    onPress={() => {
                      setDriverId(d.id);
                      setPicking(false);
                    }}
                    style={({ pressed }) => [styles.pickRow, d.id === driverId && styles.pickOn, pressed && styles.pickOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: d.id === driverId }}
                  >
                    <Text style={[type.rowTitle, styles.flex]} numberOfLines={1}>{d.name}</Text>
                    <Text style={type.caption} numberOfLines={1}>{d.load ? `On ${d.load.reference}` : (d.vehicle?.name ?? "No truck")}</Text>
                  </Pressable>
                ))
              : null}
          </Card>
        )}

        <Field label="Load #" value={reference} onChangeText={setReference} autoCapitalize="characters" />
        <Field label="Customer (optional)" value={customer} onChangeText={setCustomer} placeholder="Who the load is for" icon="business-outline" />
        <PlaceField label={extra.pickupCount > 1 ? "Pickup 1" : "Pickup"} value={pickup} onChange={setPickup} />
        <TimeField label="Pickup time" place={pickup} value={pickupAt} onChange={setPickupAt} />
        <Field label={extra.pickupCount > 1 ? "Pickup 1 number (optional)" : "Pickup number (optional)"} value={pickupNumber} onChangeText={setPickupNumber} placeholder="PO, pickup #" autoCapitalize="characters" />
        {extra.pickupsEditor}
        {extra.deliveriesEditor}
        <PlaceField label={extra.deliveryCount > 1 ? `Delivery ${extra.deliveryCount} (final)` : "Final delivery"} value={delivery} onChange={setDelivery} near={pickup} />
        <TimeField label="Delivery appointment" place={delivery} value={apptAt} onChange={setApptAt} />
        <Field label={extra.deliveryCount > 1 ? `Delivery ${extra.deliveryCount} number (optional)` : "Delivery number (optional)"} value={deliveryNumber} onChangeText={setDeliveryNumber} placeholder="Delivery #, appt #" autoCapitalize="characters" />
        {extra.deliveriesEditor !== null ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm }}>
            {!extra.full && (
              <AddStopButton
                kind="delivery"
                onPress={() => {
                  extra.addDelivery({ place: delivery, at: apptAt, number: deliveryNumber });
                  setDelivery(null);
                  setApptAt(null);
                  setDeliveryNumber("");
                }}
              />
            )}
            {extra.deliveryCount > 1 && (
              <Text
                accessibilityRole="button"
                style={[type.small, { color: colors.mutedForeground, fontWeight: "700", padding: space.sm }]}
                onPress={() => {
                  const prev = extra.popDelivery();
                  if (!prev) return;
                  setDelivery(prev.place);
                  setApptAt(prev.at);
                  setDeliveryNumber(prev.number ?? "");
                }}
              >
                Remove last delivery
              </Text>
            )}
          </View>
        ) : null}

        {!broker && driver ? (
          <>
            <Text style={styles.small}>How we follow this load</Text>
            <View style={styles.pair}>
              <Choice icon="bus-outline" label="Truck tracker" on={mode === "vehicle"} disabled={!hasTracker} onPress={() => setMode("vehicle")} />
              <Choice icon="phone-portrait-outline" label="Driver's phone" on={mode === "phone"} onPress={() => setMode("phone")} />
            </View>
            {!hasTracker ? <Text style={type.caption}>{driver.vehicle ? `${driver.vehicle.name} has no tracker, so the driver's phone follows this load.` : "No truck for this driver: the phone follows this load."}</Text> : null}
          </>
        ) : null}

        <Field label={`Note for ${broker ? "the driver" : (driver?.name.split(" ")[0] ?? "the driver")} (optional)`} value={notes} onChangeText={setNotes} placeholder="Dock 4, call 15 min before" multiline />
        {error ? <ErrorNote text={error} /> : null}
        <Button title={`Create & send to ${who}`} icon="send" loading={saving} onPress={() => void create()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Choice({ icon, label, on, disabled, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; on: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.choice, on && styles.choiceOn, disabled && styles.off]} accessibilityRole="radio" accessibilityState={{ selected: on, disabled }}>
      <Ionicons name={icon} size={17} color={on ? colors.primary : colors.foreground} />
      <Text style={[styles.choiceText, on && { color: colors.primary }]}>{label}</Text>
    </Pressable>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 },
  step: { ...type.label, marginTop: space.xs },
  small: { fontSize: 12, fontWeight: "700", color: colors.mutedForeground },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  pair: { flexDirection: "row", gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  flex2: { flex: 1.6, minWidth: 0 },
  driverCard: { gap: space.sm, paddingVertical: space.sm + 2 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  avatarText: { color: colors.primaryForeground, fontWeight: "800", fontSize: 14 },
  pickRow: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 46, paddingHorizontal: space.sm, borderRadius: radius.md },
  pickOn: { backgroundColor: colors.primarySoft },
  lookup: { gap: space.sm },
  lookupOk: { borderColor: colors.success, borderWidth: 2 },
  choice: { flex: 1, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  choiceOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  choiceText: { fontSize: 14, fontWeight: "700", color: colors.foreground },
  off: { opacity: 0.45 },
  cancel: { fontSize: 15, color: colors.foreground, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: "hidden", backgroundColor: colors.muted }
}));
