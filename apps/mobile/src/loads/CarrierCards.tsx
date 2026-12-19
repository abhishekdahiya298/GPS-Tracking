/**
 * The carrier's compact list cards (canvas F3 Drivers, F2 Loads), built from the shared chips:
 * name + status pill + Call and Map; vehicle chip + load; progress bar + stop, ETA, on time or
 * late; where now (full address, wraps, never cut). Radius 12, padding 8 12, row gap 4.
 * The whole card opens the driver or load; Call, Map and the licence pill are their own targets.
 */
import { Avatar } from "@/components/Avatar";
import { NO_PLACE_TEXT } from "@rio-gps/core/place-text";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { memo, useState } from "react";
import { Linking, Modal, Pressable, Text, TextInput, View } from "react-native";
import { InfoChip, StatusPill, toneColors } from "../components/chips";
import { TONES } from "../components/chipMeaning";
import { VehiclePicture } from "../components/kit";
import type { FleetState } from "../fleet/model";
import { useAddress } from "../map/useAddress";
import { colors, elevation, radius, space, themed } from "../theme";
import { currentLoad, licencePill, loadLine, loadTag, carrierLoadPill, pendingRequest, whereLine, WHEN_OPTIONS, type When } from "./carrierModel";
import { driverMeaning, MEANINGS } from "../components/chipMeaning";
import { LoadProgress } from "./LoadProgress";
import { LoadStatusPill } from "./StagePill";
import { canSetStage } from "./stageModel";
import { agoText, driverState, isEnded, loadCardTint, stopEnds, stopTown, type DriverItem, type LoadSummary, type Tone } from "./model";
import { StopsPair, toneWash } from "./parts";
import type { UnitSystem } from "@rio-gps/core/units";

/** The vehicle picture's colour for a driver's truck, from what the driver list knows. */
function truckState(d: DriverItem, key: string): FleetState {
  if (key === "no_signal") return "offline";
  if (d.vehicle?.live?.moving ?? d.vehicle?.moving) return "moving";
  return "stopped";
}

/** Opens the driver on the live map, in Drivers: their truck's tracker or their phone, whichever says where they are. */
export function locate(router: ReturnType<typeof useRouter>, d: Pick<DriverItem, "id" | "where">): void {
  if (!d.where) return;
  router.navigate({ pathname: "/(tabs)/map", params: { driver: d.id } });
}

