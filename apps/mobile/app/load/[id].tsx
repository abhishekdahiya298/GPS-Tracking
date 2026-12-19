import { NO_PLACE_TEXT } from "@rio-gps/core/place-text";
import { stopZone } from "@rio-gps/core/stop-time";
import { Ionicons } from "@expo/vector-icons";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { formatLoadDistance } from "@rio-gps/core/loads";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, InteractionManager, Linking, RefreshControl, ScrollView, Share, Text, View } from "react-native";
import { Banner, Card, EmptyState, Loading, SectionLabel } from "@/components/kit";
import { PressableScale } from "@/components/motion";
import { Placeholder } from "@/components/Placeholder";
import { Button } from "@/components/ui";
import { useNow } from "@/fleet/FleetProvider";
import { loadsApi } from "@/loads/api";
import { agoText, etaText, isEnded, loadCardTint, loadState, stopEnds, stopExpects, stopName, stopTimes, time } from "@/loads/model";
import { OptionSheet, type SheetOption } from "@/components/OptionSheet";
import { FileSourceSheet } from "@/components/FileSourceSheet";
import { OFFICE_DOCS, type OfficeDocKey } from "@/loads/api";
import { useFleet } from "@/fleet/FleetProvider";
import { StopLine, StopsPair, ToneChip, toneColors, toneWash } from "@/loads/parts";
import { LoadStageSheet, LoadStatusPill } from "@/loads/StagePill";
import { canSetStage } from "@/loads/stageModel";
import { ActionButton, ActionRow } from "@/components/ActionButton";
import { ACTIONS } from "@/components/actions";
import { PacketSheet } from "@/loads/PacketSheet";
import { ChangeDriverSheet } from "@/loads/ChangeDriverSheet";
import { BrokerDriver, BrokerSummary } from "@/loads/BrokerSummary";
import { InfoChip, StatusEdge } from "@/components/chips";
import { loadMeaning, meaningOf } from "@/components/chipMeaning";
import { carrierLoadPill } from "@/loads/carrierModel";
import { WhereNow } from "@/loads/CarrierCards";
import { LoadProgress } from "@/loads/LoadProgress";
import { useRole } from "@/loads/RoleProvider";
import { hoursMinutes } from "@/driver/model";
import { usePolled } from "@/loads/useLoads";
import { cachedLoad } from "@/loads/summaryCache";
import { fuelReceiptsNote, loadAttentionPill, loadDocActions, loadDocumentGroups, loadFileCount } from "@/docs/model";
import { DocRow, docStyles, useOpenDocument } from "@/docs/parts";
import { useAddress } from "@/map/useAddress";
import { colors, ink, radius, space, themed, type } from "@/theme";

const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const LoadMap = inExpoGo ? null : lazy(() => import("@/loads/LoadMap"));

