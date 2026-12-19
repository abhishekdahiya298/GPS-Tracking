import { Avatar } from "@/components/Avatar";
import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Linking, RefreshControl, ScrollView, Text, View } from "react-native";
import { Card, EmptyState, Loading, SectionLabel, VehiclePicture } from "@/components/kit";
import { Button } from "@/components/ui";
import { useFleet, useNow } from "@/fleet/FleetProvider";
import { loadsApi } from "@/loads/api";
import { useRole } from "@/loads/RoleProvider";
import { attentionPill } from "@/docs/model";
import { DocumentsEntry } from "@/docs/parts";
import { driverState, licenceChip, licenceDays, type LoadSummary } from "@/loads/model";
import { LoadStageSheet } from "@/loads/StagePill";
import { ActionButton } from "@/components/ActionButton";
import { toneColors } from "@/loads/parts";
import { LoadListRow, RowLine } from "@/loads/LoadListRow";
import { InfoChip, StatusPill } from "@/components/chips";
import { driverMeaning } from "@/components/chipMeaning";
import { CarrierLoadCard, locate, WhereNow } from "@/loads/CarrierCards";
import { driverLoadHistory, licencePill, whereLine } from "@/loads/carrierModel";
import { usePolled } from "@/loads/useLoads";
import { useAddress } from "@/map/useAddress";
import { colors, radius, space, themed, type } from "@/theme";
import { MilesSplit } from "@/components/MilesSplit";