/** A round 40 px button in a 44 tap area (Call, Map). */
export function CardAction({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={2} style={({ pressed }) => [styles.action, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={label}>
      <View style={styles.actionFace}>
        <Ionicons name={icon} size={20} color={colors.primary} />
      </View>
    </Pressable>
  );
}

/** Where now: icon for where the position comes from (truck tracker or phone), the full address, how long ago. */
export function WhereNow({ text, ago, source }: { text: string; ago?: string | null; source: "tracker" | "phone" | "stop" }) {
  const icon = source === "tracker" ? MEANINGS.vehicle.icon : source === "phone" ? MEANINGS.phone.icon : MEANINGS.extra_stops.icon;
  return (
    <View style={styles.where} accessible accessibilityLabel={`${source === "tracker" ? "From the truck tracker" : source === "phone" ? "From the driver's phone" : ""} ${text}${ago ? `, ${ago}` : ""}`}>
      <View style={styles.whereIcon}>
        {icon.set === "ion" ? <Ionicons name={icon.name} size={14} color={colors.mutedForeground} /> : <MaterialCommunityIcons name={icon.name} size={14} color={colors.mutedForeground} />}
      </View>
      <Text style={styles.whereText}>
        {text}
        {ago ? <Text style={styles.ago}>{` · ${ago}`}</Text> : null}
      </Text>
    </View>
  );
}

/** "Toronto → Montréal" from the first and last stop. */
export const routeText = (l: Pick<LoadSummary, "pickup" | "delivery">): string => `${stopTown(l.pickup)} → ${stopTown(l.delivery)}`;

/* ---------- F3 driver card ---------- */

export const DriverCard = memo(function DriverCard({ d, now, system, fmtSpeed, canWrite, onOpen, onOpenLoad, onNewLoad, onDocs, onStatus }: {
  d: DriverItem;
  now: number;
  system: UnitSystem;
  fmtSpeed: (kph: number) => string;
  canWrite: boolean;
  onOpen: (id: string) => void;
  onOpenLoad: (id: string) => void;
  onNewLoad: (driverId: string) => void;
  onDocs: (d: DriverItem) => void;
  /** Set for people who can change loads: the status of the driver's load is a button that opens the stage sheet. */
  onStatus?: (load: LoadSummary) => void;
}) {
  const router = useRouter();
  const st = driverState(d, now, fmtSpeed);
  const [label, detail] = st.label.split(" · ");
  const addr = useAddress(d.where?.latitude, d.where?.longitude, st.key === "driving");
  const where = whereLine(d, addr?.label ?? null, now);
  const lic = licencePill(d.licenseExpiresOn);
  const wash = toneWash(st.tone);
  const meaning = driverMeaning(st.key);
  // Only an accepted load is the driver's load; one still waiting for their yes reads "Request sent".
  const load = currentLoad(d);
  const request = load ? null : pendingRequest(d);
  const line = load ? loadLine(load) : null;
  const tag = loadTag(d);
  // The load's own status ("In transit", "Late"), a button for people who may change it: same rule as the Loads list.
  const loadPill = load ? carrierLoadPill(load, now) : null;
  const setStatus = load && onStatus && canSetStage(load, true, loadPill?.meaning === "needs_driver") ? onStatus : undefined;
  return (
    <View style={[styles.card, { backgroundColor: wash.bg, borderColor: wash.border }]}>
      <View style={[styles.edge, { backgroundColor: ink4(st.tone) }]} />
      <Pressable onPress={() => onOpen(d.id)} style={({ pressed }) => [styles.cardBody, (d.phone || d.where) && styles.withActions, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Open ${d.name}, ${st.label}`}>
        <View style={styles.topRow}>
          <Avatar name={d.name} size={44} photo={d.photoVersion ? { kind: "driver", driverId: d.id, version: d.photoVersion } : null} ring={TONES[st.tone].color} />
          <View style={styles.flex}>
            <View style={styles.nameRow}>
              <Text style={styles.driverName} numberOfLines={2}>{d.name}</Text>
              {tag ? (
                <View style={[styles.tag, { backgroundColor: toneColors(tag.tone).bg }]}>
                  <Text style={[styles.tagText, { color: toneColors(tag.tone).fg }]} numberOfLines={1}>{tag.label}</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.statusRow}>
              <StatusPill label={label ?? st.label} detail={detail} meaning={meaning} />
              {where?.ago ? <Text style={styles.seen} numberOfLines={1}>{where.ago}</Text> : null}
            </View>
          </View>
        </View>
        <View style={styles.row}>
          {d.vehicle ? (
            <InfoChip label={d.vehicle.name} picture={<VehiclePicture type={d.vehicle.type} state={truckState(d, st.key)} width={26} height={20} />} />
          ) : (
            <InfoChip label="No truck" meaning="no_device" />
          )}
          {load ? (
            <Text style={styles.loadText} numberOfLines={2}>
              <Text style={styles.bold}>{load.reference}</Text>
              <Text style={styles.semi}>{` · ${routeText(load)}`}</Text>
            </Text>
          ) : request ? (
            <Pressable onPress={() => onOpenLoad(request.id)} style={styles.flex} accessibilityRole="button" accessibilityLabel={`Request sent for load ${request.reference}. Open the load`}>
              <Text style={[styles.loadText, styles.muted]} numberOfLines={2}>
                {"Request sent · "}
                <Text style={styles.bold}>{request.reference}</Text>
                {request.sentAt ? ` · ${agoText(request.sentAt, now)}` : ""}
              </Text>
            </Pressable>
          ) : d.link.state === "pending" ? (
            <Text style={[styles.loadText, styles.muted]} numberOfLines={1}>{d.link.at ? `Request sent ${agoText(d.link.at, now)}` : "Request sent"}</Text>
          ) : (
            <>
              {/* "Free" is already beside the name. */}
              <View style={styles.flex} />
              {canWrite ? (
                <Pressable onPress={() => onNewLoad(d.id)} hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }} style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`New load for ${d.name}`}>
                  <Ionicons name="add" size={16} color={colors.primary} />
                  <Text style={styles.smallBtnText}>New load</Text>
                </Pressable>
              ) : null}
            </>
          )}
        </View>
        {load && loadPill ? (
          <View style={styles.row}>
            <LoadStatusPill load={load} label={loadPill.label} meaning={loadPill.meaning} onStatus={setStatus} />
          </View>
        ) : null}
        {load && line ? (
          <Pressable onPress={() => onOpenLoad(load.id)} accessibilityRole="button" accessibilityLabel={`Open load ${load.reference}`}>
            <LoadProgress load={load} system={system} text={line.text} after={line.after ? <Text style={[styles.after, { color: line.after.tone === "good" ? colors.success : colors.danger }]}>{` · ${line.after.label}`}</Text> : null} />
          </Pressable>
        ) : null}
        {where ? <WhereNow text={where.text} source={where.source} /> : null}
        {lic ? (
          <Pressable onPress={() => onDocs(d)} hitSlop={6} style={styles.licHit} accessibilityRole="button" accessibilityLabel={`${lic.label}. Open ${d.name}'s documents`}>
            <StatusPill label={lic.label} tone={lic.tone} meaning={lic.meaning} />
            <Ionicons name="chevron-forward" size={14} color={colors.mutedForeground} />
          </Pressable>
        ) : null}
      </Pressable>
      {/* Call and Map, one under the other at the right edge (canvas N10): always in the same place. */}
      {d.phone || d.where ? (
        <View style={styles.actions}>
          {d.phone ? <CardAction icon="call-outline" label={`Call ${d.name}`} onPress={() => void Linking.openURL(`tel:${d.phone}`)} /> : null}
          {d.where ? <CardAction icon="map-outline" label={`Show ${d.name} on the map`} onPress={() => locate(router, d)} /> : null}
        </View>
      ) : null}
    </View>
  );
});

/* ---------- F2 load card ---------- */

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export const CarrierLoadCard = memo(function CarrierLoadCard({ load, now, system, onOpen, onStatus }: { load: LoadSummary; now: number; system: UnitSystem; onOpen: (id: string) => void; /** Set for people who can change loads: tapping the status pill opens the stage sheet. */ onStatus?: (load: LoadSummary) => void }) {
  const pill = carrierLoadPill(load);
  // One rule with the broker's cards and the website's rows (core loadTint).
  const oldTone: Tone = loadCardTint(load, now, pill.meaning === "needs_driver");
  const wash = toneWash(oldTone);
  const line = loadLine(load);
  const pos = load.lastPosition;
  const addr = useAddress(pos?.latitude, pos?.longitude, (pos?.speedKph ?? 0) > 8);
  const ended = isEnded(load.status);
  const where =
    load.status === "delivered"
      ? { text: `Delivered: ${load.delivery.name ? `${load.delivery.name}, ` : ""}${load.delivery.address}`, ago: null, source: "stop" as const }
      : load.status === "invited" || !pos
        ? { text: `Pickup: ${load.pickup.name ? `${load.pickup.name}, ` : ""}${load.pickup.address}`, ago: null, source: "stop" as const }
        : { text: `${load.stale ? "Last seen: " : ""}${addr?.label ?? NO_PLACE_TEXT}`, ago: agoText(pos.at, now), source: load.trackingMode === "vehicle" || load.truckTracker ? ("tracker" as const) : ("phone" as const) };
  const ends = stopEnds(load, now);
  const pw = load.paperwork;
  const podMissing = load.status === "delivered" && !!pw && pw.missing > 0;
  const setStatus = onStatus && canSetStage(load, true, pill.meaning === "needs_driver") ? onStatus : undefined;
  return (
    <Pressable
      onPress={() => onOpen(load.id)}
      style={({ pressed }) => [styles.card, { backgroundColor: wash.bg, borderColor: wash.border }, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Load ${load.reference}, ${routeText(load)}, ${pill.label}`}
      // Screen readers treat the card as one button: the pill's action is offered as an extra action.
      accessibilityActions={setStatus ? [{ name: "activate" }, { name: "status", label: "Change status" }] : undefined}
      onAccessibilityAction={setStatus ? (e) => (e.nativeEvent.actionName === "status" ? setStatus(load) : onOpen(load.id)) : undefined}
    >
      <View style={[styles.edge, { backgroundColor: ink4(oldTone) }]} />
      <View style={styles.cardBody}>
        <View style={styles.row}>
          <Text style={[styles.name, styles.flex]} numberOfLines={1}>{load.reference}</Text>
          <LoadStatusPill load={load} label={pill.label} meaning={pill.meaning} onStatus={setStatus} />
        </View>
        {/* Pickup (green) and delivery (red) with their appointments, each in its stop's time zone. */}
        <StopsPair pickup={ends.pickup} delivery={ends.delivery} extra={load.intermediateStops?.length} />
        {ended ? (
          <Text style={styles.lineText} numberOfLines={1}>
            {line.text}
            {line.after ? <Text style={[styles.after, { color: line.after.tone === "good" ? colors.success : colors.danger }]}>{` · ${line.after.label}`}</Text> : null}
          </Text>
        ) : (
          <LoadProgress load={load} system={system} text={line.text} after={line.after ? <Text style={[styles.after, { color: line.after.tone === "good" ? colors.success : colors.danger }]}>{` · ${line.after.label}`}</Text> : null} />
        )}
        <WhereNow text={where.text} ago={where.ago} source={where.source} />
        <View style={[styles.row, styles.wrapRow]}>
          {load.driverName ? (
            <View style={styles.person}>
              <View style={styles.initials}>
                <Text style={styles.initialsText}>{initials(load.driverName)}</Text>
              </View>
              <Text style={styles.personName} numberOfLines={1}>{load.driverName}</Text>
            </View>
          ) : null}
          {load.vehicle ? <InfoChip label={load.vehicle.name} meaning="vehicle" /> : load.driverName ? <InfoChip label="No truck" meaning="no_device" /> : <Text style={[styles.lineText, styles.muted]}>No driver or truck yet</Text>}
          {podMissing ? <StatusPill label="POD missing" meaning="paperwork_missing" /> : pw && pw.requiredCount > 0 ? <InfoChip label={`Docs ${pw.requiredDone}/${pw.requiredCount}`} meaning="docs" /> : null}
          {/* The driver's fuel receipts on this load, like "Fuel (1)" on the website's list. */}
          {pw?.fuelCount ? <InfoChip label={`Fuel ${pw.fuelCount}`} meaning="fuel_receipt" /> : null}
        </View>
      </View>
    </Pressable>
  );
});

/* ---------- Search with the When control inside (F2) ---------- */

export function SearchWithWhen({ value, onChangeText, placeholder, when, onWhen }: { value: string; onChangeText: (t: string) => void; placeholder: string; when: When; onWhen: (w: When) => void }) {
  const [open, setOpen] = useState(false);
  const label = WHEN_OPTIONS.find((o) => o.value === when)?.label ?? "Any time";
  return (
    <View style={styles.search}>
      <Ionicons name="search" size={18} color={colors.mutedForeground} />
      <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.mutedForeground} style={styles.searchInput} accessibilityLabel={placeholder} returnKeyType="search" clearButtonMode="while-editing" autoCorrect={false} />
      <View style={styles.searchRule} />
      <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [styles.when, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`When: ${label}. Change`}>
        <Ionicons name="calendar-outline" size={16} color={colors.primary} />
        <Text style={styles.whenText}>{label}</Text>
        <Ionicons name="chevron-down" size={14} color={colors.primary} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.scrim} onPress={() => setOpen(false)} accessibilityLabel="Close">
          <View style={styles.menu} accessibilityRole="menu">
            <Text style={styles.menuTitle}>Show finished loads from</Text>
            {WHEN_OPTIONS.map((o) => (
              <Pressable
                key={o.value}
                onPress={() => {
                  onWhen(o.value);
                  setOpen(false);
                }}
                style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: o.value === when }}
              >
                <Text style={[styles.menuText, o.value === when && styles.menuOn]}>{o.label}</Text>
                {o.value === when ? <Ionicons name="checkmark" size={20} color={colors.primary} /> : null}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

/** The 4 px left edge colour for an old-style tone. */
function ink4(t: Tone): string {
  switch (t) {
    case "good":
      return colors.success;
    case "brand":
      return colors.primary;
    case "warn":
      return colors.warning;
    case "bad":
      return colors.danger;
    default:
      return colors.offline;
  }
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  card: { position: "relative", borderRadius: radius.xl, borderWidth: 1, overflow: "hidden" },
  cardBody: { paddingVertical: space.sm, paddingLeft: space.lg, paddingRight: space.md, gap: space.xs },
  edge: { position: "absolute", left: 0, top: 0, bottom: 0, width: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 24 },
  topRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 24 },
  withActions: { paddingRight: space.md + 48 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  statusRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: space.sm, rowGap: 2, marginTop: 2 },
  tag: { flexShrink: 0, height: 22, paddingHorizontal: 8, borderRadius: 11, justifyContent: "center" },
  tagText: { fontSize: 12, lineHeight: 16, fontWeight: "700" },
  seen: { fontSize: 12, lineHeight: 16, color: colors.mutedForeground },
  actions: { position: "absolute", top: space.sm, right: space.sm, gap: 2 },
  actionFace: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" },
  nameWrap: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.sm, rowGap: 2 },
  driverName: { flexShrink: 1, fontSize: 16, lineHeight: 22, fontWeight: "700", color: colors.foreground },
  wrapRow: { flexWrap: "wrap", rowGap: space.xs },
  name: { flexShrink: 1, fontSize: 15, lineHeight: 22, fontWeight: "600", color: colors.foreground },
  action: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  loadText: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: colors.foreground },
  bold: { fontWeight: "700" },
  semi: { fontWeight: "600" },
  muted: { color: colors.mutedForeground },
  after: { fontSize: 12, lineHeight: 16, fontWeight: "600" },
  lineText: { fontSize: 12, lineHeight: 16, color: colors.foreground },
  where: { flexDirection: "row", alignItems: "flex-start", gap: space.xs },
  whereIcon: { paddingTop: 2 },
  whereText: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: colors.foreground },
  ago: { color: colors.mutedForeground },
  licHit: { flexDirection: "row", alignItems: "center", gap: space.xs, alignSelf: "flex-start", minHeight: 32, marginTop: 2 },
  smallBtn: { flexDirection: "row", alignItems: "center", gap: 2, height: 32, paddingHorizontal: space.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  smallBtnText: { fontSize: 13, lineHeight: 18, fontWeight: "700", color: colors.primary },
  person: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "55%" },
  initials: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  initialsText: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.primary },
  personName: { flexShrink: 1, fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  search: { flexDirection: "row", alignItems: "center", gap: space.sm, height: 48, paddingLeft: 14, paddingRight: 4, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  searchInput: { flex: 1, fontSize: 16, color: colors.foreground, paddingVertical: 0 },
  searchRule: { width: 1, height: 24, backgroundColor: colors.border },
  when: { flexDirection: "row", alignItems: "center", gap: 4, height: 40, paddingHorizontal: space.sm, borderRadius: radius.md },
  whenText: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.primary },
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.35)", justifyContent: "center", padding: space.xl },
  menu: { backgroundColor: colors.background, borderRadius: radius.xl, paddingVertical: space.sm, ...elevation.lg },
  menuTitle: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.mutedForeground, paddingHorizontal: space.lg, paddingVertical: space.sm },
  menuItem: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 48, paddingHorizontal: space.lg },
  menuText: { fontSize: 16, lineHeight: 22, color: colors.foreground },
  menuOn: { fontWeight: "700", color: colors.primary }
}));
