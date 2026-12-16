/**
 * Add a repair or service (N6b owner app, N7b driver app): what was done, when, what it cost,
 * where, the odometer, a note, and the invoice or receipt (scan, photo or file; optional).
 */
import { latinDigits } from "@rio-gps/core/digits";
import { SERVICE_KINDS, SERVICE_KIND_WORDS, type ServiceKind } from "@rio-gps/core/vehicle-service";
import { toWallTime } from "@rio-gps/core/timezones";
import { Ionicons } from "@expo/vector-icons";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { ApiError } from "../api";
import { FileSourceSheet } from "../components/FileSourceSheet";
import { DateField } from "../calendar/DateField";
import { OptionSheet } from "../components/OptionSheet";
import { Segmented } from "../components/kit";
import { Button, ErrorNote, Field } from "../components/ui";
import type { Captured } from "../driver/capture";
import { colors, radius, space, themed, type } from "../theme";
import { serviceApi, type ServiceSide } from "./serviceApi";
import { checkServiceForm, kindLabel, serviceFields, type ServiceForm } from "./serviceModel";

export function ServiceFormScreen({ side, vehicleId, vehicleName, timeZone, initial }: { side: ServiceSide; vehicleId: string; vehicleName: string; /** For "today": the company's zone (owner) or the phone's (driver). */ timeZone?: string; /** Opened from "Add fuel receipt" on a broker's load: Fuel, with the load named in the note. */ initial?: Partial<Pick<ServiceForm, "kind" | "title" | "note">> }) {
  const router = useRouter();
  const today = toWallTime(Date.now(), timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone).slice(0, 10);
  const [form, setForm] = useState<ServiceForm>({ kind: "receipt", title: "", servicedOn: today, cost: "", currency: "CAD", vendor: "", odometer: "", note: "", ...initial });
  const [file, setFile] = useState<Captured | null>(null);
  const [kindOpen, setKindOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ServiceForm>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    const problem = checkServiceForm(form, today);
    if (problem) return setError(problem);
    setError(null);
    setSaving(true);
    try {
      await serviceApi.add(side, vehicleId, serviceFields(form), file ? { uri: file.uri, name: file.name } : null);
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen
        options={{
          title: `Add to ${vehicleName}`,
          // Same as New load and Edit load: a form that slides up always has a Cancel in the corner.
          headerLeft: () => (
            <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel">
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
          )
        }}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => setKindOpen(true)} style={styles.pick} accessibilityRole="button" accessibilityLabel={`What kind: ${kindLabel(form.kind)}. Change`}>
          <Ionicons name="construct-outline" size={18} color={colors.mutedForeground} />
          <View style={styles.flex}>
            <Text style={styles.pickLabel}>What kind</Text>
            <Text style={styles.pickValue}>{kindLabel(form.kind)}</Text>
          </View>
          <Ionicons name="chevron-down" size={18} color={colors.mutedForeground} />
        </Pressable>
        <Field label="What it is for" value={form.title} onChangeText={(title) => set({ title })} placeholder="Tire shop invoice, brake chamber replaced" maxLength={100} />
        <DateField label="Date" value={form.servicedOn} onChange={(servicedOn) => set({ servicedOn })} timeZone={timeZone} max={today} />
        <View style={styles.pair}>
          <View style={styles.flex}>
            <Field label="Cost (optional)" value={form.cost} onChangeText={(cost) => set({ cost: latinDigits(cost) })} placeholder="1240.50" keyboardType="decimal-pad" maxLength={12} icon="cash-outline" />
          </View>
          <View style={styles.currency}>
            <Text style={styles.pickLabel}>Currency</Text>
            <Segmented label="Currency" value={form.currency} onChange={(currency) => set({ currency })} options={[{ value: "CAD", label: "CAD" }, { value: "USD", label: "USD" }]} fit />
          </View>
        </View>
        <Field label="Shop or vendor (optional)" value={form.vendor} onChangeText={(vendor) => set({ vendor })} placeholder="Where it was done" maxLength={100} icon="business-outline" />
        <Field label="Odometer in km (optional)" value={form.odometer} onChangeText={(odometer) => set({ odometer: latinDigits(odometer) })} placeholder="412300" keyboardType="number-pad" maxLength={7} icon="speedometer-outline" />
        <Field label="Note (optional)" value={form.note} onChangeText={(note) => set({ note })} placeholder="Anything to remember" multiline maxLength={500} />
        {file ? (
          <View style={styles.file}>
            <Ionicons name={file.type.startsWith("image/") ? "image-outline" : "document-text-outline"} size={20} color={colors.primary} />
            <Text style={[type.rowTitle, styles.flex]} numberOfLines={1}>{file.name}</Text>
            <Pressable onPress={() => setFile(null)} hitSlop={10} style={styles.remove} accessibilityRole="button" accessibilityLabel="Remove the file">
              <Ionicons name="close-circle" size={22} color={colors.mutedForeground} />
            </Pressable>
          </View>
        ) : (
          <Button variant="outline" title="Add the invoice or receipt" icon="camera-outline" onPress={() => setSourceOpen(true)} />
        )}
        <Text style={type.caption}>{side === "driver" ? "Your company sees this record and its file. You can remove it for one day." : "Drivers on this vehicle can see service records. Your team can remove any of them."}</Text>
        {error ? <ErrorNote text={error} /> : null}
        <Button title="Save" icon="checkmark" loading={saving} onPress={() => void save()} />
      </ScrollView>
      <OptionSheet visible={kindOpen} title="What kind" options={SERVICE_KINDS.map((k) => ({ value: k, label: SERVICE_KIND_WORDS[k] }))} value={form.kind} onPick={(kind: ServiceKind) => set({ kind })} onClose={() => setKindOpen(false)} />
      <FileSourceSheet visible={sourceOpen} title="Add the invoice or receipt" onClose={() => setSourceOpen(false)} onFile={setFile} />
    </KeyboardAvoidingView>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 },
  flex: { flex: 1, minWidth: 0 },
  cancel: { fontSize: 15, color: colors.foreground, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: "hidden", backgroundColor: colors.muted },
  pair: { flexDirection: "row", gap: space.md, alignItems: "flex-end" },
  currency: { width: 132, gap: 6 },
  pick: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 56, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background },
  pickLabel: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  pickValue: { fontSize: 15, lineHeight: 20, color: colors.foreground },
  file: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  remove: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: -10 }
}));
