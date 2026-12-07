import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { LOAD_RADIUS_DEFAULT_M, type IntermediateStop, type StopKind } from "@rio-gps/core/loads";
import { Field } from "@/components/ui";
import { colors, space, type } from "@/theme";
import { PlaceField, type PickedPlace } from "./PlaceField";
import { TimeField } from "./TimeField";

type Draft = { id: number; kind: StopKind; place: PickedPlace | null; at: Date | null; radiusM: number; number: string };
/** The final delivery as the form holds it, so "Add delivery" can move it up into the list. */
export type FinalStop = { place: PickedPlace | null; at: Date | null; number?: string };

function Action({ title, onPress, tone = colors.primary }: { title: string; onPress: () => void; tone?: string }) {
  return (
    <Pressable accessibilityRole="button" style={{ minHeight: 44, paddingHorizontal: space.sm, justifyContent: "center" }} onPress={onPress}>
      <Text style={[type.small, { color: tone, fontWeight: "700" }]}>{title}</Text>
    </Pressable>
  );
}

/** "+ Add pickup" / "+ Add delivery": a dashed button in the stop's colour, under its group. */
export function AddStopButton({ kind, onPress }: { kind: StopKind; onPress: () => void }) {
  const tone = kind === "pickup" ? colors.success : colors.danger;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ alignSelf: "flex-start", minHeight: 40, paddingHorizontal: space.md, justifyContent: "center", borderRadius: 10, borderWidth: 1, borderStyle: "dashed", borderColor: tone }}
    >
      <Text style={[type.small, { color: tone, fontWeight: "800" }]}>+ Add {kind}</Text>
    </Pressable>
  );
}

/**
 * Extra stops of a multi-stop load (same rules as the web form): pickups after the first pickup,
 * each with its own pickup number, then deliveries before the final delivery. "Add delivery"
 * sits under the final delivery: the current final moves up into the list and the form clears it.
 */
export function useExtraStops(locked = false) {
  const [rows, setRows] = useState<Draft[]>([]);
  const id = useRef(0);
  const [dirty, setDirty] = useState(false);
  const ordered = [...rows.filter((r) => r.kind === "pickup"), ...rows.filter((r) => r.kind === "delivery")];
  const pickups = ordered.filter((r) => r.kind === "pickup");
  const deliveries = ordered.filter((r) => r.kind === "delivery");
  function init(stops: IntermediateStop[]) {
    setRows(stops.map((s) => ({ id: id.current++, kind: s.kind, place: s, at: s.appointmentAt ? new Date(s.appointmentAt) : null, radiusM: s.radiusM, number: s.number ?? "" })));
    setDirty(false);
  }
  function change(next: (all: Draft[]) => Draft[]) {
    setDirty(true);
    setRows(next);
  }
  const update = (rid: number, patch: Partial<Draft>) => change((all) => all.map((r) => (r.id === rid ? { ...r, ...patch } : r)));
  const remove = (rid: number) => change((all) => all.filter((r) => r.id !== rid));
  const move = (rid: number, by: -1 | 1) =>
    change((all) => {
      const r = all.find((x) => x.id === rid);
      if (!r) return all;
      const group = all.filter((x) => x.kind === r.kind);
      const other = group[group.indexOf(r) + by];
      if (!other) return all;
      return all.map((x) => (x.id === r.id ? other : x.id === other.id ? r : x));
    });
  const blank = (kind: StopKind, from?: FinalStop): Draft => ({ id: id.current++, kind, place: from?.place ?? null, at: from?.at ?? null, radiusM: LOAD_RADIUS_DEFAULT_M, number: from?.number ?? "" });
  const full = rows.length >= 48;

  const row = (r: Draft, n: number, first: boolean, last: boolean) => (
    <View key={r.id} style={{ borderLeftWidth: 3, borderColor: r.kind === "pickup" ? colors.success : colors.danger, paddingLeft: space.sm, gap: space.sm }}>
      <PlaceField label={`${r.kind === "pickup" ? "Pickup" : "Delivery"} ${n}`} value={r.place} onChange={(place) => update(r.id, { place })} />
      <TimeField place={r.place} label="Appointment" value={r.at} onChange={(at) => update(r.id, { at })} />
      <Field label={`${r.kind === "pickup" ? "Pickup" : "Delivery"} ${n} number (optional)`} value={r.number} onChangeText={(number) => update(r.id, { number })} placeholder={r.kind === "pickup" ? "PO, pickup #" : "Delivery #, appt #"} autoCapitalize="characters" />
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {!first && <Action title="Earlier" onPress={() => move(r.id, -1)} />}
        {!last && <Action title="Later" onPress={() => move(r.id, 1)} />}
        <Action title="Remove" tone={colors.danger} onPress={() => remove(r.id)} />
      </View>
    </View>
  );

  const pickupsEditor = locked ? null : (
    <>
      {pickups.map((r, i) => row(r, i + 2, i === 0, i === pickups.length - 1))}
      {!full && <AddStopButton kind="pickup" onPress={() => change((all) => [...all, blank("pickup")])} />}
    </>
  );
  const deliveriesEditor = locked ? null : <>{deliveries.map((r, i) => row(r, i + 1, i === 0, i === deliveries.length - 1))}</>;
  const lockedList = locked
    ? ordered.map((r, i) => (
        <Text key={r.id} style={type.small}>
          {i + 2} · {r.kind} · {r.place?.address}
          {r.number ? ` · #${r.number}` : ""}
        </Text>
      ))
    : null;

  return {
    init,
    dirty,
    pickupsEditor,
    deliveriesEditor,
    lockedList,
    full,
    pickupCount: pickups.length + 1,
    deliveryCount: deliveries.length + 1,
    addDelivery: (final: FinalStop) => change((all) => [...all, blank("delivery", final)]),
    popDelivery: (): FinalStop | null => {
      const last = deliveries.at(-1);
      if (!last) return null;
      remove(last.id);
      return { place: last.place, at: last.at, number: last.number };
    },
    incomplete: rows.some((r) => !r.place),
    payload: () => ordered.map((r) => ({ ...r.place!, kind: r.kind, radiusM: r.radiusM, appointmentAt: r.at?.toISOString() ?? null, number: r.number.trim() || null }))
  };
}
