import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError } from "@/api";
import { Loading } from "@/components/kit";
import { Button, ErrorNote, Field } from "@/components/ui";
import { loadsApi } from "@/loads/api";
import { isEnded, type LoadStop } from "@/loads/model";
import { EMPTY_STOP, StopsEditor, useStops, type MainStop } from "@/loads/ExtraStops";
import { fcfsProblem, isUnderWay, mainStopPatch } from "@/loads/stops";
import { NO_TEAM, TeamDriverField, teamPayload, type TeamValue } from "@/loads/TeamDriver";
import { useRole } from "@/loads/RoleProvider";
import type { DriverItem } from "@/loads/model";
import { colors, space, themed, type } from "@/theme";

const mainOf = (s: LoadStop, number: string | null | undefined): MainStop => ({
  place: { name: s.name, address: s.address, latitude: s.latitude, longitude: s.longitude, timeZone: s.timeZone ?? null },
  at: s.appointmentAt ? new Date(s.appointmentAt) : null,
  number: number ?? "",
  fcfs: s.fcfs === true,
  until: s.fcfs && s.windowEndAt ? new Date(s.windowEndAt) : null
});

/**
 * Edit load (U8, U8B): load number, customer, every stop, times, numbers and the note, for carrier
 * and broker loads. Only what changed is sent; the server tells the driver's app. On a load under
 * way (picked up) the stops already reached are locked and the stops still ahead can be added,
 * removed and reordered, like the website.
 */
