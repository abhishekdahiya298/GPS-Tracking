/**
 * The stops part of the load form, shared by New load (F5 carriers, B4 brokers) and Edit load (U8,
 * U8B), so both screens show the same stop card: a coloured title, then Address, Appointment and
 * the stop's number, with Earlier / Later / Remove on stops that can move. Same rules as the web
 * form: extra pickups follow the first pickup, extra deliveries come before the final delivery, and
 * "Add delivery" moves the current final delivery up into the list. On a load under way the stops
 * already reached are shown locked (grey, "Picked up 9:42 AM") and the stops ahead stay editable.
 * The rules themselves are in ./stops.ts (pure, unit-tested).
 */
import { Ionicons } from "@expo/vector-icons";
import type { IntermediateStop, StopKind } from "@rio-gps/core/loads";
import { FCFS_LABEL, stopZone } from "@rio-gps/core/stop-time";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Field } from "@/components/ui";
import { useCompanyTimeZone } from "@/fleet/FleetProvider";
import { colors, radius, size, space, themed, type } from "@/theme";
import type { LoadEvent, LoadStatus } from "./model";
import { PlaceField } from "./PlaceField";
import {
  MAX_EXTRA_STOPS,
  deliveryCount,
  draftsFrom,
  finalTitle,
  firstPickupTitle,
  moveStop,
  newStop,
  openOf,
  popDelivery,
  reachedText,
  removeStop,
  routeOrder,
  stopTitles,
  stopsComplete,
  stopsPayload,
  type MainStop,
  type StopDraft,
  type StopPlace
} from "./stops";
import { BigSwitch } from "./parts";
import { TimeField } from "./TimeField";
import { ZoneRow } from "./ZoneRow";

export type { MainStop } from "./stops";
export const EMPTY_STOP: MainStop = { place: null, at: null, number: "", fcfs: false, until: null };

const tone = (kind: StopKind) => (kind === "pickup" ? colors.success : colors.danger);

/** "+ Add pickup" / "+ Add delivery": a dashed button in the stop's colour, 44 high. */
export function AddStopButton({ kind, onPress, disabled }: { kind: StopKind; onPress: () => void; disabled?: boolean }) {
  const c = tone(kind);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.add, { borderColor: c }, pressed && styles.pressed, disabled && styles.off]}>
      <Ionicons name="add" size={18} color={c} />
      <Text style={[styles.addText, { color: c }]}>Add {kind}</Text>
    </Pressable>
  );
}

function IconButton({ icon, label, onPress, disabled }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed, disabled && styles.off]}>
      <Ionicons name={icon} size={18} color={colors.mutedForeground} />
    </Pressable>
  );
}

type Actions = { name: string; onUp?: () => void; onDown?: () => void; canUp?: boolean; canDown?: boolean; onRemove?: () => void };

