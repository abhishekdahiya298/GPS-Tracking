/**
 * Pickup / delivery search like Google Maps (F5, B4): saved places first, then towns, streets and
 * businesses as you type, and a "Search addresses for …" row when the type-ahead finds no street
 * (some house numbers are only in the full search). The list sits under the field, in the page.
 */
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { colors, radius, size, space, themed, type } from "../theme";
import { loadsApi, type PlaceHit } from "./api";
import { pastedStop } from "./model";

export interface PickedPlace {
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
  /** The stop's chosen time zone (kept while the place is unchanged). */
  timeZone?: string | null;
}

const ICON: Record<PlaceHit["kind"], keyof typeof Ionicons.glyphMap> = { saved: "bookmark-outline", town: "business-outline", address: "location-outline", place: "storefront-outline" };

export function PlaceField({ label, a11yLabel = label, value, onChange, near, placeholder = "Company, street or city", onFocus }: { label: string; /** What a screen reader says, when the visible label alone is not enough ("Pickup 2 address"). */ a11yLabel?: string; value: PickedPlace | null; onChange: (p: PickedPlace | null) => void; near?: { latitude: number; longitude: number } | null; placeholder?: string; onFocus?: () => void }) {
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!focused || value) return;
    const s = q.trim();
    const my = ++seq.current;
    setSearched(null);
    const t = setTimeout(async () => {
      setBusy(true);
      const r = await loadsApi.places(s, near ?? null).catch(() => [] as PlaceHit[]);
      if (my !== seq.current) return;
      setHits(r);
      setBusy(false);
    }, s.length ? 350 : 0);
    return () => clearTimeout(t);
  }, [q, focused, value, near?.latitude, near?.longitude]);

  async function fullSearch(text: string = q) {
    const s = text.trim();
    setBusy(true);
    const r = await loadsApi.search(s).catch(() => [] as PlaceHit[]);
    setHits(r);
    setSearched(s);
    setBusy(false);
  }

  function pick(h: PlaceHit) {
    // A site name (business, saved place, or the name pasted with a rate-con address) stays the stop name.
    onChange({ name: h.kind === "town" ? null : (h.name ?? null), address: h.label, latitude: h.latitude, longitude: h.longitude });
    setFocused(false);
    setQ("");
    setHits([]);
  }

  if (value) {
    return (
      <View style={styles.field}>
        <Text style={styles.label}>{label}</Text>
        <View style={[styles.box, styles.boxDone]}>
          <Ionicons name="checkmark-circle" size={20} color={colors.success} />
          <View style={styles.flex}>
            <Text style={type.rowTitle} numberOfLines={1}>{value.name || value.address.split(",")[0]}</Text>
            <Text style={type.caption} numberOfLines={1}>{value.address}</Text>
          </View>
          <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Change ${a11yLabel.toLowerCase()}`}>
            <Ionicons name="close-circle" size={22} color={colors.mutedForeground} />
          </Pressable>
        </View>
      </View>
    );
  }

  const s = q.trim();
  const streetFound = hits.some((h) => h.kind === "address" || h.kind === "place");
  const showSearch = s.length >= 3 && !busy && !streetFound && searched !== s;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.box, focused && styles.boxFocused]}>
        <Ionicons name="search" size={18} color={focused ? colors.primary : colors.mutedForeground} />
        <TextInput
          value={q}
          onChangeText={(next) => {
            setQ(next);
            // A whole stop pasted from a rate confirmation: run the full address search at once.
            if (pastedStop(q, next)) void fullSearch(next);
          }}
          placeholder={placeholder}
          placeholderTextColor={colors.offline}
          style={styles.input}
          accessibilityLabel={a11yLabel}
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={() => s.length >= 3 && void fullSearch(s)}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => setTimeout(() => setFocused(false), 200)}
        />
        {busy ? <ActivityIndicator size="small" color={colors.primary} /> : null}
      </View>
      {focused && (hits.length > 0 || showSearch || (searched === s && !busy)) ? (
        <View style={styles.list}>
          {hits.slice(0, 6).map((h, i) => (
            <Pressable key={h.key} onPress={() => pick(h)} style={({ pressed }) => [styles.item, i > 0 && styles.itemLine, pressed && styles.pressed]} accessibilityRole="button">
              <Ionicons name={ICON[h.kind]} size={18} color={colors.mutedForeground} />
              <View style={styles.flex}>
                <Text style={styles.itemTitle} numberOfLines={1}>{h.name || h.label.split(",")[0]}</Text>
                <Text style={type.caption} numberOfLines={1}>{h.name ? h.label : h.label.split(",").slice(1).join(",").trim() || h.label}</Text>
              </View>
            </Pressable>
          ))}
          {searched === s && !busy && hits.length === 0 ? <Text style={[type.small, styles.none]}>Nothing found. Try the street and town.</Text> : null}
          {showSearch ? (
            <Pressable onPress={() => void fullSearch(s)} style={({ pressed }) => [styles.item, hits.length > 0 && styles.itemLine, pressed && styles.pressed]} accessibilityRole="button">
              <Ionicons name="search" size={18} color={colors.primary} />
              <Text style={[styles.itemTitle, { color: colors.primary }]} numberOfLines={1}>{`Search addresses for “${s}”`}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  // Same label as every other field (components/ui Field): 13 / 18 Semibold, ink.
  field: { gap: 6 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  flex: { flex: 1, minWidth: 0 },
  box: { minHeight: size.control, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.lg, backgroundColor: colors.background, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 6 },
  boxFocused: { borderColor: colors.primary, borderWidth: 2 },
  boxDone: { borderColor: colors.border },
  input: { flex: 1, fontSize: 15, color: colors.foreground, paddingVertical: 8 },
  list: { backgroundColor: colors.background, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, overflow: "hidden" },
  item: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, minHeight: 52, paddingVertical: 8 },
  itemLine: { borderTopWidth: 1, borderTopColor: colors.muted },
  itemTitle: { fontSize: 14.5, fontWeight: "600", color: colors.foreground },
  pressed: { backgroundColor: colors.primarySoft },
  none: { padding: space.md }
}));
