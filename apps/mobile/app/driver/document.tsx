import { Ionicons } from "@expo/vector-icons";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { ApiError } from "@/api";
import { Button, ErrorNote, Field } from "@/components/ui";
import { driver, type DriverDocKind } from "@/driver/api";
import { files, scan, type Captured } from "@/driver/capture";
import { parseExpiry } from "@/driver/model";
import { colors, radius, space, themed, type } from "@/theme";

const KINDS: { key: DriverDocKind; label: string }[] = [
  { key: "licence", label: "Licence" },
  { key: "medical", label: "Medical card" },
  { key: "id", label: "ID / permit" },
  { key: "insurance", label: "Insurance" },
  { key: "other", label: "Other" }
];
const ORANGE = "#c2410c";

/** Add a document (U5): what it is, a scan or a file, and when it expires. Your company sees it. */
export default function AddDocument() {
  const router = useRouter();
  const [kind, setKind] = useState<DriverDocKind>("licence");
  const [file, setFile] = useState<Captured | null>(null);
  const [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (how: "scan" | "file") => {
    setError(null);
    try {
      const got = how === "scan" ? await scan() : await files();
      if (got[0]) setFile(got[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't open that.");
    }
  };

  async function save() {
    if (!file) return setError("Scan the document or pick a file first.");
    const exp = expires.trim() ? parseExpiry(expires) : null;
    if (expires.trim() && !exp) return setError("Write the expiry like May 2027 or 2027-05-31.");
    setBusy(true);
    setError(null);
    try {
      await driver.addDocument({ kind, expiresOn: exp, uri: file.uri, name: file.name, type: file.type });
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save. Try again when you have signal.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.wrap} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen
        options={{
          title: "Add a document",
          headerLeft: () => (
            <Pressable onPress={() => router.back()} disabled={busy} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel">
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
          )
        }}
      />
      <Text style={type.label}>What is it?</Text>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {KINDS.map((k) => {
          const on = k.key === kind;
          return (
            <Pressable key={k.key} onPress={() => setKind(k.key)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{k.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {file ? (
        <View style={styles.picked}>
          {file.type.startsWith("image/") ? <Image source={{ uri: file.uri }} style={styles.thumb} /> : <Ionicons name="document-text" size={36} color={colors.primary} />}
          <Text style={[styles.flex, type.rowTitle]} numberOfLines={2}>
            {file.type === "application/pdf" ? file.name : "Scan ready"}
          </Text>
          <Pressable onPress={() => setFile(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove the file">
            <Ionicons name="close-circle" size={24} color={colors.mutedForeground} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.pair}>
          <Pressable onPress={() => void pick("scan")} style={styles.drop} accessibilityRole="button">
            <Ionicons name="scan-outline" size={28} color={colors.primary} />
            <Text style={styles.dropText}>Scan with camera</Text>
          </Pressable>
          <Pressable onPress={() => void pick("file")} style={styles.drop} accessibilityRole="button">
            <Ionicons name="document-attach-outline" size={28} color={colors.primary} />
            <Text style={styles.dropText}>Pick a file</Text>
          </Pressable>
        </View>
      )}
      <Field label="Expires on (optional)" icon="calendar-outline" value={expires} onChangeText={setExpires} placeholder="May 2027" autoCapitalize="words" />
      <Text style={type.caption}>We remind you and your company 30 days before it expires.</Text>
      {error ? <ErrorNote text={error} /> : null}
      <Button title="Save document" icon="checkmark" loading={busy} onPress={() => void save()} />
    </ScrollView>
  );
}

const styles = themed(() => ({
  cancel: { fontSize: 16, fontWeight: "600", color: colors.primary },
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md },
  flex: { flex: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { height: 38, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.background, justifyContent: "center" },
  chipOn: { borderColor: ORANGE, backgroundColor: "#fff3e6" },
  chipText: { fontSize: 14, fontWeight: "700", color: colors.foreground },
  chipTextOn: { color: "#8f3d06" },
  pair: { flexDirection: "row", gap: 10 },
  drop: { flex: 1, height: 96, borderRadius: radius.lg, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.borderStrong, backgroundColor: colors.background, alignItems: "center", justifyContent: "center", gap: 6 },
  dropText: { fontSize: 14, fontWeight: "800", color: colors.primary },
  picked: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: radius.lg, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  thumb: { width: 56, height: 56, borderRadius: 10 }
}));
