import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { ApiError } from "@/api";
import { Loading } from "@/components/kit";
import { Button, ErrorNote, Field } from "@/components/ui";
import { loadsApi } from "@/loads/api";
import { isEnded, type LoadStop } from "@/loads/model";
import { AddStopButton, useExtraStops } from "@/loads/ExtraStops";
import { PlaceField, type PickedPlace } from "@/loads/PlaceField";
import { TimeField } from "@/loads/TimeField";
import { colors, space, themed, type } from "@/theme";

const placeOf = (s: LoadStop): PickedPlace => ({ name: s.name, address: s.address, latitude: s.latitude, longitude: s.longitude, timeZone: s.timeZone ?? null });
const same = (a: PickedPlace | null, b: LoadStop) => !!a && a.latitude === b.latitude && a.longitude === b.longitude && a.address === b.address;
const when = (s: string | null) => (s ? new Date(s) : null);
const iso = (d: Date | null) => d?.toISOString() ?? null;

/**
 * Edit load (U8): load number, pickup number, customer, stops, times and the note. Only what
 * changed is sent; the server tells the driver's app. After pickup the pickup can't move.
 */
export default function EditLoadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [orig, setOrig] = useState<Awaited<ReturnType<typeof loadsApi.get>> | null>(null);
  const [reference, setReference] = useState("");
  const [pickupNumber, setPickupNumber] = useState("");
  const [deliveryNumber, setDeliveryNumber] = useState("");
  const [customer, setCustomer] = useState("");
  const [notes, setNotes] = useState("");
  const extra = useExtraStops(!!orig && !["invited", "tracking"].includes(orig.status));
  const [pickup, setPickup] = useState<PickedPlace | null>(null);
  const [delivery, setDelivery] = useState<PickedPlace | null>(null);
  const [pickupAt, setPickupAt] = useState<Date | null>(null);
  const [apptAt, setApptAt] = useState<Date | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadsApi
      .get(id)
      .then((l) => {
        setOrig(l);
        extra.init(l.intermediateStops ?? []);
        setReference(l.reference);
        setPickupNumber(l.pickupNumber ?? "");
        setDeliveryNumber(l.deliveryNumber ?? "");
        setCustomer(l.customerName ?? "");
        setNotes(l.notes ?? "");
        setPickup(placeOf(l.pickup));
        setDelivery(placeOf(l.delivery));
        setPickupAt(when(l.pickup.appointmentAt));
        setApptAt(when(l.delivery.appointmentAt));
      })
      .catch(() => setError("Couldn't open this load."))
      .finally(() => setReady(true));
  }, [id]);

  const pickedUp = !!orig && !["invited", "tracking"].includes(orig.status);

  async function save() {
    if (!orig) return;
    setError(null);
    if (!reference.trim()) return setError("Enter a load number.");
    if (extra.incomplete) return setError("Choose an address for every stop.");
    if (!pickup || !delivery) return setError("Choose the pickup and the delivery.");
    const patch: Parameters<typeof loadsApi.update>[1] = {};
    if (reference.trim() !== orig.reference) patch.reference = reference.trim();
    if ((pickupNumber.trim() || null) !== (orig.pickupNumber ?? null)) patch.pickupNumber = pickupNumber.trim() || null;
    if ((deliveryNumber.trim() || null) !== (orig.deliveryNumber ?? null)) patch.deliveryNumber = deliveryNumber.trim() || null;
    if ((customer.trim() || null) !== orig.customerName) patch.customerName = customer.trim() || null;
    if ((notes.trim() || null) !== orig.notes) patch.notes = notes.trim() || null;
    if (!pickedUp && (!same(pickup, orig.pickup) || iso(pickupAt) !== orig.pickup.appointmentAt)) patch.pickup = { ...pickup, timeZone: pickup.timeZone ?? null, appointmentAt: iso(pickupAt) };
    if (!same(delivery, orig.delivery) || iso(apptAt) !== orig.delivery.appointmentAt) patch.delivery = { ...delivery, timeZone: delivery.timeZone ?? null, appointmentAt: iso(apptAt) };
    if (extra.dirty) patch.intermediateStops = extra.payload();
    if (!Object.keys(patch).length) return router.back();
    setSaving(true);
    try {
      await loadsApi.update(orig.id, patch);
      router.back();
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Couldn't save the load.";
      setError(msg);
      Alert.alert("Couldn't save", msg);
    } finally {
      setSaving(false);
    }
  }

  const header = (
    <Stack.Screen
      options={{
        title: orig ? `Edit ${orig.reference}` : "Edit load",
        headerLeft: () => (
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel">
            <Text style={styles.cancel}>Cancel</Text>
          </Pressable>
        )
      }}
    />
  );
  if (!ready) return (<View style={styles.wrap}>{header}<Loading text="Loading…" /></View>);
  if (!orig || isEnded(orig.status))
    return (
      <View style={[styles.wrap, styles.content]}>
        {header}
        <ErrorNote text={orig ? "This load has ended and can't be changed." : (error ?? "Couldn't open this load.")} />
      </View>
    );

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      {header}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Field label="Load #" value={reference} onChangeText={setReference} autoCapitalize="characters" />
        <Field label="Customer (optional)" value={customer} onChangeText={setCustomer} placeholder="Who the load is for" icon="business-outline" />
        {pickedUp ? (
          <Text style={type.caption}>Picked up: the pickup stays as it happened. You can still change the delivery.</Text>
        ) : (
          <>
            <PlaceField label={extra.pickupCount > 1 ? "Pickup 1" : "Pickup"} value={pickup} onChange={setPickup} />
            <TimeField label="Pickup time" place={pickup} value={pickupAt} onChange={setPickupAt} />
          </>
        )}
        <Field label={extra.pickupCount > 1 ? "Pickup 1 number (optional)" : "Pickup number (optional)"} value={pickupNumber} onChangeText={setPickupNumber} placeholder="PO, pickup #" autoCapitalize="characters" />
        {extra.pickupsEditor}
        {extra.lockedList}
        {extra.deliveriesEditor}
        <PlaceField label={extra.deliveryCount > 1 ? `Delivery ${extra.deliveryCount} (final)` : "Final delivery"} value={delivery} onChange={setDelivery} near={pickup} />
        <TimeField label="Deliver by" place={delivery} value={apptAt} onChange={setApptAt} />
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
        <Field label="Note for the driver (optional)" value={notes} onChangeText={setNotes} placeholder="Dock 4, call 15 min before" multiline />
        <Text style={type.caption}>The driver gets a notification when stops, times or numbers change.</Text>
        {error ? <ErrorNote text={error} /> : null}
        <Button title="Save changes" icon="checkmark" loading={saving} onPress={() => void save()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md },
  pair: { flexDirection: "row", gap: space.sm },
  flex: { flex: 1 },
  cancel: { fontSize: 15, color: colors.foreground, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: "hidden", backgroundColor: colors.muted }
}));
