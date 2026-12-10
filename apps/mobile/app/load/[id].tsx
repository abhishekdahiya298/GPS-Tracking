import { NO_PLACE_TEXT } from "@rio-gps/core/place-text";
import { stopZone } from "@rio-gps/core/stop-time";
import { Ionicons } from "@expo/vector-icons";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { formatLoadDistance } from "@rio-gps/core/loads";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ActionSheetIOS, Alert, InteractionManager, Linking, Platform, RefreshControl, ScrollView, Share, Text, View } from "react-native";
import { Banner, Card, EmptyState, Loading, SectionLabel } from "@/components/kit";
import { PressableScale } from "@/components/motion";
import { Placeholder } from "@/components/Placeholder";
import { Button } from "@/components/ui";
import { useNow } from "@/fleet/FleetProvider";
import { loadsApi } from "@/loads/api";
import { agoText, apptWhen, etaText, isEnded, loadState, stopName, stopTimes, time } from "@/loads/model";
import { useFleet } from "@/fleet/FleetProvider";
import { StopLine, ToneChip, toneColors } from "@/loads/parts";
import { PacketSheet } from "@/loads/PacketSheet";
import { ChangeDriverSheet } from "@/loads/ChangeDriverSheet";
import { BrokerDriver, BrokerSummary } from "@/loads/BrokerSummary";
import { InfoChip, StatusPill } from "@/components/chips";
import { loadMeaning } from "@/components/chipMeaning";
import { carrierLoadPill } from "@/loads/carrierModel";
import { routeText, WhereNow } from "@/loads/CarrierCards";
import { LoadProgress } from "@/loads/LoadProgress";
import { useRole } from "@/loads/RoleProvider";
import { hoursMinutes } from "@/driver/model";
import { usePolled } from "@/loads/useLoads";
import { cachedLoad } from "@/loads/summaryCache";
import { loadAttentionPill, loadDocumentGroups, loadFileCount } from "@/docs/model";
import { DocRow, DocumentsEntry, docStyles, useOpenDocument } from "@/docs/parts";
import { useAddress } from "@/map/useAddress";
import { colors, ink, radius, space, themed, type } from "@/theme";

const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const LoadMap = inExpoGo ? null : lazy(() => import("@/loads/LoadMap"));