/** A driver (O4 with F6): status pill, truck chip, where now, Call and Map, their load, licence and documents. */
export default function DriverDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can } = useRole();
  const now = useNow();
  const { units } = useFleet();
  const one = usePolled(() => loadsApi.driver(id), [id]);
  const docs = usePolled(() => loadsApi.driverDocs(id), [id]);
  const history = usePolled(() => (can("loads.read") ? loadsApi.driverLoadPage(id, 30) : Promise.resolve({ loads: [], total: 0 })), [id]);
  const miles = usePolled(() => (can("loads.read") ? loadsApi.driverMiles(id).catch(() => null) : Promise.resolve(null)), [id]);
  const [pulling, setPulling] = useState(false);
  const [asking, setAsking] = useState(false);
  /** The load whose status pill was tapped (its stage sheet is open). */
  const [stageFor, setStageFor] = useState<LoadSummary | null>(null);
  const setStatus = can("loads.write") ? setStageFor : undefined;
  const d = one.data ?? null;
  const addr = useAddress(d?.where?.latitude, d?.where?.longitude);
  const past = driverLoadHistory(history.data?.loads, d?.load?.id ?? d?.request?.id);
  const pastTotal = Math.max(past.length, (history.data?.total ?? 0) - (d?.load || d?.request ? 1 : 0));

  if (!d) {
    return (
      <View style={styles.wrap}>
        <Stack.Screen options={{ title: "Driver" }} />
        {one.error ? <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't load" note={one.error} /> : one.loading ? <Loading text="Loading…" /> : <EmptyState icon="person-outline" title="Driver not found" note="They may have been removed." />}
      </View>
    );
  }

  const st = driverState(d, Date.now(), (k) => units.fmtSpeed(k));
  const [stLabel, stDetail] = st.label.split(" · ");
  const where = whereLine(d, addr?.label ?? null, now);
  const lic = licenceChip(d.licenseExpiresOn);
  const days = licenceDays(d.licenseExpiresOn);
  const licPill = licencePill(d.licenseExpiresOn);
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
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={async () => (setPulling(true), await Promise.all([one.refresh(), docs.refresh(), history.refresh()]), setPulling(false))} tintColor={colors.primary} colors={[colors.primary]} />}
      >
        <Card style={styles.card}>
          <View style={styles.row}>
            <Avatar name={d.name} size={48} photo={d.photoVersion ? { kind: "driver", driverId: d.id, version: d.photoVersion } : null} />
            <View style={[styles.flex, styles.head]}>
              <Text style={type.title} numberOfLines={1}>{d.name}</Text>
              <View style={[styles.row, styles.wrapRow]}>
                <StatusPill label={stLabel ?? st.label} detail={stDetail} meaning={driverMeaning(st.key)} />
                {d.vehicle ? (
                  <InfoChip label={`${d.vehicle.name}${d.vehicle.licensePlate ? ` ${d.vehicle.licensePlate}` : ""}`} picture={<VehiclePicture type={d.vehicle.type} state={st.key === "no_signal" ? "offline" : (d.vehicle.live?.moving ?? d.vehicle.moving) ? "moving" : "stopped"} width={26} height={20} />} />
                ) : (
                  <InfoChip label="No truck" meaning="no_device" />
                )}
              </View>
            </View>
          </View>
          {where ? <WhereNow text={where.text} ago={where.ago} source={where.source} /> : null}
          {d.app.batteryPct != null ? (
            <View style={styles.row}>
              <Ionicons name="battery-half-outline" size={16} color={colors.mutedForeground} />
              <Text style={type.small}>{`Phone battery ${d.app.batteryPct}%${d.app.charging ? " · charging" : ""}`}</Text>
            </View>
          ) : null}
          <View style={styles.pair}>
            {d.phone ? <ActionButton action="call" grow={false} label={`Call ${d.name}`} onPress={() => void Linking.openURL(`tel:${d.phone}`)} /> : null}
            {d.where ? <ActionButton action="map" grow={false} label={`Show ${d.name} on the map`} onPress={() => locate(router, d)} /> : null}
            {(d.app.state === "location_off" || (d.app.state === "stale" && !d.vehicle?.live)) && d.app.canNotify && can("vehicles.update") ? <Button title="Ask to turn on" icon="location-outline" loading={asking} onPress={() => void ask()} compact /> : null}
          </View>
        </Card>

        <SectionLabel text="Load" />
        {d.load ? (
          <CarrierLoadCard load={d.load} now={now} system={units.system} onOpen={(lid) => router.push({ pathname: "/load/[id]", params: { id: lid } })} onStatus={setStatus} />
        ) : d.request ? (
          <Card style={styles.card}>
            <Text style={type.small}>{`Request sent · ${d.request.reference}. Waiting for ${d.name.split(" ")[0]} to accept it in the app.`}</Text>
            <Button variant="outline" title={`Open ${d.request.reference}`} icon="cube-outline" onPress={() => router.push({ pathname: "/load/[id]", params: { id: d.request!.id } })} />
          </Card>
        ) : (
          <Card style={styles.card}>
            <Text style={type.small}>No load right now.</Text>
            {can("loads.write") ? <Button title={`New load for ${d.name.split(" ")[0]}`} icon="add" onPress={() => router.push({ pathname: "/load/new", params: { driver: d.id } })} /> : null}
          </Card>
        )}

        {/* Miles (owner, 2026-12-19): the 30-day split, and a button to every week or month, day by day. */}
        {can("loads.read") ? (
          <>
            <SectionLabel text="Miles · last 30 days" />
            <Card style={styles.card}>
              {miles.data && miles.data.totalM > 0 ? (
                <>
                  <MilesSplit loaded={Math.round(units.dist(miles.data.loadedM / 1000))} empty={Math.round(units.dist(miles.data.emptyM / 1000))} unit={units.distance} />
                  <Text style={type.small}>
                    {miles.data.loads} {miles.data.loads === 1 ? "load" : "loads"} · {units.fmtDist(miles.data.totalM / 1000, 0)} in all
                  </Text>
                </>
              ) : (
                <Text style={type.small}>No loaded or empty miles in the last 30 days.</Text>
              )}
              <Button variant="outline" title="See miles by week or month" icon="speedometer-outline" onPress={() => router.push({ pathname: "/driver-detail/miles/[id]", params: { id: d.id, name: d.name } })} />
            </Card>
          </>
        ) : null}

        {/* Every other load this driver had: delivered, cancelled, the next one. Tap one for its stops, timeline and paperwork. */}
        {past.length > 0 ? (
          <>
            {/* The newest five as short rows, then every load on its own screen (owner, 2026-12-19). */}
            <SectionLabel text={`Load history (${pastTotal})`} />
            <View style={styles.historyList}>
              {past.slice(0, 5).map((l, i) => (
                <View key={l.id}>
                  {i > 0 ? <RowLine /> : null}
                  <LoadListRow load={l} now={now} showDriver={false} onOpen={(lid) => router.push({ pathname: "/load/[id]", params: { id: lid } })} onStatus={setStatus} />
                </View>
              ))}
            </View>
            {pastTotal > 5 ? (
              <Button variant="outline" title={`View all ${pastTotal} loads`} icon="list-outline" onPress={() => router.push({ pathname: "/driver-detail/loads/[id]", params: { id: d.id, name: d.name } })} />
            ) : null}
          </>
        ) : null}

        <SectionLabel text="Licence and documents" />
        <Card style={styles.card}>
          <View style={styles.row}>
            <View style={[styles.docIcon, { backgroundColor: licTone.bg }]}>
              <Ionicons name="id-card-outline" size={22} color={licTone.fg} />
            </View>
            <View style={styles.flex}>
              <Text style={type.rowTitle}>{d.licenseNumber ? `Licence ${d.licenseNumber}` : "Driver's licence"}</Text>
              <Text style={type.small}>
                {d.licenseExpiresOn ? `Expires ${new Date(`${d.licenseExpiresOn}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}` : "No expiry date yet"}
              </Text>
              {licPill ? <StatusPill label={licPill.label} tone={licPill.tone} meaning={licPill.meaning} style={styles.licPill} /> : days != null ? <StatusPill label="Valid" meaning="valid_until" style={styles.licPill} /> : null}
            </View>
          </View>
        </Card>
        <DocumentsEntry
          count={docs.data ? docs.data.length : null}
          pill={docs.data ? attentionPill(docs.data) : null}
          sub={docs.error && !docs.data ? docs.error : docs.data && docs.data.length === 0 ? "None yet. Add them on the website." : null}
          onPress={() => router.push({ pathname: "/driver-docs/[id]", params: { id: d.id, name: d.name } })}
        />
      </ScrollView>
      <LoadStageSheet load={stageFor} onClose={() => setStageFor(null)} onChanged={() => void Promise.all([one.refresh(), history.refresh()])} />
    </View>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  card: { gap: space.sm + 2 },
  history: { gap: space.sm },
  historyList: { borderRadius: radius.xl, overflow: "hidden", borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  pair: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  flex: { flex: 1, minWidth: 0 },
  body: { fontSize: 14, lineHeight: 20, color: colors.foreground },
  head: { gap: space.xs },
  wrapRow: { flexWrap: "wrap", rowGap: space.xs },
  licPill: { marginTop: space.xs },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  docIcon: { width: 44, height: 44, borderRadius: radius.lg, alignItems: "center", justifyContent: "center" }
}));
