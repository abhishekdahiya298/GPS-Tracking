import { Ionicons } from "@expo/vector-icons";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { lazy, Suspense, useCallback, useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Loading } from "@/components/kit";
import { Button } from "@/components/ui";
import { driver as driverCalls, type LoadPaperwork } from "@/driver/api";
import { navigateTo, useDriverData } from "@/driver/DriverData";
import { useDriverSession } from "@/driver/DriverSession";
import { loadStage, placeName } from "@/driver/model";
import { StopLine, ToneChip } from "@/loads/parts";
import { colors, ink, radius, space, themed, type } from "@/theme";

const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const LoadMap = inExpoGo ? null : lazy(() => import("@/loads/LoadMap"));

/** "8:02 PM" today, else "Wed 2 Dec, 8:02 PM". */
const timeOf = (iso: string) => {
  const d = new Date(iso);
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${t}`;
};

/** Driver: one load (D5B). Map, the next stop with Navigate and Call, both stops with their paperwork, and Delivered. */
export default function DriverLoad() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const data = useDriverData();
  const { state } = useDriverSession();
  const [pw, setPw] = useState<LoadPaperwork | null>(null);
  const [pulling, setPulling] = useState(false);
  const l = data.loads?.find((x) => x.id === id) ?? null;

  const loadPaper = useCallback(() => void driverCalls.paperwork(id).then(setPw).catch(() => undefined), [id]);
  useFocusEffect(loadPaper);

  if (!l) {
    return (
      <View style={styles.wrap}>
        <Stack.Screen options={{ title: "Load" }} />
        {data.loads ? <Text style={[type.small, styles.pad]}>This load isn't on your list any more.</Text> : <Loading text="Loading…" />}
      </View>
    );
  }

  const st = loadStage(l.status);
  const next = st.next === "pickup" ? l.pickup : st.next === "delivery" ? l.delivery : null;
  const phone = l.from?.phone ?? (state.status === "signedIn" ? state.me.company.phone : null);
  const companyName = l.from?.name ?? (state.status === "signedIn" ? state.me.company.name : "your company");
  const canDeliver = l.status === "in_transit" || l.status === "at_delivery";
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
              <LoadMap load={{ pickup: { latitude: l.pickup.lat, longitude: l.pickup.lon }, delivery: { latitude: l.delivery.lat, longitude: l.delivery.lon }, lastPosition: null }} />
            </Suspense>
          ) : null}
        </View>

        {next ? (
          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={[type.title, styles.flex]} numberOfLines={1}>{`Next: ${placeName(next)}`}</Text>
              <ToneChip label={st.label} tone={st.tone === "success" ? "good" : st.tone === "warning" ? "warn" : st.tone === "brand" ? "brand" : "neutral"} />
            </View>
            {next.appointmentAt ? (
              <View style={styles.row}>
                <Ionicons name="time-outline" size={16} color={colors.mutedForeground} />
                <Text style={type.small}>{`Appointment ${timeOf(next.appointmentAt)}`}</Text>
              </View>
            ) : null}
            <View style={styles.row}>
              <View style={styles.flex}>
                <Button title="Navigate" icon="navigate" onPress={() => navigateTo(next.lat, next.lon, placeName(next))} />
              </View>
              {phone ? (
                <Pressable onPress={() => void Linking.openURL(`tel:${phone}`)} style={styles.call} accessibilityRole="button" accessibilityLabel={`Call ${companyName}`}>
                  <Ionicons name="call-outline" size={18} color={colors.foreground} />
                  <Text style={styles.callText}>Call</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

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
          <StopLine letter="A" color={ink(colors.success)} title={`${placeName(l.pickup)} · pickup`} address={l.pickup.address} when={l.pickup.appointmentAt ? `Pickup ${timeOf(l.pickup.appointmentAt)}` : null} chip={chipFor("pickup")} />
          <StopLine letter="B" color={ink(colors.primary)} title={`${placeName(l.delivery)} · delivery`} address={l.delivery.address} when={l.status === "delivered" && l.deliveredAt ? `Delivered ${timeOf(l.deliveredAt)}` : l.delivery.appointmentAt ? `Appt ${timeOf(l.delivery.appointmentAt)}` : null} chip={chipFor("delivery")} last />
        </View>
        <View style={styles.row}>
          <Ionicons name="location-outline" size={15} color={colors.mutedForeground} />
          <Text style={[type.caption, styles.flex]}>Arrived and left are marked for you from your location.</Text>
        </View>

        {l.status !== "invited" ? <Button variant="outline" title="Paperwork" icon="document-text-outline" onPress={() => router.push({ pathname: "/driver/paperwork", params: { id: l.id, ref: l.reference } })} /> : null}
        {canDeliver ? <Button title="Finish delivery" icon="checkmark-done" onPress={() => router.push({ pathname: "/driver/deliver", params: { id: l.id } })} /> : null}
        {l.status === "delivered" ? (
          <View style={[styles.card, styles.row]}>
            <Ionicons name="checkmark-circle" size={22} color={colors.success} />
            <Text style={[styles.body, styles.flex]}>{`Delivered${l.deliveredAt ? ` at ${timeOf(l.deliveredAt)}` : ""}. Thanks!`}</Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const short = (label: string) => /\(([^)]+)\)/.exec(label)?.[1] ?? label;

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  pad: { padding: space.lg },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  map: { height: 200, borderRadius: radius.xl + 2, overflow: "hidden", borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted },
  card: { backgroundColor: colors.background, borderRadius: radius.xl + 2, borderWidth: 1, borderColor: colors.border, padding: space.md + 2, gap: space.sm + 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  body: { fontSize: 14.5, lineHeight: 20, color: colors.foreground },
  call: { flexDirection: "row", alignItems: "center", gap: 6, height: 48, paddingHorizontal: 16, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background },
  callText: { fontSize: 15, fontWeight: "700", color: colors.foreground }
}));