/** Load details (F4 carriers, B3 brokers): map, status pill, progress bar, where it is, who moves it, stops, paperwork, share. */
export default function LoadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role, can } = useRole();
  // A Viewer reads the load; changing it (edit, deliver, cancel, links, packet) is for roles that may.
  const write = can("loads.write");
  const router = useRouter();
  const { timeZone, units } = useFleet();
  const broker = role === "broker";
  const now = useNow();
  const load = usePolled(() => loadsApi.get(id), [id]);
  // What the list card showed, at once, while the full load comes (bug 20).
  const [cached] = useState(() => cachedLoad(id));
  // Paperwork is further down: ask for it once the page has opened, not in the same breath.
  const [wantPaper, setWantPaper] = useState(false);
  useEffect(() => {
    const t = InteractionManager.runAfterInteractions(() => setWantPaper(true));
    return () => t.cancel();
  }, []);
  const paper = usePolled(() => (wantPaper ? loadsApi.paperwork(id) : Promise.resolve(null)), [id, wantPaper]);
  const [pulling, setPulling] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null);
  const docsY = useRef(0);
  const { opening, open } = useOpenDocument("loads", id);
  // Email packet (F4P, F4Q): a sheet to choose what to send and to whom.
  const [packetOpen, setPacketOpen] = useState(false);
  // Change driver (carriers): another driver or truck for a load that hasn't ended.
  const [changeOpen, setChangeOpen] = useState(false);
  const l = load.data ?? cached?.load ?? null;
  // Showing the list's summary: the timeline, notes and actions wait for the full load.
  const preview = !load.data && !!cached?.preview;
  const addr = useAddress(l?.lastPosition?.latitude, l?.lastPosition?.longitude);

  if (!l) {
    return (
      <View style={styles.wrap}>
        <Stack.Screen options={{ title: "Load" }} />
        {load.error ? (
          <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't open this load" note={load.error}>
            <Button title="Try again" icon="refresh" onPress={() => void load.refresh()} />
          </EmptyState>
        ) : (
          <Loading text="Opening the load…" />
        )}
      </View>
    );
  }

  const st = loadState(l);
  const pill = broker ? { label: st.label, meaning: loadMeaning(l) } : carrierLoadPill(l);
  const tone = toneColors(st.tone);
  const eta = etaText(l, timeZone);
  const late = l.eta?.lateByMinutes;
  const ended = isEnded(l.status);

  async function onPull() {
    setPulling(true);
    await Promise.all([load.refresh(), paper.refresh()]);
    setPulling(false);
  }

  async function share() {
    setBusy("share");
    try {
      const { shipperLink } = await loadsApi.shipperLink(l!.id);
      await Share.share({ message: `Track your delivery ${l!.reference}${l!.customerName ? ` from ${l!.customerName}` : ""}: ${shipperLink}`, url: shipperLink });
      void load.refresh();
    } catch (e) {
      Alert.alert("Couldn't make the link", e instanceof Error ? e.message : "Try again.");
    } finally {
      setBusy(null);
    }
  }

  function outcome(action: "delivered" | "cancel") {
    const verb = action === "delivered" ? "Mark as delivered" : "Cancel load";
    Alert.alert(`${verb}?`, action === "delivered" ? "Tracking stops and the packet goes out if your company sends it on delivery." : "Tracking stops. This can't be undone.", [
      { text: "Back", style: "cancel" },
      {
        text: verb,
        style: action === "cancel" ? "destructive" : "default",
        onPress: async () => {
          try {
            await loadsApi.outcome(l!.id, action);
            void load.refresh();
          } catch (e) {
            Alert.alert("Couldn't change the load", e instanceof Error ? e.message : "Try again.");
          }
        }
      }
    ]);
  }

  function more() {
    const options = ["Mark as delivered", "Cancel load", "Close"];
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions({ options, destructiveButtonIndex: 1, cancelButtonIndex: 2 }, (i) => (i === 0 ? outcome("delivered") : i === 1 ? outcome("cancel") : undefined));
    } else {
      Alert.alert(`Load ${l!.reference}`, undefined, [
        { text: "Mark as delivered", onPress: () => outcome("delivered") },
        { text: "Cancel load", style: "destructive", onPress: () => outcome("cancel") },
        { text: "Close", style: "cancel" }
      ]);
    }
  }

  const call = (phone: string) => void Linking.openURL(`tel:${phone}`);
  const where = addr?.label ?? (l.lastPosition ? NO_PLACE_TEXT : null);
  const docsFor = (stop: "pickup" | "delivery") => paper.data?.items.filter((i) => i.stop === stop && i.mode !== "off") ?? [];
  const stopChip = (stop: "pickup" | "delivery") => {
    const items = docsFor(stop).filter((i) => i.mode === "required");
    if (!items.length) return null;
    const done = items.filter((i) => i.docs.length > 0).length;
    if (done === items.length) return { label: `${items.map((i) => shortLabel(i.label)).join(", ")} ✓`, tone: "good" as const };
    return { label: `${items.filter((i) => !i.docs.length).map((i) => shortLabel(i.label)).join(", ")} ${items.some((i) => i.missing) ? "missing" : "to come"}`, tone: items.some((i) => i.missing) ? ("bad" as const) : ("warn" as const) };
  };

  const miles = formatLoadDistance(l.distance, units?.system ?? "imperial");
  const groups = paper.data ? loadDocumentGroups(paper.data) : [];
  const fileCount = paper.data ? loadFileCount(paper.data) : 0;
  const docsPill = paper.data ? loadAttentionPill(paper.data) : null;
  return (
    <View style={styles.wrap}>
      <Stack.Screen
        options={{
          title: `Load ${l.reference}`,
          headerRight: ended || !write || preview
            ? undefined
            : () => (
                <View style={styles.headActions}>
                  <PressableScale onPress={() => router.push({ pathname: "/load/edit", params: { id: l.id } })} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Edit load ${l.reference}`} style={styles.editBtn}>
                    <Ionicons name="create-outline" size={16} color="#ffffff" />
                    <Text style={styles.editText}>Edit</Text>
                  </PressableScale>
                  <PressableScale onPress={more} hitSlop={8} accessibilityRole="button" accessibilityLabel="More actions">
                    <Ionicons name="ellipsis-horizontal-circle-outline" size={26} color={colors.foreground} />
                  </PressableScale>
                </View>
              )
        }}
      />
      <ScrollView ref={scroll} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}>
        {load.error ? <Banner text={load.data ? `Showing the last update. ${load.error}` : `Showing what the list had. ${load.error}`} /> : null}
        <View style={styles.map}>
          {LoadMap ? (
            <Suspense fallback={<Loading text="Loading map…" />}>
              <LoadMap load={l} markerColor={tone.fg} />
            </Suspense>
          ) : (
            <Placeholder icon="map-outline" title="Route map" note="The map needs the installed RIO GPS app." />
          )}
        </View>

        {broker ? (
          <BrokerSummary load={l} address={addr?.label ?? null} now={now} />
        ) : (
          <Card style={styles.card}>
            <View style={[styles.row, styles.wrapRow]}>
              <StatusPill label={pill.label} meaning={pill.meaning} />
              {eta ? <Text style={styles.strong}>{eta}</Text> : null}
              {/* The website's rule: late after the 15-minute grace (eta.late), in hours and minutes. */}
              {late != null && !ended && !eta.startsWith("Missed") ? <Text style={[type.small, { color: l.eta?.late ? ink(colors.danger) : ink(colors.success), fontWeight: "600" }]}>{l.eta?.late ? `· about ${hoursMinutes(late)} late` : "· on time"}</Text> : null}
            </View>
            {/* Late wins the pill (same rule as the website); the location problem is said here. */}
            {st.note ? (
              <View style={styles.row}>
                <Ionicons name="location-outline" size={15} color={ink(colors.danger)} />
                <Text style={[type.small, { color: ink(colors.danger), fontWeight: "600" }]}>{st.note}</Text>
              </View>
            ) : null}
            <View style={[styles.row, styles.wrapRow]}>
              <Text style={styles.route} numberOfLines={2}>{routeText(l)}</Text>
              {l.intermediateStops?.length ? <InfoChip label={`+${l.intermediateStops.length} stop${l.intermediateStops.length === 1 ? "" : "s"}`} meaning="extra_stops" /> : null}
            </View>
            {l.status !== "cancelled" && l.status !== "declined" ? <LoadProgress load={l} system={units?.system ?? "imperial"} variant="detail" /> : null}
            {miles || l.pickupNumber ? (
              <View style={styles.facts}>
                {miles ? (
                  <View style={styles.fact}>
                    <Text style={styles.factK}>DISTANCE</Text>
                    <Text style={styles.factV}>{miles}</Text>
                  </View>
                ) : null}
                {l.pickupNumber ? (
                  <View style={styles.fact}>
                    <Text style={styles.factK}>PICKUP #</Text>
                    <Text style={styles.factV} selectable>
                      {l.pickupNumber}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            {l.customerName ? (
              <View style={styles.row}>
                <Ionicons name="business-outline" size={16} color={colors.mutedForeground} />
                <Text style={type.small} numberOfLines={1}>{l.customerName}</Text>
              </View>
            ) : null}
            {where ? (
              <WhereNow text={`${l.stale ? "Last seen: " : ""}${where}`} ago={agoText(l.lastPosition!.at, now)} source={l.trackingMode === "vehicle" ? "tracker" : "phone"} />
            ) : (
              <Text style={type.small}>{l.status === "invited" ? (l.trackingMode === "phone" ? "Waiting for the driver to accept in the RIO GPS app." : "Starts when the truck reports.") : l.stale ? "No position yet." : "Waiting for the first location."}</Text>
            )}
          </Card>
        )}

        {paper.data ? <DocumentsEntry count={fileCount} pill={docsPill} onPress={() => scroll.current?.scrollTo({ y: Math.max(0, docsY.current - space.md), animated: true })} /> : null}

        {broker ? (
          <BrokerDriver load={l} now={now} />
        ) : (
          <Card style={styles.card}>
            <Person icon="person" title={l.driverName ?? "No driver yet"} phone={l.driverPhone} onCall={call}>
              {l.vehicle ? <InfoChip label={l.vehicle.name} meaning="vehicle" /> : null}
              <InfoChip label={l.trackingMode === "vehicle" ? "Truck tracker" : "Driver's phone"} meaning={l.trackingMode === "vehicle" ? "tracker" : "phone"} />
            </Person>
            {write && !ended && !preview ? <Button variant="outline" compact title={l.driverName ? "Change driver or truck" : "Choose a driver"} icon="swap-horizontal" onPress={() => setChangeOpen(true)} /> : null}
          </Card>
        )}

        <SectionLabel text="Stops" />
        <Card style={styles.card}>
          <StopLine letter={l.intermediateStops?.length ? "1" : "A"} color={ink(colors.success)} title={`${stopName(l.pickup)} · pickup`} address={l.pickup.address} when={stopTimes(l.events.filter(e => !e.stopIndex), "pickup", stopZone(l.pickup)) ?? (l.pickup.appointmentAt ? apptWhen("Pickup", l.pickup, l.pickup.appointmentAt, timeZone) : null)} chip={stopChip("pickup")} />
          {l.intermediateStops?.map((s, i) => (
            <StopLine key={i} letter={String(i + 2)} color={ink(s.kind === "pickup" ? colors.success : colors.primary)}
              title={`${s.name || s.address.split(",")[0]} · ${s.kind}${s.number ? ` · #${s.number}` : ""}`} address={s.address}
              when={stopTimes(l.events.filter(e => e.stopIndex === i + 1), s.kind, stopZone(s)) ?? (s.appointmentAt ? apptWhen("", s, s.appointmentAt, timeZone) : null)} chip={null} />
          ))}
          <StopLine letter={l.intermediateStops?.length ? String(l.intermediateStops.length + 2) : "B"} color={ink(colors.primary)} title={`${stopName(l.delivery)} · delivery${l.deliveryNumber ? ` · #${l.deliveryNumber}` : ""}`} address={l.delivery.address} when={stopTimes(l.events.filter(e => e.stopIndex == null || e.stopIndex === (l.intermediateStops?.length ?? 0) + 1), "delivery", stopZone(l.delivery)) ?? (l.delivery.appointmentAt ? apptWhen("Appt", l.delivery, l.delivery.appointmentAt, timeZone) : null)} chip={stopChip("delivery")} last />
        </Card>

        {preview ? <Loading text="Loading the rest of the load…" /> : null}

        {l.notes ? (
          <>
            <SectionLabel text="Note for the driver" />
            <Card style={styles.card}>
              <Text style={styles.body}>{l.notes}</Text>
            </Card>
          </>
        ) : null}

        <View onLayout={(e) => (docsY.current = e.nativeEvent.layout.y)} style={styles.docs}>
          <SectionLabel text="Load documents" />
          {paper.data ? (
            <>
              <View style={docStyles.summary}>
                {docsPill ? <ToneChip label={docsPill.label} tone={docsPill.tone} /> : null}
                <Text style={docStyles.note}>{`${fileCount} file${fileCount === 1 ? "" : "s"}${paper.data.packet.sentAt ? ` · packet sent ${time(paper.data.packet.sentAt, timeZone)}` : " · packet not sent yet"}`}</Text>
              </View>
              {groups.map((g) => (
                <View key={g.key} style={styles.docs}>
                  <SectionLabel text={g.key === "pickup" ? `Pickup · ${stopName(l.pickup)}` : g.key === "delivery" ? `Delivery · ${stopName(l.delivery)}` : g.title} />
                  <Card style={docStyles.card}>
                    {g.rows.map((r, i) => (
                      <DocRow
                        key={r.key}
                        first={i === 0}
                        icon={r.photo ? "image-outline" : "document-text-outline"}
                        title={r.label}
                        sub={r.at ? `${r.by} · ${time(r.at, timeZone)}` : r.pill?.label === "Optional" ? "Nothing sent yet" : "The driver sends it from the app"}
                        pill={r.pill}
                        info={r.inPacket ? "In packet" : null}
                        opening={opening === r.docId}
                        onView={r.docId ? () => void open(r.docId!) : null}
                      />
                    ))}
                  </Card>
                  {g.note ? <Text style={docStyles.note}>{g.note}</Text> : null}
                </View>
              ))}
              {groups.length === 0 ? <Text style={docStyles.note}>No paperwork is asked for on this load.</Text> : null}
            </>
          ) : (
            <Card style={styles.card}>
              <Text style={type.small}>{paper.error ?? "Loading…"}</Text>
            </Card>
          )}
          {write && paper.data && fileCount > 0 ? (
            <Button variant="outline" title={paper.data.packet.sentAt ? "Email packet again" : "Email packet"} icon="mail-outline" onPress={() => setPacketOpen(true)} />
          ) : null}
          <Text style={docStyles.note}>{`View only in the app. To add a file or change what goes into the packet, use the website: Loads › ${l.reference} › Paperwork.`}</Text>
        </View>

        {!ended && write && !preview ? <Button title={l.hasShipperLink ? "Share live link again" : "Share live link with customer"} icon="link-outline" loading={busy === "share"} onPress={() => void share()} /> : null}
        {!ended && write ? <Text style={styles.hint}>Your customer sees the truck, the stops and the ETA, without signing in. Driver name and phone stay hidden.</Text> : null}
      </ScrollView>
      {write && !broker && !ended && !preview ? (
        <ChangeDriverSheet
          visible={changeOpen}
          load={l}
          onClose={() => setChangeOpen(false)}
          onDone={(name) => {
            void load.refresh();
            Alert.alert("Driver changed", `${l.reference} is now with ${name}.`);
          }}
        />
      ) : null}
      {write && paper.data ? <PacketSheet visible={packetOpen} onClose={() => setPacketOpen(false)} loadId={l.id} reference={l.reference} paperwork={paper.data} onSent={() => void paper.refresh()} /> : null}
    </View>
  );
}

/** Who moves it (F4): initials, name, then their vehicle and how the load is followed as info chips. */
function Person({ icon, title, phone, onCall, children }: { icon: "person" | "business"; title: string; phone: string | null; onCall: (p: string) => void; children?: ReactNode }) {
  const letters = icon === "person" && title !== "No driver yet" ? title.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") : null;
  return (
    <View style={styles.row}>
      <View style={styles.avatar}>
        {letters ? <Text style={styles.initials}>{letters}</Text> : <Ionicons name={icon} size={18} color={colors.primary} />}
      </View>
      <View style={[styles.flex, styles.personBody]}>
        <Text style={type.rowTitle} numberOfLines={1}>{title}</Text>
        <View style={[styles.row, styles.wrapRow]}>{children}</View>
      </View>
      {phone ? (
        <PressableScale onPress={() => onCall(phone)} hitSlop={{ top: 4, bottom: 4 }} style={styles.call} accessibilityRole="button" accessibilityLabel={`Call ${title}`}>
          <Ionicons name="call-outline" size={16} color={colors.foreground} />
          <Text style={styles.callText}>Call</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

/** "Bill of lading (BOL)" → "BOL"; other labels as they are. */
const shortLabel = (label: string) => /\(([^)]+)\)/.exec(label)?.[1] ?? label;


const styles = themed(() => ({
  headActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  editBtn: { flexDirection: "row", alignItems: "center", gap: 5, height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: colors.primary },
  editText: { fontSize: 14, fontWeight: "700", color: "#ffffff" },
  facts: { flexDirection: "row", gap: 8 },
  fact: { flex: 1, gap: 2, padding: 9, borderRadius: radius.md, backgroundColor: colors.muted },
  factK: { fontSize: 11, fontWeight: "800", letterSpacing: 0.5, color: colors.mutedForeground },
  factV: { fontSize: 16, fontWeight: "800", color: colors.foreground },
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  map: { height: 230, borderRadius: radius.xl + 2, overflow: "hidden", borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted },
  card: { gap: space.sm + 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  strong: { fontSize: 14, fontWeight: "800", color: colors.foreground },
  body: { fontSize: 14, lineHeight: 20, color: colors.foreground },
  line: { height: 1, backgroundColor: colors.border },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  call: { flexDirection: "row", alignItems: "center", gap: 5, height: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  callText: { fontSize: 13, fontWeight: "700", color: colors.foreground },
  wrapRow: { flexWrap: "wrap", rowGap: space.xs },
  route: { fontSize: 17, lineHeight: 22, fontWeight: "600", color: colors.foreground, flexShrink: 1 },
  initials: { fontSize: 13, fontWeight: "700", color: colors.primary },
  personBody: { gap: space.xs },
  hint: { ...type.caption, textAlign: "center", paddingHorizontal: space.md },
  docs: { gap: space.md }
}));