/** One stop: a white card with the coloured title and its actions, then its fields. */
export function StopCard({ kind, title, actions, children }: { kind: StopKind; title: string; actions?: Actions; children: ReactNode }) {
  const c = tone(kind);
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={[styles.dot, { borderColor: c }]} />
        <Text style={[styles.title, { color: c }]} accessibilityRole="header">
          {title}
        </Text>
        {actions ? (
          <View style={styles.actions}>
            {actions.onUp ? <IconButton icon="arrow-up" label={`Move ${actions.name} earlier`} disabled={!actions.canUp} onPress={actions.onUp} /> : null}
            {actions.onDown ? <IconButton icon="arrow-down" label={`Move ${actions.name} later`} disabled={!actions.canDown} onPress={actions.onDown} /> : null}
            {actions.onRemove ? <IconButton icon="close" label={`Remove ${actions.name}`} onPress={actions.onRemove} /> : null}
          </View>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** A stop the load already reached: grey, locked, with when it happened. */
export function LockedStop({ title, place, when, number, children }: { title: string; place: StopPlace | null; when: string; number?: string; children?: ReactNode }) {
  const name = place?.name || place?.address.split(",")[0] || "";
  return (
    <View style={[styles.card, styles.locked]}>
      <View style={styles.lockedHead} accessible accessibilityLabel={`${title}, ${when}. Stops already reached can't change.`}>
        <View style={styles.lockedDot} />
        <Text style={[styles.title, { color: colors.mutedForeground }]}>{title}</Text>
        <Ionicons name="lock-closed" size={14} color={colors.mutedForeground} />
        <Text style={styles.when}>{when}</Text>
      </View>
      <View>
        <Text style={styles.lockedName} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.lockedLine} numberOfLines={2}>
          {[place?.address, number ? `#${number}` : null].filter(Boolean).join(" · ")}
        </Text>
      </View>
      {children}
    </View>
  );
}

/**
 * Address, time and the stop's number: the same fields on every stop. The time is an appointment,
 * or with "No appointment (FCFS)" the hours the place is open (first come, first served). The
 * stop's time zone comes from its address and can be changed (ZoneRow).
 */
export function StopFields({ kind, name, numberLabel, value, onChange, near }: { kind: StopKind; name: string; numberLabel: string; value: MainStop; onChange: (patch: Partial<MainStop>) => void; near?: { latitude: number; longitude: number } | null }) {
  const fcfs = value.fcfs === true;
  return (
    <>
      <PlaceField label="Address" a11yLabel={`${name} address`} value={value.place} onChange={(place) => onChange({ place })} near={near} />
      <BigSwitch
        small
        label={`${name}: appointment or no appointment`}
        value={fcfs ? "fcfs" : "appt"}
        onChange={(v) => onChange(v === "fcfs" ? { fcfs: true } : { fcfs: false, until: null })}
        options={[
          { value: "appt", label: "Appointment" },
          { value: "fcfs", label: FCFS_LABEL }
        ]}
      />
      {fcfs ? (
        <>
          <TimeField label="Opens" a11yLabel={`${name} opens`} place={value.place} value={value.at} onChange={(at) => onChange({ at })} />
          <TimeField label="Closes" a11yLabel={`${name} closes`} place={value.place} value={value.until ?? null} onChange={(until) => onChange({ until })} />
          <Text style={type.caption}>First come, first served: the load is late only after the closing time. With no closing time it is never shown as late for this stop.</Text>
        </>
      ) : (
        <TimeField label="Appointment" a11yLabel={`${name} appointment`} place={value.place} value={value.at} onChange={(at) => onChange({ at })} />
      )}
      <ZoneRow name={name} place={value.place} at={value.at} onChange={(timeZone) => value.place && onChange({ place: { ...value.place, timeZone } })} />
      <Field label={numberLabel} value={value.number} onChangeText={(number) => onChange({ number })} placeholder={kind === "pickup" ? "PO, pickup #" : "Delivery #, appt #"} autoCapitalize="characters" maxLength={40} />
    </>
  );
}

/** The extra stops' state for a form. `init` loads a saved load's stops (reached ones locked). */
export function useStops() {
  const [rows, setRows] = useState<StopDraft[]>([]);
  const [dirty, setDirty] = useState(false);
  const next = useRef(0);
  return {
    rows,
    dirty,
    init(stops: readonly IntermediateStop[], status?: LoadStatus, stopIndex?: number) {
      setRows(draftsFrom(stops, status, stopIndex, next.current));
      next.current += stops.length;
      setDirty(false);
    },
    change(fn: (all: StopDraft[]) => StopDraft[]) {
      setDirty(true);
      setRows(fn);
    },
    nextId: () => next.current++,
    complete: stopsComplete(rows),
    payload: () => stopsPayload(rows)
  };
}
export type Stops = ReturnType<typeof useStops>;

/**
 * Every stop of the form in route order: first pickup, reached stops (locked), pickups ahead,
 * "Add pickup", deliveries ahead, the final delivery and "Add delivery".
 */
export function StopsEditor({
  stops,
  pickup,
  onPickup,
  final,
  onFinal,
  pickupLocked = false,
  events,
  addDeliveryHint = false
}: {
  stops: Stops;
  pickup: MainStop;
  onPickup: (next: MainStop) => void;
  final: MainStop;
  onFinal: (next: MainStop) => void;
  /** Under way: the first pickup stays as it happened (its number can still change). */
  pickupLocked?: boolean;
  events?: LoadEvent[];
  /** Say under "Add delivery" what it does (Edit load, where the final delivery is already set). */
  addDeliveryHint?: boolean;
}) {
  const tz = useCompanyTimeZone() ?? undefined;
  const { rows, change, nextId } = stops;
  const titles = stopTitles(rows);
  const reached = routeOrder(rows).filter((r) => r.fixed);
  const full = rows.length >= MAX_EXTRA_STOPS;
  const near = pickup.place;
  const pTitle = firstPickupTitle(rows);
  const fTitle = finalTitle(rows);
  const n = deliveryCount(rows);
  const update = (id: number, patch: Partial<MainStop>) => change((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const open = (kind: StopKind) => {
    const group = openOf(rows, kind);
    return group.map((r, i) => {
      const title = titles.get(r.id)!;
      return (
        <StopCard
          key={r.id}
          kind={kind}
          title={title}
          actions={{
            name: title.toLowerCase(),
            onUp: () => change((all) => moveStop(all, r.id, -1)),
            onDown: () => change((all) => moveStop(all, r.id, 1)),
            canUp: i > 0,
            canDown: i < group.length - 1,
            onRemove: () => change((all) => removeStop(all, r.id))
          }}
        >
          <StopFields kind={kind} name={title} numberLabel={`${title} number (optional)`} value={r} onChange={(p) => update(r.id, p)} near={near} />
        </StopCard>
      );
    });
  };

  // Removing the final delivery: the last delivery still ahead becomes the final one.
  const removeFinal = () => {
    const popped = popDelivery(rows);
    if (!popped) return;
    change(() => popped.rows);
    onFinal(popped.final);
  };

  return (
    <>
      {pickupLocked ? (
        <LockedStop title={pTitle} place={pickup.place} when={reachedText("pickup", 0, events, stopZone(pickup.place, tz))}>
          <Field label={`${pTitle} number (optional)`} value={pickup.number} onChangeText={(number) => onPickup({ ...pickup, number })} placeholder="PO, pickup #" autoCapitalize="characters" maxLength={40} />
        </LockedStop>
      ) : (
        <StopCard kind="pickup" title={pTitle}>
          <StopFields kind="pickup" name={pTitle} numberLabel={`${pTitle} number (optional)`} value={pickup} onChange={(p) => onPickup({ ...pickup, ...p })} />
        </StopCard>
      )}
      {reached.map((r) => (
        <LockedStop key={r.id} title={titles.get(r.id)!} place={r.place} number={r.number} when={reachedText(r.kind, r.routeIndex ?? 0, events, stopZone(r.place, tz))} />
      ))}
      {open("pickup")}
      <AddStopButton kind="pickup" disabled={full} onPress={() => change((all) => [...all, newStop(nextId(), "pickup")])} />
      {open("delivery")}
      <StopCard kind="delivery" title={fTitle} actions={openOf(rows, "delivery").length ? { name: "final delivery", onRemove: removeFinal } : undefined}>
        <StopFields kind="delivery" name={fTitle} numberLabel={n > 1 ? `Delivery ${n} number (optional)` : "Delivery number (optional)"} value={final} onChange={(p) => onFinal({ ...final, ...p })} near={near} />
      </StopCard>
      <AddStopButton
        kind="delivery"
        disabled={full}
        onPress={() => {
          // The current final delivery moves up into the list; a new, empty final delivery opens.
          change((all) => [...all, newStop(nextId(), "delivery", final)]);
          onFinal(EMPTY_STOP);
        }}
      />
      {addDeliveryHint ? <Text style={styles.hint}>Add delivery moves this stop up the list and opens a new final delivery.</Text> : null}
    </>
  );
}

const styles = themed(() => ({
  card: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.md, gap: space.md },
  head: { minHeight: size.controlSm, flexDirection: "row", alignItems: "center", gap: space.sm },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 3, backgroundColor: colors.background },
  title: { flex: 1, fontSize: 12, lineHeight: 16, fontWeight: "600", letterSpacing: 0.7, textTransform: "uppercase" },
  actions: { flexDirection: "row", gap: space.xs },
  iconBtn: { width: size.controlSm, height: size.controlSm, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" },
  locked: { backgroundColor: colors.muted, gap: space.sm },
  lockedHead: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.sm },
  lockedDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.borderStrong },
  when: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.mutedForeground },
  lockedName: { fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.mutedForeground },
  lockedLine: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  add: { alignSelf: "flex-start", minHeight: size.controlSm, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: radius.lg, borderWidth: 1, borderStyle: "dashed", backgroundColor: colors.background },
  addText: { fontSize: 14, fontWeight: "700" },
  hint: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground, marginTop: -space.xs },
  pressed: { opacity: 0.7 },
  off: { opacity: 0.4 }
}));
