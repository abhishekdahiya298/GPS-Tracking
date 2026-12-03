import { Ionicons } from "@expo/vector-icons";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { Button, Field } from "@/components/ui";
import { driver as driverCalls, type LoadPaperwork } from "@/driver/api";
import { useDriverData } from "@/driver/DriverData";
import { placeName } from "@/driver/model";
import { haptic } from "@/haptics";
import { colors, radius, space, themed, type } from "@/theme";

/**
 * Driver: finish the delivery (D6B). Shows what the delivery stop needs (POD first) with a way to
 * scan it, an optional "received by" name, and Delivered. Nothing blocks: a missing POD is shown
 * to the company as missing.
 */
export default function Deliver() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const data = useDriverData();
  const [pw, setPw] = useState<LoadPaperwork | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const l = data.loads?.find((x) => x.id === id) ?? null;

  useFocusEffect(useCallback(() => void driverCalls.paperwork(id).then(setPw).catch(() => undefined), [id]));

  const items = pw?.items.filter((i) => i.stop === "delivery") ?? [];
  const requiredLeft = items.filter((i) => i.mode === "required" && i.count === 0);

  async function finish() {
    setSaving(true);
    try {
      await data.deliver(id, name.trim() || null);
      haptic.success();
      router.dismissTo({ pathname: "/driver/load", params: { id } });
    } catch (e) {
      Alert.alert("Couldn't finish the delivery", e instanceof Error ? e.message : "Try again.");
    } finally {
      setSaving(false);
    }
  }

  function confirm() {
    if (!requiredLeft.length) return void finish();
    Alert.alert(`${requiredLeft.map((i) => i.label).join(", ")} not sent`, "You can still finish. The company sees it as missing, and you can send it later from Paperwork.", [
      { text: "Scan it now", onPress: () => router.push({ pathname: "/driver/paperwork", params: { id, ref: l?.reference } }) },
      { text: "Finish anyway", style: "destructive", onPress: () => void finish() }
    ]);
  }

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: l ? `Delivery · ${l.reference}` : "Delivery" }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {l ? (
          <View style={styles.here}>
            <Ionicons name="location" size={22} color={colors.primary} />
            <View style={styles.flex}>
              <Text style={styles.hereTitle}>{placeName(l.delivery)}</Text>
              <Text style={styles.hereSub} numberOfLines={2}>{l.delivery.address}</Text>
            </View>
          </View>
        ) : null}
        <Text style={type.largeTitle}>Finish the delivery</Text>

        {items.length ? (
          items.map((i, n) => (
            <Pressable key={i.key} onPress={() => router.push({ pathname: "/driver/paperwork", params: { id, ref: l?.reference } })} style={styles.item} accessibilityRole="button" accessibilityLabel={`${i.label}: ${i.count ? "sent" : "not sent"}`}>
              <View style={[styles.num, i.count > 0 && styles.numDone]}>{i.count > 0 ? <Ionicons name="checkmark" size={16} color="#ffffff" /> : <Text style={styles.numText}>{n + 1}</Text>}</View>
              <View style={styles.flex}>
                <Text style={type.rowTitle}>{`${i.label}${i.mode === "optional" ? " (optional)" : ""}`}</Text>
                <Text style={[type.small, i.count > 0 && { color: colors.success, fontWeight: "600" }]}>{i.count > 0 ? `${i.count} sent${i.last ? ` · ${new Date(i.last).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}` : i.kind === "doc" ? "Tap to scan" : "Tap to take a photo"}</Text>
              </View>
              <Ionicons name={i.kind === "doc" ? "scan-outline" : "camera-outline"} size={22} color={colors.primary} />
            </Pressable>
          ))
        ) : (
          <Pressable onPress={() => router.push({ pathname: "/driver/paperwork", params: { id, ref: l?.reference } })} style={styles.item} accessibilityRole="button">
            <Ionicons name="document-text-outline" size={22} color={colors.primary} />
            <Text style={[type.rowTitle, styles.flex]}>Add proof of delivery or photos</Text>
            <Ionicons name="chevron-forward" size={20} color={colors.mutedForeground} />
          </Pressable>
        )}

        <Field label="Received by (optional)" value={name} onChangeText={setName} placeholder="Name of the person who signed" icon="person-outline" autoCapitalize="words" />
        <Button title="Delivered" icon="checkmark-done" loading={saving} onPress={confirm} />
        <Text style={styles.hint}>{`${l?.from?.name ?? "Your company"} gets the paperwork right away. No signal? It sends when you're back online.`}</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  flex: { flex: 1, minWidth: 0 },
  here: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md, borderRadius: radius.xl, backgroundColor: colors.primarySoft },
  hereTitle: { fontSize: 15, fontWeight: "800", color: colors.primary },
  hereSub: { fontSize: 12.5, color: colors.primary },
  item: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, minHeight: 64, borderRadius: radius.xl + 2, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  num: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  numDone: { backgroundColor: colors.success, borderColor: colors.success },
  numText: { fontSize: 13, fontWeight: "800", color: colors.mutedForeground },
  hint: { ...type.caption, textAlign: "center" }
}));
