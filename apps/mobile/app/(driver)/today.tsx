import { stopTime } from "@rio-gps/core/stop-time";
import { Ionicons } from "@expo/vector-icons";
import * as Battery from "expo-battery";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { VehiclePicture } from "@/components/kit";
import type { DriverMe, DriverRequest, LoadAnswer, LoadRequest } from "@/driver/api";
import { useDriverData } from "@/driver/DriverData";
import { useDriverSession } from "@/driver/DriverSession";
import { ago, currentLoad, greeting } from "@/driver/model";
import { DriverHeader, driverStyles as ds, Group, LoadCard, LoadFacts, Row } from "@/driver/parts";
import { typeLabel } from "@/fleet/model";
import { colors, elevation, isDark, space, themed } from "@/theme";
import { PW_LATER_KEY, PW_LATER_MS, PW_RESET_KEY } from "../driver/password";

/** Today (D3B, D3, D4, D12): the driver is on the map with or without a load. */
export default function Today() {
  const router = useRouter();
  const { state } = useDriverSession();
  const data = useDriverData();
  const [refreshing, setRefreshing] = useState(false);
  const [battery, setBattery] = useState<number | null>(null);
  useEffect(() => {
    void Battery.getBatteryLevelAsync()
      .then((l) => setBattery(l >= 0 ? Math.round(l * 100) : null))
      .catch(() => undefined);
  }, [data.lastSentAt]);
  // Sign-in v2: signed in with a text code and no password yet: ask once (again a week after "Not now").
  // Forgot password (text-code path): go straight to "New password".
  const noPassword = state.status === "signedIn" && state.me.account?.hasPassword === false;
  const signedIn = state.status === "signedIn";
  useEffect(() => {
    if (!signedIn) return;
    void (async () => {
      const reset = await SecureStore.getItemAsync(PW_RESET_KEY).catch(() => null);
      if (reset === "1") {
        await SecureStore.deleteItemAsync(PW_RESET_KEY).catch(() => undefined);
        return router.push({ pathname: "/driver/password", params: { reset: "1" } });
      }
      if (!noPassword) return;
      const t = await SecureStore.getItemAsync(PW_LATER_KEY).catch(() => null);
      if (!t || Date.now() - Number(t) > PW_LATER_MS) router.push("/driver/password");
    })();
  }, [signedIn, noPassword, router]);
  if (state.status !== "signedIn") return null;
  const { me } = state;
  const first = me.driver.name.split(/\s+/)[0] ?? me.driver.name;
  const loads = data.loads ?? [];
  const open = loads.filter((l) => l.status !== "delivered");
  const now = currentLoad(open);
  const later = open.filter((l) => l.id !== now?.id);
  const off = data.permission === "off" || !data.locationEnabled;
  const notAlways = !off && data.permission === "while_using";
  const asked = me.locationRequest && (off || notAlways);
  const outsideSharing = open.filter((load) => load.kind === "outside" && !load.paused).length;
  const companyCount = me.companiesSharing ?? 1;
  const sharingWith = companyCount > 1
    ? `${companyCount} companies`
    : companyCount === 1
      ? me.company.name
      : outsideSharing > 0
        ? `${outsideSharing} accepted load${outsideSharing === 1 ? "" : "s"}`
        : "No recipients yet";

  return (
    <View style={ds.screen}>
      <DriverHeader company={me.company.name} />
      <ScrollView
        contentContainerStyle={ds.body}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await data.refresh();
              setRefreshing(false);
            }}
          />
        }
      >
        <View>
          <Text style={ds.h1} accessibilityRole="header">
            {greeting()}, {first}
          </Text>
          <Text style={ds.sub}>
            {new Date().toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} · {open.length ? `${open.length} load${open.length === 1 ? "" : "s"}` : "no loads yet"}
          </Text>
        </View>

        {data.requests.map((r) => (
          <RequestCard key={r.id} r={r} onAnswer={data.respond} />
        ))}
        {data.loadRequests.map((r) => (
          <LoadRequestCard key={r.id} r={r} onAnswer={data.answerLoad} />
        ))}

        {off ? (
          <View style={[styles.alert, styles.alertRed]}>
            <View style={[styles.edge, { backgroundColor: "#9c1818" }]} />
            <View style={styles.alertTop}>
              <View style={[styles.alertIcon, { backgroundColor: "#f4bcbc" }]}>
                <Ionicons name="location-outline" size={24} color="#9c1818" />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.alertTitle, { color: "#9c1818" }]}>{asked ? "Dispatch is asking for your location" : "Location is off"}</Text>
                <Text style={styles.alertSub}>{asked ? `${me.locationRequest!.from ?? "Your company"} · ${ago(me.locationRequest!.at)}` : `${me.company.name} can't see where you are.`}</Text>
              </View>
            </View>
            <Text style={styles.alertText}>Your loads can't update and dispatch can't see you. Turn location back on and set it to Always.</Text>
            <Pressable onPress={data.openLocationSettings} style={styles.greenBtn} accessibilityRole="button">
              <Ionicons name="location" size={18} color="#ffffff" />
              <Text style={styles.greenText}>Turn on location</Text>
            </Pressable>
          </View>
        ) : notAlways ? (
          <View style={[styles.alert, styles.alertAmber]}>
            <View style={[styles.edge, { backgroundColor: "#a3470a" }]} />
            <Text style={[styles.alertTitle, { color: "#a3470a" }]}>Set location to Always</Text>
            <Text style={styles.alertText}>Right now sharing stops when the app is closed. In Settings, choose Location › Always.</Text>
            <Pressable onPress={data.openLocationSettings} style={[styles.greenBtn, { backgroundColor: "#a3470a" }]} accessibilityRole="button">
              <Text style={styles.greenText}>Open settings</Text>
            </Pressable>
          </View>
        ) : null}

        <AssignedVehicle
          vehicle={me.vehicle}
          dispatchPhone={me.company.phone}
          sharing={off || notAlways ? null : {
            audience: sharingWith,
            lastSentAt: data.lastSentAt,
            battery,
            openSettings: () => router.push("/me")
          }}
        />

        {now ? (
          <LoadCard load={now} dispatchPhone={now.from?.phone ?? me.company.phone} onPress={() => router.push({ pathname: "/driver/load", params: { id: now.id } })} />
        ) : data.loads ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons name="cube-outline" size={24} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>No load assigned yet</Text>
            <Text style={styles.emptyText}>Dispatch can still see where you are. When they give you a load, it shows here and you get a notification.</Text>
          </View>
        ) : null}

        {later.length ? (
          <>
            <Text style={ds.section}>UP NEXT</Text>
            {later.slice(0, 3).map((l) => (
              <LoadCard key={l.id} load={l} onPress={() => router.push({ pathname: "/driver/load", params: { id: l.id } })} />
            ))}
          </>
        ) : null}

        {me.company.phone ? (
          <Group>
            <Row icon="call-outline" color="#136c35" soft="#c8e8d2" title="Call dispatch" detail={me.company.phone} onPress={() => void Linking.openURL(`tel:${me.company.phone}`)} />
          </Group>
        ) : null}
      </ScrollView>
    </View>
  );
}

