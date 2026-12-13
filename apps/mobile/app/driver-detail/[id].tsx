import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Linking, RefreshControl, ScrollView, Text, View } from "react-native";
import { Card, EmptyState, Loading, SectionLabel } from "@/components/kit";
import { Button } from "@/components/ui";
import { useFleet, useNow } from "@/fleet/FleetProvider";
import { loadsApi } from "@/loads/api";
import { useRole } from "@/loads/RoleProvider";
import { agoText, driverState, licenceChip, licenceDays } from "@/loads/model";
import { LoadCard, ToneChip, toneColors } from "@/loads/parts";
import { usePolled } from "@/loads/useLoads";
import { useAddress } from "@/map/useAddress";
import { colors, radius, space, themed, type } from "@/theme";

const KIND_LABEL: Record<string, string> = { licence: "Driver's licence", license: "Driver's licence", medical: "Medical card", contract: "Contract / hire papers", id: "ID / work permit", insurance: "Insurance", other: "Other" };

/** A driver (O4 with F6): what they are doing, their load, call, ask for location, licence and documents. */
export default function DriverDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can } = useRole();
  const now = useNow();
  const { units } = useFleet();
  const one = usePolled(() => loadsApi.driver(id), [id]);
  const docs = usePolled(() => loadsApi.driverDocs(id), [id]);
  const [pulling, setPulling] = useState(false);
  const [asking, setAsking] = useState(false);
  const d = one.data ?? null;
  const addr = useAddress(d?.where?.latitude, d?.where?.longitude);

  if (!d) {
    return (
      <View style={styles.wrap}>
        <Stack.Screen options={{ title: "Driver" }} />
        {one.error ? <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't load" note={one.error} /> : one.loading ? <Loading text="Loading…" /> : <EmptyState icon="person-outline" title="Driver not found" note="They may have been removed." />}
      </View>
    );
  }

  const st = driverState(d, Date.now(), (k) => units.fmtSpeed(k));
  const lic = licenceChip(d.licenseExpiresOn);
  const days = licenceDays(d.licenseExpiresOn);
  const licTone = toneColors(lic.tone);

  async function ask() {
    setAsking(true);
    try {
      await loadsApi.askLocation(d!.id);
      Alert.alert("Asked", `${d!.name.split(" ")[0]} gets a notification to turn location on.`);
      void one.refresh();
    } catch (e) {
      Alert.alert("Couldn't ask", e instanceof Error ? e.message : "Try again.");
    } finally {
      setAsking(false);
    }
  }

  return (
    <View style={styles.wrap}>
      <Stack.Screen options={{ title: d.name }} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={async () => (setPulling(true), await Promise.all([one.refresh(), docs.refresh()]), setPulling(false))} tintColor={colors.primary} colors={[colors.primary]} />}
      >
        <Card style={styles.card}>
          <View style={styles.row}>
            <View style={styles.avatar}>
              <Ionicons name="person" size={24} color={colors.primary} />
            </View>
            <View style={styles.flex}>
              <Text style={type.title} numberOfLines={1}>{d.name}</Text>
              <Text style={type.small} numberOfLines={1}>{d.vehicle ? `${d.vehicle.name}${d.vehicle.licensePlate ? ` · ${d.vehicle.licensePlate}` : ""}` : "No truck"}</Text>
            </View>
            <ToneChip label={st.label} tone={st.tone} />
          </View>
          {d.where ? (
            <View style={styles.row}>
              <Ionicons name="location-outline" size={16} color={colors.mutedForeground} />
              <Text style={[styles.body, styles.flex]} numberOfLines={2}>{`${addr?.label ?? `${d.where.latitude.toFixed(4)}, ${d.where.longitude.toFixed(4)}`} · ${agoText(d.where.at, now)}`}</Text>
            </View>
          ) : null}
          {d.app.batteryPct != null ? (
            <View style={styles.row}>
              <Ionicons name="battery-half-outline" size={16} color={colors.mutedForeground} />
              <Text style={type.small}>{`Phone battery ${d.app.batteryPct}%${d.app.charging ? " · charging" : ""}`}</Text>
            </View>
          ) : null}
          <View style={styles.pair}>
            {d.phone ? <Button variant="outline" title="Call" icon="call-outline" onPress={() => void Linking.openURL(`tel:${d.phone}`)} compact /> : null}
            {d.app.state === "location_off" && d.app.canNotify && can("vehicles.update") ? <Button title="Ask to turn on" icon="location-outline" loading={asking} onPress={() => void ask()} compact /> : null}
          </View>
        </Card>

        <SectionLabel text="Load" />
        {d.load ? (
          <LoadCard load={d.load} broker={false} now={now} onPress={(lid) => router.push({ pathname: "/load/[id]", params: { id: lid } })} />
        ) : (
          <Card style={styles.card}>
            <Text style={type.small}>No load right now.</Text>
            {can("loads.write") ? <Button title={`New load for ${d.name.split(" ")[0]}`} icon="add" onPress={() => router.push({ pathname: "/load/new", params: { driver: d.id } })} /> : null}
          </Card>
        )}

        <SectionLabel text="Licence and documents" />
        <Card style={styles.card}>
          <View style={styles.row}>
            <View style={[styles.docIcon, { backgroundColor: licTone.bg }]}>
              <Ionicons name="id-card-outline" size={22} color={licTone.fg} />
            </View>
            <View style={styles.flex}>
              <Text style={type.rowTitle}>{d.licenseNumber ? `Licence ${d.licenseNumber}` : "Driver's licence"}</Text>
              <Text style={[type.small, { color: licTone.fg, fontWeight: "600" }]}>
                {d.licenseExpiresOn ? `Expires ${new Date(`${d.licenseExpiresOn}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}${days != null && days >= 0 && days <= 30 ? ` · in ${days} days` : ""}` : "No expiry date yet"}
              </Text>
            </View>
          </View>
          {(docs.data ?? []).map((doc) => (
            <View key={doc.id} style={[styles.row, styles.docRow]}>
              <Ionicons name="document-text-outline" size={20} color={colors.mutedForeground} />
              <View style={styles.flex}>
                <Text style={styles.body} numberOfLines={1}>{doc.title || KIND_LABEL[doc.kind] || doc.kind}</Text>
                <Text style={type.caption}>{doc.expiresOn ? `Expires ${doc.expiresOn}` : `Added ${new Date(doc.createdAt).toLocaleDateString()}`}</Text>
              </View>
            </View>
          ))}
          {docs.data && docs.data.length === 0 ? <Text style={type.caption}>No documents yet. Add them on the website: driver › Driver documents.</Text> : null}
          {docs.error && !docs.data ? <Text style={type.caption}>{docs.error}</Text> : null}
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  card: { gap: space.sm + 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  pair: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  flex: { flex: 1, minWidth: 0 },
  body: { fontSize: 14, lineHeight: 20, color: colors.foreground },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  docIcon: { width: 44, height: 44, borderRadius: radius.lg, alignItems: "center", justifyContent: "center" },
  docRow: { borderTopWidth: 1, borderTopColor: colors.muted, paddingTop: space.sm }
}));