export default function EditLoadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [orig, setOrig] = useState<Awaited<ReturnType<typeof loadsApi.get>> | null>(null);
  const [reference, setReference] = useState("");
  const [customer, setCustomer] = useState("");
  const [notes, setNotes] = useState("");
  const stops = useStops();
  const [pickup, setPickup] = useState<MainStop>(EMPTY_STOP);
  const [delivery, setDelivery] = useState<MainStop>(EMPTY_STOP);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { role } = useRole();
  const broker = role === "broker";
  const [team, setTeam] = useState<TeamValue>(NO_TEAM);
  const [drivers, setDrivers] = useState<DriverItem[] | null>(null);
  useEffect(() => {
    if (!broker) void loadsApi.drivers().then(setDrivers).catch(() => setDrivers([]));
  }, [broker]);

  useEffect(() => {
    void loadsApi
      .get(id)
      .then((l) => {
        setOrig(l);
        stops.init(l.intermediateStops ?? [], l.status, l.stopIndex);
        setReference(l.reference);
        setCustomer(l.customerName ?? "");
        setNotes(l.notes ?? "");
        setTeam(l.coDriverPhone ? { name: l.coDriverName ?? null, phone: l.coDriverPhone } : NO_TEAM);
        setPickup(mainOf(l.pickup, l.pickupNumber));
        setDelivery(mainOf(l.delivery, l.deliveryNumber));
      })
      .catch(() => setError("Couldn't open this load."))
      .finally(() => setReady(true));
  }, [id]);

  // A finished load: its details can still be corrected; stops, times and drivers stay as they happened.
  const ended = !!orig && isEnded(orig.status);
  const pickedUp = !!orig && isUnderWay(orig.status);
  const reached = stops.rows.some((r) => r.fixed);

  async function save() {
    if (!orig) return;
    setError(null);
    if (!reference.trim()) return setError("Enter a load number.");
    if (!ended && !stops.complete) return setError("Choose an address for every stop.");
    if (!ended && (!pickup.place || !delivery.place)) return setError("Choose the pickup and the delivery.");
    const hours = ended ? null : (fcfsProblem(pickup) ?? fcfsProblem(delivery) ?? stops.rows.map(fcfsProblem).find(Boolean) ?? null);
    if (hours) return setError(hours);
    const patch: Parameters<typeof loadsApi.update>[1] = {};
    const pickupNumber = pickup.number.trim() || null;
    const deliveryNumber = delivery.number.trim() || null;
    if (reference.trim() !== orig.reference) patch.reference = reference.trim();
    if (pickupNumber !== (orig.pickupNumber ?? null)) patch.pickupNumber = pickupNumber;
    if (deliveryNumber !== (orig.deliveryNumber ?? null)) patch.deliveryNumber = deliveryNumber;
    if ((customer.trim() || null) !== orig.customerName) patch.customerName = customer.trim() || null;
    if ((notes.trim() || null) !== orig.notes) patch.notes = notes.trim() || null;
    if (!ended) {
      // Only a changed stop is sent; an unchanged place keeps its arrival radius.
      const pickupPatch = pickedUp ? null : mainStopPatch(pickup, orig.pickup);
      const deliveryPatch = mainStopPatch(delivery, orig.delivery);
      if (pickupPatch) patch.pickup = pickupPatch;
      if (deliveryPatch) patch.delivery = deliveryPatch;
      // Extra stops in route order; the reached ones go back unchanged, in front (the server checks).
      if (stops.dirty) patch.intermediateStops = stops.payload();
      const second = teamPayload(team);
      if (second === "bad") return setError("Check the second driver's mobile number.");
      if (second.coDriverPhone && second.coDriverPhone === orig.driverPhone) return setError("The second driver must be a different person from the first driver.");
      if (second.coDriverPhone !== (orig.coDriverPhone ?? null)) Object.assign(patch, second);
      else if (second.coDriverPhone && second.coDriverName !== (orig.coDriverName ?? null)) patch.coDriverName = second.coDriverName;
    }
    if (!Object.keys(patch).length) return router.back();
    // The version this screen opened on (servers since 2026-12-11): someone else's save in between is a 409 (bugs-edge E-10).
    const version = (orig as { version?: number }).version;
    if (typeof version === "number") patch.version = version;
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
  if (!orig)
    return (
      <View style={[styles.wrap, styles.content]}>
        {header}
        <ErrorNote text={error ?? "Couldn't open this load."} />
      </View>
    );
  if (ended)
    return (
      <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
        {header}
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.lockNote}>
            <Ionicons name="lock-closed" size={16} color={colors.mutedForeground} />
            <Text style={[styles.lockText, styles.flex]}>{`This load is ${orig.status === "delivered" ? "delivered" : "cancelled"}. Its stops, times, driver and truck stay as they happened. You can correct the details below; every change is kept in the load's history.`}</Text>
          </View>
          <Field label="Load #" value={reference} onChangeText={setReference} autoCapitalize="characters" />
          <Field label="Customer (optional)" value={customer} onChangeText={setCustomer} placeholder="Who the load is for" icon="business-outline" />
          <Field label="Pickup # (optional)" value={pickup.number} onChangeText={(number) => setPickup((p) => ({ ...p, number }))} placeholder="PO, pickup #" autoCapitalize="characters" maxLength={40} />
          <Field label="Delivery # (optional)" value={delivery.number} onChangeText={(number) => setDelivery((p) => ({ ...p, number }))} placeholder="Delivery #, appt #" autoCapitalize="characters" maxLength={40} />
          <Field label="Note (optional)" value={notes} onChangeText={setNotes} placeholder="Anything to remember about this load" multiline />
          <Text style={type.caption}>To add or replace paperwork, open the load and use Add a document. The driver is not notified about changes to a finished load.</Text>
          {error ? <ErrorNote text={error} /> : null}
          <Button title="Save changes" icon="checkmark" loading={saving} onPress={() => void save()} />
        </ScrollView>
      </KeyboardAvoidingView>
    );

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      {header}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Field label="Load #" value={reference} onChangeText={setReference} autoCapitalize="characters" />
        <Field label="Customer (optional)" value={customer} onChangeText={setCustomer} placeholder="Who the load is for" icon="business-outline" />
        {reached || pickedUp ? (
          <View style={styles.lockNote}>
            <Ionicons name="lock-closed" size={16} color={colors.mutedForeground} />
            <Text style={styles.lockText}>Stops already reached can&apos;t change.</Text>
          </View>
        ) : null}
        <StopsEditor stops={stops} pickup={pickup} onPickup={setPickup} final={delivery} onFinal={setDelivery} pickupLocked={pickedUp} events={orig.events} addDeliveryHint />
        <TeamDriverField broker={broker} value={team} onChange={setTeam} drivers={drivers} mainPhone={orig.driverPhone} />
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
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 },
  flex: { flex: 1, minWidth: 0 },
  lockNote: { flexDirection: "row", alignItems: "center", gap: 6 },
  lockText: { ...type.small, fontWeight: "600" },
  cancel: { fontSize: 15, color: colors.foreground, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: "hidden", backgroundColor: colors.muted }
}));