/** R1: a company added the driver's number. Nothing is shared with it until the driver accepts. */
function RequestCard({ r, onAnswer }: { r: DriverRequest; onAnswer: (id: string, accept: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const answer = async (accept: boolean) => {
    setBusy(accept ? "yes" : "no");
    try {
      await onAnswer(r.id, accept);
    } catch (err) {
      Alert.alert("Couldn't send that", err instanceof Error ? err.message : "Try again in a moment.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={styles.req}>
      <View style={[styles.edge, { backgroundColor: colors.primary }]} />
      <View style={styles.alertTop}>
        <View style={[styles.alertIcon, { backgroundColor: colors.primarySoft }]}>
          <Ionicons name="business-outline" size={24} color={colors.primary} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.reqTitle}>{r.company.name} wants to add you</Text>
          <Text style={styles.alertSub}>Asked {ago(r.askedAt)}</Text>
        </View>
      </View>
      <Text style={styles.reqText}>If you accept, {r.company.name} can see your location while you&apos;re signed in and send you loads. You can leave any time in Account.</Text>
      <View style={styles.reqBtns}>
        <Pressable onPress={() => void answer(false)} disabled={!!busy} style={[styles.reqBtn, styles.reqNo]} accessibilityRole="button" accessibilityLabel={`Decline ${r.company.name}`}>
          {busy === "no" ? <ActivityIndicator color={colors.foreground} /> : <Text style={styles.reqNoText}>Decline</Text>}
        </Pressable>
        <Pressable onPress={() => void answer(true)} disabled={!!busy} style={[styles.reqBtn, styles.reqYes]} accessibilityRole="button" accessibilityLabel={`Accept ${r.company.name}`}>
          {busy === "yes" ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.greenText}>Accept</Text>}
        </Pressable>
      </View>
    </View>
  );
}


/** A load sent to the driver's number by a company they don't work for: Accept to share for this load only. */
function LoadRequestCard({ r, onAnswer }: { r: LoadRequest; onAnswer: (id: string, action: LoadAnswer) => Promise<void> }) {
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const answer = async (action: "accept" | "decline") => {
    setBusy(action);
    try {
      await onAnswer(r.id, action);
    } catch (err) {
      Alert.alert("Couldn't send that", err instanceof Error ? err.message : "Try again in a moment.");
    } finally {
      setBusy(null);
    }
  };
  const confirmDecline = () =>
    Alert.alert(`Decline load ${r.reference}?`, `${r.from.name} is told you declined.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Decline", style: "destructive", onPress: () => void answer("decline") }
    ]);
  return (
    <View style={styles.req}>
      <View style={[styles.edge, { backgroundColor: "#a3470a" }]} />
      <View style={styles.alertTop}>
        <View style={[styles.alertIcon, { backgroundColor: "#fcd9b2" }]}>
          <Ionicons name="cube-outline" size={24} color="#a3470a" />
        </View>
        <View style={styles.flex}>
          <Text style={styles.reqKicker}>NEW LOAD · FROM {r.from.name.toUpperCase()}</Text>
          <Text style={styles.reqTitle}>Load {r.reference}</Text>
        </View>
      </View>
      <View style={styles.route}>
        <View style={styles.routeRow}>
          <View style={[styles.dot, { backgroundColor: "#136c35" }]} />
          <View style={styles.flex}>
            <Text style={styles.routeName} numberOfLines={1}>{r.pickup.name ?? r.pickup.address}</Text>
            {r.pickup.appointmentAt ? <Text style={styles.routeSub}>Pickup {stopTime(r.pickup, r.pickup.appointmentAt)}</Text> : r.pickup.name ? <Text style={styles.routeSub} numberOfLines={1}>{r.pickup.address}</Text> : null}
          </View>
        </View>
        {r.intermediateStops?.map((s, i) => (
          <View key={i} style={styles.routeRow}>
            <View style={[styles.dot, { backgroundColor: s.kind === "pickup" ? "#136c35" : "#d81e2c" }]} />
            <View style={styles.flex}>
              <Text style={styles.routeName}>{s.name ?? s.address}</Text>
              <Text style={styles.routeSub}>{i + 2} · {s.kind}{s.appointmentAt ? " · " + stopTime(s, s.appointmentAt) : ""}</Text>
            </View>
          </View>
        ))}
        <View style={styles.routeRow}>
          <View style={[styles.dot, { backgroundColor: "#d81e2c" }]} />
          <View style={styles.flex}>
            <Text style={styles.routeName} numberOfLines={1}>{r.delivery.name ?? r.delivery.address}</Text>
            {r.delivery.appointmentAt ? <Text style={styles.routeSub}>Delivery {stopTime(r.delivery, r.delivery.appointmentAt)}</Text> : r.delivery.name ? <Text style={styles.routeSub} numberOfLines={1}>{r.delivery.address}</Text> : null}
          </View>
        </View>
      </View>
      <LoadFacts load={r} />
      <Text style={styles.reqText}>If you accept, {r.from.name} sees your location for this load only, until it&apos;s delivered. You can stop sharing any time.</Text>
      <View style={styles.reqBtns}>
        <Pressable onPress={confirmDecline} disabled={!!busy} style={[styles.reqBtn, styles.reqNo]} accessibilityRole="button" accessibilityLabel={`Decline load ${r.reference}`}>
          {busy === "decline" ? <ActivityIndicator color={colors.foreground} /> : <Text style={styles.reqNoText}>Decline</Text>}
        </Pressable>
        <Pressable onPress={() => void answer("accept")} disabled={!!busy} style={[styles.reqBtn, styles.reqYes]} accessibilityRole="button" accessibilityLabel={`Accept load ${r.reference}`}>
          {busy === "accept" ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.greenText}>Accept load</Text>}
        </Pressable>
      </View>
    </View>
  );
}

type VehicleSharing = {
  audience: string;
  lastSentAt: string | null;
  battery: number | null;
  openSettings: () => void;
};

function AssignedVehicle({ vehicle, dispatchPhone, sharing }: {
  vehicle: DriverMe["vehicle"];
  dispatchPhone: string | null;
  sharing: VehicleSharing | null;
}) {
  const plate = vehicle?.licensePlate
    ? [vehicle.licensePlate, vehicle.plateRegion].filter(Boolean).join(" · ")
    : null;
  return (
    <View style={styles.vehicleCard}>
      <LinearGradient
        colors={isDark ? ["#18253b", "#243e61"] : ["#f5f9ff", "#dceaff"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.85 }}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
      {sharing ? (
        <Pressable onPress={sharing.openSettings} style={[styles.vehicleAction, styles.sharingRow]} accessibilityRole="button" accessibilityHint="Opens your location sharing settings">
          <View style={styles.sharingMarker}><View style={styles.sharingDot} /></View>
          <View style={styles.flex}>
            <Text style={styles.sharingTitle}>Location sharing is on</Text>
            <Text style={styles.vehicleDescription}>{sharing.audience}{sharing.battery !== null ? ` · Battery ${sharing.battery}%` : ""}</Text>
          </View>
          <Text style={styles.sharingTime}>{sharing.lastSentAt ? `Updated ${ago(sharing.lastSentAt)}` : "Waiting for update"}</Text>
        </Pressable>
      ) : null}
      <View style={styles.vehicleRow}>
        <View style={styles.flex}>
          <Text style={styles.vehicleSection} accessibilityRole="header">Assigned vehicle</Text>
          <Text style={styles.vehicleName}>{vehicle?.name ?? "No vehicle assigned"}</Text>
          <Text style={styles.vehicleDescription}>
            {vehicle ? vehicle.description || typeLabel(vehicle.type) || "Vehicle details pending" : "Your company can assign a vehicle to you."}
          </Text>
        </View>
        {vehicle ? <VehiclePicture type={vehicle.type} showTypeArt width={106} height={70} /> : null}
      </View>
      {plate || vehicle?.unitNumber ? (
        <View style={styles.vehicleFacts}>
          {plate ? <VehicleDetail label="Plate" value={plate} /> : null}
          {vehicle?.unitNumber ? <VehicleDetail label="Unit" value={vehicle.unitNumber} /> : null}
        </View>
      ) : null}
      {vehicle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Shows how to request this vehicle’s documents"
          onPress={() => Alert.alert(
            `Documents for ${vehicle.name}`,
            dispatchPhone
              ? "Ask dispatch for this vehicle’s registration, insurance, or inspection documents."
              : "Ask your dispatcher for this vehicle’s registration, insurance, or inspection documents. There’s no dispatch phone number on file.",
            dispatchPhone ? [
              { text: "Cancel", style: "cancel" },
              { text: "Call dispatch", onPress: () => void Linking.openURL(`tel:${dispatchPhone}`).catch(() => Alert.alert("Couldn't open the phone app")) }
            ] : [{ text: "OK" }]
          )}
          style={[styles.vehicleAction, styles.vehicleDocuments]}
        >
          <View style={styles.documentsIcon}>
            <Ionicons name="document-text-outline" size={18} color={colors.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.vehicleValue}>Truck documents</Text>
            <Text style={styles.vehicleDescription}>{dispatchPhone ? "Request from dispatch" : "Ask your dispatcher"}</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
        </Pressable>
      ) : null}
    </View>
  );
}

function VehicleDetail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.vehicleFact}>
      <Text style={styles.vehicleDescription}>{label}</Text>
      <Text style={styles.vehicleValue}>{value}</Text>
    </View>
  );
}

const styles = themed(() => ({
  flex: { flex: 1 },
  vehicleCard: { gap: 9, padding: 13, borderRadius: 16, borderWidth: 1, borderColor: isDark ? "#42597e" : "#bdd2ef", backgroundColor: isDark ? "#192943" : "#edf5ff", overflow: "hidden" },
  vehicleSection: { fontSize: 12, fontWeight: "700", color: colors.primary, marginBottom: 2 },
  vehicleRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  vehicleName: { fontSize: 21, fontWeight: "800", color: colors.foreground },
  vehicleDescription: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  vehicleFacts: { flexDirection: "row", flexWrap: "wrap", columnGap: 20, rowGap: 4 },
  vehicleFact: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 6, maxWidth: "100%" },
  vehicleValue: { fontSize: 14, fontWeight: "700", color: colors.foreground, flexShrink: 1 },
  vehicleAction: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 9 },
  sharingRow: { borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 8 },
  sharingTitle: { fontSize: 14, fontWeight: "700", color: colors.success },
  sharingMarker: { width: 24, height: 24, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: colors.successSoft },
  sharingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
  sharingTime: { maxWidth: "37%", flexShrink: 1, fontSize: 12, textAlign: "right", color: colors.mutedForeground },
  vehicleDocuments: { borderWidth: 1, borderColor: isDark ? "#465e84" : "#bcd0ec", borderRadius: 11, backgroundColor: isDark ? "#192c46" : "#f7faff", paddingVertical: 5, paddingHorizontal: 8 },
  documentsIcon: { width: 30, height: 30, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: colors.primarySoft },
  alert: { position: "relative", gap: space.md, padding: 16, paddingLeft: 20, borderRadius: 20, overflow: "hidden", borderWidth: 1.5 },
  alertRed: { backgroundColor: "#fdecec", borderColor: "#e79a9a" },
  alertAmber: { backgroundColor: "#fff4e5", borderColor: "#f5c08d" },
  edge: { position: "absolute", left: 0, top: 0, bottom: 0, width: 6 },
  alertTop: { flexDirection: "row", alignItems: "center", gap: space.md },
  alertIcon: { width: 48, height: 48, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  alertTitle: { fontSize: 19, fontWeight: "700" },
  alertSub: { fontSize: 13, color: "#3f4b5e" },
  alertText: { fontSize: 14, lineHeight: 20, color: "#0f172a" },
  greenBtn: { height: 50, borderRadius: 14, backgroundColor: "#136c35", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  greenText: { fontSize: 15, fontWeight: "700", color: "#ffffff" },
  req: { position: "relative", gap: space.md, padding: 16, paddingLeft: 20, borderRadius: 20, overflow: "hidden", borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.background, ...elevation.md },
  reqTitle: { fontSize: 17, fontWeight: "700", color: colors.foreground },
  reqKicker: { fontSize: 11, fontWeight: "800", letterSpacing: 0.5, color: "#a3470a" },
  route: { gap: 10, padding: 12, borderRadius: 14, backgroundColor: colors.canvas },
  routeRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  routeName: { fontSize: 14.5, fontWeight: "600", color: colors.foreground },
  routeSub: { fontSize: 12.5, color: colors.mutedForeground },
  reqText: { fontSize: 14, lineHeight: 20, color: colors.foreground },
  reqBtns: { flexDirection: "row", gap: space.sm },
  reqBtn: { flex: 1, height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  reqNo: { backgroundColor: colors.background, borderWidth: 1.5, borderColor: colors.border },
  reqNoText: { fontSize: 15, fontWeight: "700", color: colors.foreground },
  reqYes: { backgroundColor: "#136c35" },
  empty: { alignItems: "center", gap: 8, padding: 18, borderRadius: 16, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  emptyIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  emptyTitle: { fontSize: 16, fontWeight: "700", color: colors.foreground },
  emptyText: { fontSize: 13, lineHeight: 18, textAlign: "center", color: colors.mutedForeground, maxWidth: 290 }
}));
