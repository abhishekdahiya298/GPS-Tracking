import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { LOAD_RADIUS_DEFAULT_M, type IntermediateStop, type StopKind } from "@rio-gps/core/loads";
import { colors, space, type } from "@/theme";
import { PlaceField, type PickedPlace } from "./PlaceField";
import { TimeField } from "./TimeField";

type Draft = { id: number; kind: StopKind; place: PickedPlace | null; at: Date | null; radiusM: number };

function Action({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" style={{ minHeight: 44, paddingHorizontal: space.sm, justifyContent: "center" }} onPress={onPress}>
      <Text style={[type.small, { color: colors.primary, fontWeight: "700" }]}>{title}</Text>
    </Pressable>
  );
}

export function useExtraStops(locked = false) {
  const [rows, setRows] = useState<Draft[]>([]);
  const id = useRef(0);
  const [dirty, setDirty] = useState(false);
  function init(stops: IntermediateStop[]) {
    setRows(stops.map(s => ({ id: id.current++, kind: s.kind, place: s, at: s.appointmentAt ? new Date(s.appointmentAt) : null, radiusM: s.radiusM })));
    setDirty(false);
  }
  function change(next: Draft[]) {
    setDirty(true);
    setRows(next);
  }
  function update(i: number, patch: Partial<Draft>) {
    change(rows.map((r, j) => i === j ? { ...r, ...patch } : r));
  }
  function move(i: number, to: number) {
    const next = rows.slice();
    next.splice(to, 0, ...next.splice(i, 1));
    change(next);
  }
  function add(kind: StopKind) {
    change([...rows, { id: id.current++, kind, place: null, at: null, radiusM: LOAD_RADIUS_DEFAULT_M }]);
  }
  const editor = <>
    {rows.map((r, i) => locked ? <Text key={r.id} style={type.small}>{i + 2} · {r.kind} · {r.place?.address}</Text> : (
      <View key={r.id} style={{ borderLeftWidth: 3, borderColor: r.kind === "pickup" ? colors.success : colors.primary, paddingLeft: space.sm, gap: space.sm }}>
        <PlaceField label={`Stop ${i + 2} · ${r.kind === "pickup" ? "Pickup" : "Delivery"}`} value={r.place} onChange={place => update(i, { place })} />
        <TimeField place={r.place} label="Appointment" value={r.at} onChange={at => update(i, { at })} />
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {i > 0 && <Action title="Earlier" onPress={() => move(i, i - 1)} />}
          {i < rows.length - 1 && <Action title="Later" onPress={() => move(i, i + 1)} />}
          <Action title="Remove" onPress={() => change(rows.filter(x => x.id !== r.id))} />
        </View>
      </View>
    ))}
    {!locked && rows.length < 48 && <View style={{ flexDirection: "row", flexWrap: "wrap", backgroundColor: colors.muted, borderRadius: 12 }}>
      <Action title="+ Add pickup" onPress={() => add("pickup")} />
      <Action title="+ Add delivery" onPress={() => add("delivery")} />
    </View>}
  </>;
  return { init, dirty, editor, incomplete: rows.some(r => !r.place),
    payload: () => rows.map(r => ({ ...r.place!, kind: r.kind, radiusM: r.radiusM, appointmentAt: r.at?.toISOString() ?? null })) };
}
