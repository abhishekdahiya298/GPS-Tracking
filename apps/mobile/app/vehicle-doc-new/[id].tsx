import { latinDigits } from "@rio-gps/core/digits";
import { VEHICLE_COMPANY_DOCS_TITLE } from "@rio-gps/core/vehicle-service";
import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { ApiError } from "@/api";
import { FileSourceSheet } from "@/components/FileSourceSheet";
import { OptionSheet } from "@/components/OptionSheet";
import { Button, ErrorNote, Field } from "@/components/ui";
import { docsApi } from "@/docs/api";
import { checkVehicleDocForm, VEHICLE_DOC_CATEGORIES, VEHICLE_DOC_LABEL, vehicleDocFields, type VehicleDocCategory, type VehicleDocForm } from "@/docs/model";
import type { Captured } from "@/driver/capture";
import { colors, radius, space, themed, type } from "@/theme";

/**
 * Owner app: add a company document (registration, insurance, inspection, permit) to a vehicle,
 * the same as "Add a document" on the website. Only the team adds these; the vehicle's driver can open them.
 */
export default function AddVehicleDocument() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const router = useRouter();
  const [form, setForm] = useState<VehicleDocForm>({ category: "Registration", title: "", expiresOn: "" });
  const [file, setFile] = useState<Captured | null>(null);
  const [kindOpen, setKindOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<VehicleDocForm>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    const problem = checkVehicleDocForm(form, !!file);
    if (problem || !file) return setError(problem);
    setError(null);
    setSaving(true);
    try {
      await docsApi.addVehicle(id, vehicleDocFields(form), { uri: file.uri, name: file.name });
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
          title: `Add to ${name || "the vehicle"}`,
          headerLeft: () => (
            <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel">
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
          )
        }}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={type.small}>{`${VEHICLE_COMPANY_DOCS_TITLE}: registration, insurance, inspection and permits. Only your team adds these; the driver of this vehicle can open them.`}</Text>
        <Pressable onPress={() => setKindOpen(true)} style={styles.pick} accessibilityRole="button" accessibilityLabel={`Kind of document: ${VEHICLE_DOC_LABEL[form.category]}. Change`}>
          <Ionicons name="document-text-outline" size={18} color={colors.mutedForeground} />
          <View style={styles.flex}>
            <Text style={styles.pickLabel}>Kind of document</Text>
            <Text style={styles.pickValue}>{VEHICLE_DOC_LABEL[form.category]}</Text>
          </View>
          <Ionicons name="chevron-down" size={18} color={colors.mutedForeground} />
        </Pressable>
        <Field label="Name" value={form.title} onChangeText={(title) => set({ title })} placeholder="Insurance 2027" maxLength={100} />
        <Field label="Expiry date (YYYY-MM-DD, optional)" value={form.expiresOn} onChangeText={(expiresOn) => set({ expiresOn: latinDigits(expiresOn) })} placeholder="2027-06-30" keyboardType="numbers-and-punctuation" maxLength={10} icon="calendar-outline" />
        {file ? (
          <View style={styles.file}>
            <Ionicons name={file.type.startsWith("image/") ? "image-outline" : "document-text-outline"} size={20} color={colors.primary} />
            <Text style={[type.rowTitle, styles.flex]} numberOfLines={1}>{file.name}</Text>
            <Pressable onPress={() => setFile(null)} hitSlop={10} style={styles.remove} accessibilityRole="button" accessibilityLabel="Remove the file">
              <Ionicons name="close-circle" size={22} color={colors.mutedForeground} />
            </Pressable>
          </View>
        ) : (
          <Button variant="outline" title="Add the file" icon="camera-outline" onPress={() => setSourceOpen(true)} />
        )}
        {error ? <ErrorNote text={error} /> : null}
        <Button title="Save" icon="checkmark" loading={saving} onPress={() => void save()} />
      </ScrollView>
      <OptionSheet visible={kindOpen} title="Kind of document" options={VEHICLE_DOC_CATEGORIES.map((k) => ({ value: k, label: VEHICLE_DOC_LABEL[k]! }))} value={form.category} onPick={(category: VehicleDocCategory) => set({ category })} onClose={() => setKindOpen(false)} />
      <FileSourceSheet visible={sourceOpen} title="Add the file" onClose={() => setSourceOpen(false)} onFile={setFile} />
    </KeyboardAvoidingView>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 },
  flex: { flex: 1, minWidth: 0 },
  cancel: { fontSize: 15, color: colors.foreground, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: "hidden", backgroundColor: colors.muted },
  pick: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 56, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background },
  pickLabel: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground },
  pickValue: { fontSize: 15, lineHeight: 20, color: colors.foreground },
  file: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  remove: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: -10 }
}));
