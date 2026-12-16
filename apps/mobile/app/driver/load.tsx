import type { LoadManualStage } from "@rio-gps/core/loads";
import { stopTime } from "@rio-gps/core/stop-time";
import { Ionicons } from "@expo/vector-icons";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import * as Location from "expo-location";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Alert, Linking, RefreshControl, ScrollView, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Loading } from "@/components/kit";
import { OptionSheet } from "@/components/OptionSheet";
import { Button } from "@/components/ui";
import { driver as driverCalls, type LoadPaperwork } from "@/driver/api";
import { navigateTo, useDriverData } from "@/driver/DriverData";
import { useDriverSession } from "@/driver/DriverSession";
import { ActionButton, ActionRow } from "@/components/ActionButton";
import { ACTIONS } from "@/components/actions";
import { MEANINGS, WASHES } from "@/components/chipMeaning";
import { StatusEdge, StatusPill } from "@/components/chips";
import { FuelReceiptAction, openFuelReceipts } from "@/driver/cards";
import { currentLoad, driverDocActions, driverStop, canFinish, loadMiles, loadPill, milesLeft, placeName, stageChangedText, stageChoices, stopExpectsText } from "@/driver/model";
import { StatusPillButton } from "@/loads/StagePill";
import { haptic } from "@/haptics";
import { StopLine, stopKindColor } from "@/loads/parts";
import { colors, isDark, radius, space, themed, type } from "@/theme";

const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const LoadMap = inExpoGo ? null : lazy(() => import("@/loads/LoadMap"));

/** "8:02 PM" today, else "Wed 2 Dec, 8:02 PM". */


