/**
 * Email packet (F4P, F4Q): a sheet over load details. Pick what to send (the whole packet, the pickup
 * paperwork, the delivery paperwork, or files one by one), check who gets it (the company's packet
 * emails, editable for this send), preview the PDF, send. Automatic emails always send the whole packet.
 */
import { Ionicons } from "@expo/vector-icons";
import { PACKET_PART_META } from "@rio-gps/core/packet";
import { useEffect, useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ErrorNote, Button } from "../components/ui";
import { Segmented } from "../components/kit";
import { useFleet } from "../fleet/FleetProvider";
import { colors, radius, size, space, themed, type } from "../theme";
import { loadsApi, type LoadPaperwork } from "./api";
import { time } from "./model";
import {
  addRecipients,
  canSendPart,
  packetBody,
  packetCounts,
  packetFileName,
  packetFiles,
  packetOptions,
  packetQuery,
  packetSize,
  packetSummary,
  sendLabel,
  type PacketFile,
  type PacketPart
} from "./packet";
import { previewPacket } from "./packetPreview";

const GROUPS: { stop: string; title: string }[] = [
  { stop: "pickup", title: "Pickup" },
  { stop: "delivery", title: "Delivery" },
  { stop: "office", title: "Company documents" }
];

export function PacketSheet({ visible, onClose, loadId, reference, paperwork, onSent }: { visible: boolean; onClose: () => void; loadId: string; reference: string; paperwork: LoadPaperwork; onSent: (paperwork?: LoadPaperwork) => void }) {
  const insets = useSafeAreaInsets();
  const { timeZone } = useFleet();
  const files = useMemo(() => packetFiles(paperwork), [paperwork]);
  const counts = packetCounts(files);
  const [part, setPart] = useState<PacketPart>("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [to, setTo] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"send" | "preview" | null>(null);

  // Each time the sheet opens: the whole packet, the company's packet emails, nothing ticked.
  // (Keyed on the list's text, so the screen's polling doesn't undo edits while the sheet is open.)
  const defaults = paperwork.packet.recipients.join(",");
  useEffect(() => {
    if (!visible) return;
    setPart("all");
    setPicked([]);
    setTo(defaults ? defaults.split(",") : []);
    setAdding(false);
    setTyped("");
    setAddError(null);
    setError(null);
  }, [visible, defaults]);

  const ready = canSendPart(part, files, picked);
  const fileName = packetFileName(reference, part);

  function choose(next: PacketPart) {
    setPart(next);
    setError(null);
  }

  function toggle(id: string) {
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    setError(null);
  }

  function add() {
    const r = addRecipients(to, typed);
    setAddError(r.error);
    if (r.error) return;
    setTo(r.list);
    setTyped("");
    setAdding(false);
  }

  async function preview() {
    setBusy("preview");
    try {
      await previewPacket(loadId, fileName, packetQuery(part, picked));
    } catch {
      Alert.alert("Couldn't open the preview", "Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (!to.length) return setError("Add at least one email address.");
    setBusy("send");
    setError(null);
    try {
      const r = await loadsApi.sendPacket(loadId, packetBody(part, picked, to));
      onSent(r.paperwork);
      onClose();
      Alert.alert(`${PACKET_PART_META[part].label} sent`, `Sent to ${r.sentTo.join(", ")}.`);
    } catch (e) {
      // The server says why in words ("No pickup paperwork on this load yet."): show it as it is.
      setError(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.sheet}>
        <View style={[styles.sheetIn, { paddingBottom: insets.bottom + space.md }]} accessibilityViewIsModal>
          <View style={styles.grab} />
          <View style={styles.head}>
            <Text style={[type.title, styles.flex]} accessibilityRole="header">{`Email packet · ${reference}`}</Text>
            <Pressable onPress={onClose} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.mutedForeground} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <View style={styles.group}>
              <Text style={type.label}>What to send</Text>
              <Segmented label="What to send" value={part} onChange={choose} options={packetOptions(counts)} fit />
              <Text style={type.small}>{packetSummary(part, files, picked)}</Text>
            </View>

            {part === "custom" ? (
              <View style={styles.group}>
                {GROUPS.map((g) => {
                  const mine = files.filter((f) => f.stop === g.stop);
                  if (!mine.length) return null;
                  return (
                    <View key={g.stop} style={styles.group}>
                      <Text style={type.label}>{g.title}</Text>
                      <View style={styles.box}>
                        {mine.map((f, i) => (
                          <FileRow key={f.id} file={f} first={i === 0} checked={picked.includes(f.id)} when={time(f.at, timeZone)} onPress={() => toggle(f.id)} />
                        ))}
                      </View>
                    </View>
                  );
                })}
                <Text style={styles.count} accessibilityLiveRegion="polite">{`${picked.length} of ${files.length} chosen`}</Text>
              </View>
            ) : null}

            <View style={styles.group}>
              <Text style={type.label}>To</Text>
              <View style={styles.toBox}>
                {to.map((email) => (
                  <View key={email} style={styles.chip}>
                    <Text style={styles.chipText} numberOfLines={1}>{email}</Text>
                    <Pressable onPress={() => setTo((l) => l.filter((x) => x !== email))} hitSlop={6} style={styles.chipX} accessibilityRole="button" accessibilityLabel={`Remove ${email}`}>
                      <Ionicons name="close" size={16} color={colors.mutedForeground} />
                    </Pressable>
                  </View>
                ))}
                {adding ? null : (
                  <Pressable onPress={() => setAdding(true)} style={styles.addBtn} accessibilityRole="button" accessibilityLabel="Add email">
                    <Ionicons name="add" size={18} color={colors.primary} />
                    <Text style={styles.addText}>Add email</Text>
                  </Pressable>
                )}
              </View>
              {adding ? (
                <View style={styles.addRow}>
                  <TextInput
                    value={typed}
                    onChangeText={(t) => {
                      setTyped(t);
                      setAddError(null);
                    }}
                    onSubmitEditing={add}
                    placeholder="name@company.com"
                    placeholderTextColor={colors.offline}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus
                    returnKeyType="done"
                    accessibilityLabel="Email address to add"
                    style={[styles.input, styles.flex]}
                  />
                  <Button compact variant="outline" title="Add" onPress={add} />
                </View>
              ) : null}
              {addError ? <ErrorNote text={addError} /> : null}
              <Text style={type.caption}>Your company's packet emails. Changes here are for this send only.</Text>
            </View>

            <View style={styles.file}>
              <Ionicons name="document-text-outline" size={20} color={colors.mutedForeground} />
              <Text style={[styles.fileText, styles.flex]}>
                <Text style={styles.fileName}>{fileName}</Text>
                {` · ${packetSize(part, files, picked)}`}
              </Text>
            </View>
            {error ? <ErrorNote text={error} /> : null}
          </ScrollView>

          <View style={styles.actions}>
            <View style={styles.previewBtn}>
              <Button variant="outline" title="Preview" icon="eye-outline" disabled={!ready || busy === "send"} loading={busy === "preview"} onPress={() => void preview()} />
            </View>
            <View style={styles.sendBtn}>
              <Button title={sendLabel(part, picked.length, !!paperwork.packet.sentAt)} icon="mail-outline" disabled={!ready || !to.length || busy === "preview"} loading={busy === "send"} onPress={() => void send()} />
            </View>
          </View>
          <Text style={styles.note}>Automatic emails always send the whole packet.</Text>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function FileRow({ file, first, checked, when, onPress }: { file: PacketFile; first: boolean; checked: boolean; when: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.fileRow, !first && styles.fileRowLine]} accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={`${file.label}, ${when}`}>
      <View style={styles.check}>
        <Ionicons name={checked ? "checkbox" : "square-outline"} size={24} color={checked ? colors.primary : colors.borderStrong} />
      </View>
      <View style={styles.flex}>
        <Text style={type.rowTitle} numberOfLines={1}>{file.label}</Text>
        <Text style={type.small}>{when}</Text>
      </View>
    </Pressable>
  );
}

const styles = themed(() => ({
  scrim: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)" },
  sheet: { maxHeight: "92%" },
  sheetIn: { backgroundColor: colors.background, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.md },
  grab: { alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: colors.border },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: -space.xs },
  close: { width: size.controlSm, height: size.controlSm, alignItems: "center", justifyContent: "center", marginRight: -10 },
  flex: { flex: 1, minWidth: 0 },
  scroll: { flexGrow: 0 },
  body: { gap: space.md },
  group: { gap: space.sm },
  box: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, paddingHorizontal: space.md },
  fileRow: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 56 },
  fileRowLine: { borderTopWidth: 1, borderTopColor: colors.canvas },
  check: { width: size.controlSm, height: size.controlSm, alignItems: "center", justifyContent: "center", marginLeft: -10 },
  count: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.foreground, paddingHorizontal: space.xs },
  toBox: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.lg, padding: 6, minHeight: size.control },
  chip: { flexDirection: "row", alignItems: "center", height: 32, paddingLeft: 10, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, maxWidth: "100%" },
  chipText: { fontSize: 13, fontWeight: "600", color: colors.foreground, flexShrink: 1 },
  chipX: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 4, height: 36, paddingHorizontal: 6 },
  addText: { fontSize: 14, fontWeight: "600", color: colors.primary },
  addRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  input: { height: size.controlSm, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.lg, paddingHorizontal: space.md, fontSize: 15, color: colors.foreground, backgroundColor: colors.background },
  file: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: 10, paddingHorizontal: space.md, borderRadius: radius.lg, backgroundColor: colors.muted },
  fileText: { fontSize: 14, lineHeight: 20, color: colors.mutedForeground },
  fileName: { fontWeight: "600", color: colors.foreground },
  actions: { flexDirection: "row", gap: space.sm },
  previewBtn: { flex: 1 },
  sendBtn: { flex: 2 },
  note: { ...type.caption, textAlign: "center" }
}));