/** Load details (F4 carriers, B3 brokers): map, status pill, progress bar, where it is, who moves it, stops, paperwork, share. */
export default function LoadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role, can, locked } = useRole();
  // The customer's live link is a plan feature (shipper_links): no button that can only fail.
  const canShare = !locked("shipper_links");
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
  const [moreOpen, setMoreOpen] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [docKind, setDocKind] = useState<OfficeDocKey | null>(null);
  const scroll = useRef<ScrollView>(null);
  const docsY = useRef(0);
  const { opening, open } = useOpenDocument("loads", id);
  // Email packet (F4P, F4Q): a sheet to choose what to send and to whom.
  const [packetOpen, setPacketOpen] = useState(false);
  const [showMap, setShowMap] = useState(false);
  // Change driver (carriers): another driver or truck for a load that hasn't ended.
  const [changeOpen, setChangeOpen] = useState(false);
  // Change status: the status pill at the top and the "Change status" button open the same sheet as the list cards.
  const [stageOpen, setStageOpen] = useState(false);
  const fuelY = useRef<number | null>(null);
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
  // The top card wears the status colour of the load's list card (core loadTint): wash, edge and pill agree.
  const wash = toneWash(loadCardTint(l, now, pill.meaning === "needs_driver"));
  // Only an accepted load that has not ended, for people who can change loads (the list's rule).
  const ends = stopEnds(l, now);
  const canStage = write && !preview && canSetStage(l, true, pill.meaning === "needs_driver");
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
    const verb = action === "delivered" ? ACTIONS.delivered.label : "Cancel load";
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

  /** Archive (off the lists, everything kept) or bring back; only a finished load. */
  async function archive(on: boolean) {
    try {
      await loadsApi.archive(l!.id, on);
      void load.refresh();
      Alert.alert(on ? "Archived" : "Back on your lists", on ? `${l!.reference} is under the Archived filter. Its paperwork and history are kept.` : `${l!.reference} shows on the Loads list again.`);
    } catch (e) {
      Alert.alert("Couldn't change the load", e instanceof Error ? e.message : "Try again.");
    }
  }

  /** Delete for good: only a load that never started (the server refuses any other). */
  function remove() {
    Alert.alert(`Delete load ${l!.reference}?`, "It never started, so it can be removed for good. This can't be undone.", [
      { text: "Back", style: "cancel" },
      {
        text: "Delete load",
        style: "destructive",
        onPress: async () => {
          try {
            await loadsApi.remove(l!.id);
            router.back();
          } catch (e) {
            Alert.alert("Couldn't delete the load", e instanceof Error ? e.message : "Try again.");
          }
        }
      }
    ]);
  }

  type More = "delivered" | "cancel" | "edit" | "archive" | "restore" | "delete" | "status";
  const moreOptions: SheetOption<More>[] = ended
    ? [
        { value: "edit", label: "Edit details", note: "Load number, customer, numbers and notes. Stops, times and driver stay as they happened.", icon: "create-outline" },
        l.archivedAt ? { value: "restore", label: "Bring back to the list", icon: "arrow-undo-outline" } : { value: "archive", label: "Archive", note: "Takes it off your lists. Paperwork and history are kept.", icon: "archive-outline" },
        ...(l.canDelete ? [{ value: "delete" as const, label: "Delete load", note: "It never started, so it can be removed for good.", icon: "trash-outline" as const, danger: true }] : [])
      ]
    : [
        // When the tracker or phone missed a stop: say where the load really is (the same sheet as the status pill).
        ...(canStage ? [{ value: "status" as const, label: ACTIONS.change_status.label, note: "To pickup, at pickup, in transit or at delivery.", icon: "flag-outline" as const }] : []),
        { value: "delivered", label: ACTIONS.delivered.label, icon: "checkmark-circle-outline" },
        { value: "cancel", label: "Cancel load", icon: "close-circle-outline", danger: true },
        ...(l.canDelete ? [{ value: "delete" as const, label: "Delete load", note: "It hasn't started, so it can be removed for good.", icon: "trash-outline" as const, danger: true }] : [])
      ];
  function onMore(v: More) {
    // Let this sheet close before the next opens (two modals at once fail on iOS).
    if (v === "status") setTimeout(() => setStageOpen(true), 350);
    else if (v === "delivered" || v === "cancel") outcome(v);
    else if (v === "edit") router.push({ pathname: "/load/edit", params: { id: l!.id } });
    else if (v === "archive" || v === "restore") void archive(v === "archive");
    else remove();
  }

  /** Adds a company document (rate confirmation, carrier packet…): choose what it is, then where the file is. */
  async function addDocument(file: { uri: string; name: string; type: string }) {
    if (!docKind) return;
    setBusy("doc");
    try {
      await loadsApi.addDocument(l!.id, docKind, file);
      await paper.refresh();
    } catch (e) {
      Alert.alert("Couldn't add the file", e instanceof Error ? e.message : "Try again.");
    } finally {
      setBusy(null);
      setDocKind(null);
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
  const docActions = loadDocActions(paper.data ?? null, write);
  const fuelNote = paper.data ? fuelReceiptsNote(paper.data) : null;
  const toDocs = (y: number | null = 0) => scroll.current?.scrollTo({ y: Math.max(0, docsY.current + (y ?? 0) - space.md), animated: true });
  return (
    <View style={styles.wrap}>
      <Stack.Screen
        options={{
          title: `Load ${l.reference}`,
          // A finished load keeps Edit (its details) and More (archive, delete if it never started).
          headerRight: !write || preview
            ? undefined
            : () => (
                <View style={styles.headActions}>
                  <PressableScale onPress={() => router.push({ pathname: "/load/edit", params: { id: l.id } })} hitSlop={8} accessibilityRole="button" accessibilityLabel={ended ? `Edit the details of load ${l.reference}` : `Edit load ${l.reference}`} style={styles.editBtn}>
                    <Ionicons name="create-outline" size={16} color="#ffffff" />
                    <Text style={styles.editText}>Edit</Text>
                  </PressableScale>
                  <PressableScale onPress={() => setMoreOpen(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="More actions">
                    <Ionicons name="ellipsis-horizontal-circle-outline" size={26} color={colors.foreground} />
                  </PressableScale>
                </View>
              )
        }}
      />
      <ScrollView ref={scroll} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.primary} colors={[colors.primary]} />}>
        {load.error ? <Banner text={load.data ? `Showing the last update. ${load.error}` : `Showing what the list had. ${load.error}`} /> : null}

        {broker ? (
          <BrokerSummary load={l} address={addr?.label ?? null} now={now} onStatus={canStage ? () => setStageOpen(true) : undefined} />
        ) : (
          <Card style={[styles.card, styles.tinted, { backgroundColor: wash.bg, borderColor: wash.border }]}>
            <StatusEdge tone={meaningOf(pill.meaning).tone} />
            <View style={[styles.row, styles.wrapRow]}>
              <LoadStatusPill load={l} label={pill.label} meaning={pill.meaning} onStatus={canStage ? () => setStageOpen(true) : undefined} />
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
            {/* Pickup (green) and delivery (red) with their appointments, each in its stop's time zone. */}
            <StopsPair pickup={ends.pickup} delivery={ends.delivery} />
            {l.intermediateStops?.length ? <InfoChip label={`+${l.intermediateStops.length} stop${l.intermediateStops.length === 1 ? "" : "s"}`} meaning="extra_stops" /> : null}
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
              <WhereNow text={`${l.stale ? "Last seen: " : ""}${where}`} ago={agoText(l.lastPosition!.at, now)} source={l.trackingMode === "vehicle" || l.truckTracker ? "tracker" : "phone"} />
            ) : (
              <Text style={type.small}>{l.status === "invited" ? (l.trackingMode === "phone" ? "Waiting for the driver to accept in the RIO GPS app." : "Starts when the truck reports.") : l.stale ? "No position yet." : "Waiting for the first location."}</Text>
            )}
          </Card>
        )}

        {/* What can be done with this load, as labelled buttons: its status and its documents. */}
        {canStage || docActions.length ? (
          <ActionRow>
            {canStage ? <ActionButton action="change_status" label={`Change status of load ${l.reference}`} onPress={() => setStageOpen(true)} /> : null}
            {docActions.map((a) =>
              a.key === "documents" ? (
                <ActionButton key={a.key} action="documents" count={a.count} hint={docsPill?.label} onPress={() => toDocs()} />
              ) : a.key === "fuel_list" ? (
                <ActionButton key={a.key} action="fuel_list" count={a.count} hint="The driver's fuel receipts for this load" onPress={() => toDocs(fuelY.current)} />
              ) : (
                <ActionButton key={a.key} action="add_document" loading={busy === "doc"} onPress={() => setKindOpen(true)} />
              )
            )}
          </ActionRow>
        ) : null}
        {/* What still needs attention in the documents ("POD missing"), said beside the buttons. */}
        {docsPill ? (
          <View style={docStyles.summary}>
            <ToneChip label={docsPill.label} tone={docsPill.tone} />
          </View>
        ) : null}

        {broker ? (
          <BrokerDriver load={l} now={now} />
        ) : (
          <Card style={styles.card}>
            <Person icon="person" title={l.driverName ?? "No driver yet"} phone={l.driverPhone} onCall={call}>
              {l.vehicle ? <InfoChip label={l.vehicle.name} meaning="vehicle" /> : null}
              <InfoChip label={l.trackingMode === "vehicle" ? "Truck tracker" : l.truckTracker ? `${l.truckTracker} tracker` : "Driver's phone"} meaning={l.trackingMode === "vehicle" || l.truckTracker ? "tracker" : "phone"} />
            </Person>
            {l.coDriverPhone ? (
              <Person icon="person" title={l.coDriverName ?? "Second driver"} phone={l.coDriverPhone} onCall={call}>
                <InfoChip label="Team driver" meaning="drivers" />
              </Person>
            ) : null}
            {write && !ended && !preview ? <Button variant="outline" compact title={l.driverName ? "Change driver or truck" : "Choose a driver"} icon="swap-horizontal" onPress={() => setChangeOpen(true)} /> : null}
          </Card>
        )}

        <Button variant="outline" title={showMap ? "Hide map" : "Show on map"} icon={showMap ? "chevron-up" : "map-outline"} onPress={() => setShowMap((v) => !v)} />
        {/* The map waits for a tap (owner, 2026-12-19): the load's facts come first, the map when wanted. */}
        {showMap ? (
          <View style={styles.map}>
            {LoadMap ? (
              <Suspense fallback={<Loading text="Loading map…" />}>
                <LoadMap load={l} markerColor={tone.fg} />
              </Suspense>
            ) : (
              <Placeholder icon="map-outline" title="Route map" note="The map needs the installed RIO GPS app." />
            )}
          </View>
        ) : null}
        <SectionLabel text="Stops" />
        <Card style={styles.card}>
          <StopLine letter={l.intermediateStops?.length ? "1" : "A"} kind="pickup" title={stopName(l.pickup)} address={l.pickup.address} when={stopTimes(l.events.filter(e => !e.stopIndex), "pickup", stopZone(l.pickup)) ?? stopExpects("Pickup", l.pickup, timeZone)} chip={stopChip("pickup")} />
          {l.intermediateStops?.map((s, i) => (
            <StopLine key={i} letter={String(i + 2)} kind={s.kind}
              title={`${s.name || s.address.split(",")[0]}${s.number ? ` · #${s.number}` : ""}`} address={s.address}
              when={stopTimes(l.events.filter(e => e.stopIndex === i + 1), s.kind, stopZone(s)) ?? stopExpects("", s, timeZone)} chip={null} />
          ))}
          <StopLine letter={l.intermediateStops?.length ? String(l.intermediateStops.length + 2) : "B"} kind="delivery" title={`${stopName(l.delivery)}${l.deliveryNumber ? ` · #${l.deliveryNumber}` : ""}`} address={l.delivery.address} when={stopTimes(l.events.filter(e => e.stopIndex == null || e.stopIndex === (l.intermediateStops?.length ?? 0) + 1), "delivery", stopZone(l.delivery)) ?? stopExpects("Appt", l.delivery, timeZone)} chip={stopChip("delivery")} last />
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
                <View key={g.key} style={styles.docs} onLayout={g.key === "fuel" ? (e) => (fuelY.current = e.nativeEvent.layout.y) : undefined}>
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
              {/* A carrier's load always says where its fuel receipts are, also before the first one. */}
              {fuelNote ? (
                <View style={styles.docs} onLayout={(e) => (fuelY.current = e.nativeEvent.layout.y)}>
                  <SectionLabel text="Fuel receipts · Carrier only" />
                  <Text style={docStyles.note}>{fuelNote}</Text>
                </View>
              ) : null}
            </>
          ) : (
            <Card style={styles.card}>
              <Text style={type.small}>{paper.error ?? "Loading…"}</Text>
            </Card>
          )}
          {write && paper.data && fileCount > 0 ? (
            <Button variant="outline" title={paper.data.packet.sentAt ? "Email packet again" : "Email packet"} icon="mail-outline" onPress={() => setPacketOpen(true)} />
          ) : null}
          {write && paper.data ? <ActionButton action="add_document" grow={false} loading={busy === "doc"} onPress={() => setKindOpen(true)} /> : null}
          <Text style={docStyles.note}>{write ? "Add a rate confirmation, carrier packet or invoice here. Company documents stay with your team; the driver doesn't see them. To change what goes into the packet, use the website." : `To add a file or change what goes into the packet, ask your dispatcher or use the website: Loads › ${l.reference} › Paperwork.`}</Text>
        </View>

        {!ended && write && !preview && canShare ? <Button title={l.hasShipperLink ? "Share live link again" : "Share live link with customer"} icon="link-outline" loading={busy === "share"} onPress={() => void share()} /> : null}
        {!ended && write && canShare ? <Text style={styles.hint}>Your customer sees the truck, the stops and the ETA, without signing in. Driver name and phone stay hidden.</Text> : null}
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
      {write ? <LoadStageSheet load={stageOpen && canStage ? l : null} onClose={() => setStageOpen(false)} onChanged={() => void load.refresh()} /> : null}
      {write ? <OptionSheet visible={moreOpen} title={`Load ${l.reference}`} options={moreOptions} onPick={onMore} onClose={() => setMoreOpen(false)} /> : null}
      {write ? (
        <OptionSheet
          visible={kindOpen}
          title="What is this document?"
          note="Company documents stay with your team."
          options={OFFICE_DOCS.map((d) => ({ value: d.value, label: d.label, icon: "document-text-outline" as const }))}
          onPick={(k: OfficeDocKey) => {
            setDocKind(k);
            // Let this sheet close before the next opens (two modals at once fail on iOS).
            setTimeout(() => setSourceOpen(true), 350);
          }}
          onClose={() => setKindOpen(false)}
        />
      ) : null}
      {write ? <FileSourceSheet visible={sourceOpen} title={`Add ${OFFICE_DOCS.find((d) => d.value === docKind)?.label.toLowerCase() ?? "a document"}`} onClose={() => setSourceOpen(false)} onFile={(f) => void addDocument(f)} /> : null}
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
      {phone ? <ActionButton action="call" size="small" label={`Call ${title}`} onPress={() => onCall(phone)} /> : null}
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
  tinted: { position: "relative", overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  strong: { fontSize: 14, fontWeight: "800", color: colors.foreground },
  body: { fontSize: 14, lineHeight: 20, color: colors.foreground },
  line: { height: 1, backgroundColor: colors.border },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  wrapRow: { flexWrap: "wrap", rowGap: space.xs },
  initials: { fontSize: 13, fontWeight: "700", color: colors.primary },
  personBody: { gap: space.xs },
  hint: { ...type.caption, textAlign: "center", paddingHorizontal: space.md },
  docs: { gap: space.md }
}));