/** Total miles, miles left from the phone, and the pickup number (U3). */
function FactsPanel({ total, left, pickupNumber }: { total: string | null; left: string | null; pickupNumber: string | null }) {
  const cells = [
    total ? { k: "Total", v: total, s: "Pickup → delivery" } : null,
    left ? { k: "Left", v: left, s: "From you now" } : null,
    pickupNumber ? { k: "Pickup #", v: pickupNumber, s: "Give it at the shipper" } : null
  ].filter((c): c is { k: string; v: string; s: string } => Boolean(c));
  if (!cells.length) return null;
  return (
    <View style={styles.facts}>
      {cells.map((c) => (
        <View key={c.k} style={styles.fact}>
          <Text style={styles.factK}>{c.k.toUpperCase()}</Text>
          <Text style={styles.factV} numberOfLines={1} adjustsFontSizeToFit selectable>
            {c.v}
          </Text>
          <Text style={styles.factS} numberOfLines={1}>
            {c.s}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Driver: one load (D5B). Map, the next stop with Navigate and Call, both stops with their paperwork, and Delivered. */
export default function DriverLoad() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const data = useDriverData();
  const { state } = useDriverSession();
  const [pw, setPw] = useState<LoadPaperwork | null>(null);
  const [pulling, setPulling] = useState(false);
  const l = data.loads?.find((x) => x.id === id) ?? null;
  // The phone's last fix, for "miles left" (no new GPS request; the tracker keeps it fresh).
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  useEffect(() => {
    void Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 })
      .then((p) => p && setHere({ latitude: p.coords.latitude, longitude: p.coords.longitude }))
      .catch(() => undefined);
  }, [data.lastSentAt]);

  const loadPaper = useCallback(() => void driverCalls.paperwork(id).then(setPw).catch(() => undefined), [id]);
  useFocusEffect(loadPaper);
  // Change status: the driver says where the load really is when their location missed a stop.
  const [stageOpen, setStageOpen] = useState(false);
  const [stageBusy, setStageBusy] = useState(false);
  const [stageDone, setStageDone] = useState<string | null>(null);

  if (!l) {
    return (
      <View style={styles.wrap}>
        <Stack.Screen options={{ title: "Load" }} />
        {data.loads ? <Text style={[type.small, styles.pad]}>This load isn't on your list any more.</Text> : <Loading text="Loading…" />}
      </View>
    );
  }

  const who = state.status === "signedIn" ? state.me : null;
  const pill = loadPill(l, currentLoad(data.loads ?? [], { vehicleId: who?.vehicle?.id, companyId: who?.vehicle?.company?.id ?? who?.company.id })?.id === l.id);
  // Paperwork and fuel receipts can be added for a day after delivery (the server's window); older Done loads are read-only.
  const docActions = driverDocActions(l, Date.now(), who?.vehicle);
  // The stop card wears the status colour, like the load's card on Today and Loads (light wash, 4 px edge).
  const tone = MEANINGS[pill.meaning].tone;
  const wash = !isDark && tone in WASHES ? WASHES[tone as keyof typeof WASHES] : null;
  const next = driverStop(l);
  const phone = l.from?.phone ?? (state.status === "signedIn" ? state.me.company.phone : null);
  const companyName = l.from?.name ?? (state.status === "signedIn" ? state.me.company.name : "your company");
  const canDeliver = canFinish(l);
  const stages = stageChoices(l.status);
  // The sheet of the status pill and of "Change status": the stages, then the way to finish the delivery.
  type StageOrDone = LoadManualStage | "delivered";
  const stageOptions: { value: StageOrDone; label: string; note: string }[] = [...stages.options, ...(canDeliver ? [{ value: "delivered" as const, label: ACTIONS.delivered.label, note: "Add the proof of delivery, then finish." }] : [])];
  const openStages = () => setStageOpen(true);
  async function changeStage(stage: StageOrDone) {
    if (stage === "delivered") {
      router.push({ pathname: "/driver/deliver", params: { id: l!.id } });
      return;
    }
    if (stage === stages.current || stageBusy) return;
    setStageBusy(true);
    setStageDone(null);
    try {
      await data.setStage(l!.id, stage);
      haptic.success();
      setStageDone(stageChangedText(stage, l!.from?.name));
    } catch (e) {
      // The list may be behind (the status just changed by itself): show what the server has now.
      void data.refresh();
      Alert.alert("Couldn't change the status", e instanceof Error ? e.message : "Check your connection and try again.");
    } finally {
      setStageBusy(false);
    }
  }
  const chipFor = (stop: "pickup" | "delivery") => {
    const items = pw?.items.filter((i) => i.stop === stop && i.mode === "required") ?? [];
    if (!items.length) return null;
    const left = items.filter((i) => i.count === 0);
    if (!left.length) return { label: `${items.map((i) => short(i.label)).join(", ")} sent`, tone: "good" as const, icon: "checkmark" as const };
    return { label: `Scan ${left.map((i) => short(i.label)).join(", ")} here`, tone: "warn" as const, icon: "scan-outline" as const };
  };

  return (
    <View style={styles.wrap}>
      <Stack.Screen options={{ title: l.reference }} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={async () => (setPulling(true), await data.refresh(), loadPaper(), setPulling(false))} tintColor={colors.primary} colors={[colors.primary]} />}
      >
        <View style={styles.map}>
          {LoadMap ? (
            <Suspense fallback={<Loading text="Loading map…" />}>
              <LoadMap load={{ intermediateStops: l.intermediateStops, stopIndex: l.stopIndex, pickup: { latitude: l.pickup.lat, longitude: l.pickup.lon }, delivery: { latitude: l.delivery.lat, longitude: l.delivery.lon }, lastPosition: l.status === "delivered" ? null : (l.lastPosition ?? null) }} />
            </Suspense>
          ) : null}
        </View>

        <FactsPanel total={loadMiles(l)} left={l.status === "in_transit" || l.status === "at_pickup" || l.status === "tracking" ? milesLeft(l, here ?? l.lastPosition ?? null) : null} pickupNumber={l.pickupNumber ?? null} />

        {next ? (
          <View style={[styles.card, styles.tinted, wash ? { backgroundColor: wash.bg, borderColor: wash.border } : null]}>
            <StatusEdge tone={tone} />
            {/* The status first: a button on an accepted load (the same sheet as "Change status"). */}
            <View style={styles.row}>
              {stages.options.length ? (
                <StatusPillButton meaning={pill.meaning} label={pill.label} detail={pill.detail} onPress={openStages} a11yLabel={`Change status of load ${l.reference}`} />
              ) : (
                <StatusPill meaning={pill.meaning} label={pill.label} detail={pill.detail} />
              )}
            </View>
            <View>
              <Text style={[styles.kind, { color: stopKindColor(next.kind) }]}>{next.kind === "pickup" ? "Pickup" : "Delivery"}</Text>
              <Text style={type.title} numberOfLines={2}>{placeName(next)}</Text>
            </View>
            {stopExpectsText(next) ? (
              <View style={styles.row}>
                <Ionicons name="time-outline" size={16} color={colors.mutedForeground} />
                <Text style={[type.small, { flex: 1 }]}>{stopExpectsText(next)}</Text>
              </View>
            ) : null}
            <View style={styles.row}>
              <View style={styles.flex}>
                <Button title="Navigate" icon="navigate" onPress={() => navigateTo(next.lat, next.lon, placeName(next))} />
              </View>
              {phone ? <ActionButton action="call" grow={false} style={styles.call} label={`Call ${companyName}`} onPress={() => void Linking.openURL(`tel:${phone}`)} /> : null}
            </View>
          </View>
        ) : null}

        {/* What the driver can do with this load, as labelled buttons: its status and its documents. */}
        {stageDone ? (
          <View style={[styles.card, styles.row, styles.done]} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <Ionicons name="checkmark-circle" size={20} color={colors.success} />
            <Text style={[styles.body, styles.flex]}>{stageDone}</Text>
          </View>
        ) : null}
        {stages.options.length || docActions.some((a) => a !== "fuel") ? (
          <ActionRow>
            {stages.options.length ? <ActionButton action="change_status" loading={stageBusy} label={`Change status of load ${l.reference}`} onPress={openStages} /> : null}
            {docActions.includes("paperwork") ? <ActionButton action="paperwork" label={`Add paperwork (BOL, POD) for ${l.reference}`} onPress={() => router.push({ pathname: "/driver/paperwork", params: { id: l.id, ref: l.reference } })} /> : null}
            {docActions.includes("documents") ? <ActionButton action="documents" label={`View the documents of ${l.reference}`} onPress={() => router.push({ pathname: "/driver/paperwork", params: { id: l.id, ref: l.reference, view: "1" } })} /> : null}
            {docActions.includes("fuel_list") ? <ActionButton action="fuel_list" count={pw?.fuel?.count} label={`Fuel receipts of ${l.reference}`} onPress={() => openFuelReceipts(l, true)} /> : null}
          </ActionRow>
        ) : null}
        {docActions.includes("fuel") ? <FuelReceiptAction load={l} sent={pw?.fuel?.count} truck={who?.vehicle} /> : null}

        {l.notes ? (
          <View style={[styles.card, styles.row]}>
            <Ionicons name="chatbox-ellipses-outline" size={18} color={colors.mutedForeground} />
            <View style={styles.flex}>
              <Text style={type.caption}>{`Note from ${companyName}`}</Text>
              <Text style={styles.body}>{l.notes}</Text>
            </View>
          </View>
        ) : null}

        <Text style={type.label}>Stops</Text>
        <View style={styles.card}>
          <StopLine letter={l.intermediateStops?.length ? "1" : "A"} kind="pickup" title={placeName(l.pickup)} address={l.pickup.address} when={stopExpectsText(l.pickup, Date.now(), "Pickup")} chip={chipFor("pickup")} />
          {l.intermediateStops?.map((s, i) => (
            <StopLine key={i} letter={String(i + 2)} kind={s.kind}
              title={`${s.name || s.address.split(",")[0]}${s.number ? ` · #${s.number}` : ""}`} address={s.address}
              when={s.fcfs ? stopExpectsText({ lat: s.latitude, lon: s.longitude, timeZone: s.timeZone, appointmentAt: s.appointmentAt, fcfs: true, windowEndAt: s.windowEndAt }) : s.appointmentAt ? stopTime(s, s.appointmentAt) : null} chip={null} />
          ))}
          <StopLine letter={l.intermediateStops?.length ? String(l.intermediateStops.length + 2) : "B"} kind="delivery" title={`${placeName(l.delivery)}${l.deliveryNumber ? ` · #${l.deliveryNumber}` : ""}`} address={l.delivery.address} when={l.status === "delivered" && l.deliveredAt ? `Delivered ${stopTime(l.delivery, l.deliveredAt)}` : stopExpectsText(l.delivery, Date.now(), "Appt")} chip={chipFor("delivery")} last />
        </View>
        <View style={styles.row}>
          <Ionicons name="location-outline" size={15} color={colors.mutedForeground} />
          <Text style={[type.caption, styles.flex]}>{stages.options.length ? "Arrived and left are marked for you from your location. If it missed a stop, change the status yourself." : "Arrived and left are marked for you from your location."}</Text>
        </View>
        {canDeliver ? <Button title="Finish delivery" icon="checkmark-done" onPress={() => router.push({ pathname: "/driver/deliver", params: { id: l.id } })} /> : null}
        {l.status === "delivered" ? (
          <View style={[styles.card, styles.row]}>
            <Ionicons name="checkmark-circle" size={22} color={colors.success} />
            <Text style={[styles.body, styles.flex]}>{`Delivered${l.deliveredAt ? ` at ${stopTime(l.delivery, l.deliveredAt)}` : ""}. Thanks!`}</Text>
          </View>
        ) : null}
      </ScrollView>
      {stages.current ? (
        <OptionSheet<StageOrDone> visible={stageOpen} title={ACTIONS.change_status.label} note={`Load ${l.reference}. ${companyName} sees the change.`} options={stageOptions} value={stages.current} onPick={(stage) => void changeStage(stage)} onClose={() => setStageOpen(false)} />
      ) : null}
    </View>
  );
}

const short = (label: string) => /\(([^)]+)\)/.exec(label)?.[1] ?? label;

const styles = themed(() => ({
  facts: { flexDirection: "row", gap: 8 },
  fact: { flex: 1, gap: 2, padding: 10, borderRadius: radius.lg, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  factK: { fontSize: 11, fontWeight: "800", letterSpacing: 0.5, color: colors.mutedForeground },
  factV: { fontSize: 17, fontWeight: "900", color: colors.foreground },
  factS: { fontSize: 11.5, color: colors.mutedForeground },
  wrap: { flex: 1, backgroundColor: colors.canvas },
  pad: { padding: space.lg },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  map: { height: 200, borderRadius: radius.xl + 2, overflow: "hidden", borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted },
  card: { backgroundColor: colors.background, borderRadius: radius.xl + 2, borderWidth: 1, borderColor: colors.border, padding: space.md + 2, gap: space.sm + 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  done: { borderColor: colors.success, backgroundColor: colors.successSoft },
  flex: { flex: 1, minWidth: 0 },
  body: { fontSize: 14.5, lineHeight: 20, color: colors.foreground },
  tinted: { position: "relative", overflow: "hidden", paddingLeft: space.md + 6 },
  kind: { fontSize: 12, lineHeight: 16, fontWeight: "700" },
  // As tall as Navigate beside it.
  call: { minHeight: 48, paddingHorizontal: space.lg }
}));
