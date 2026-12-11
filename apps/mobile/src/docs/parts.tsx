/** Rows for documents (O4B, M9B, F4): icon, title, a line, pills, and View. Same look on every screen. */
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Alert, Text, View } from "react-native";
import type { IconName } from "../components/kit";
import { PressableScale } from "../components/motion";
import { ToneChip } from "../loads/parts";
import { colors, radius, space, themed, type } from "../theme";
import { openDocument, type DocumentOwner } from "./api";
import type { Pill } from "./model";

/** Opens a file and shows a spinner on the row that is opening; one at a time. */
export function useOpenDocument(owner: DocumentOwner, ownerId: string) {
  const [opening, setOpening] = useState<string | null>(null);
  async function open(docId: string) {
    if (opening) return;
    setOpening(docId);
    try {
      await openDocument(owner, ownerId, docId);
    } catch (e) {
      Alert.alert("Couldn't open the file", e instanceof Error && e.message ? e.message : "Pull down to refresh and try again.");
    } finally {
      setOpening(null);
    }
  }
  return { opening, open };
}

/** The white "Info chip" (MD Chips): names a thing, never a status. */
export function InfoChip({ label }: { label: string }) {
  return (
    <View style={styles.info}>
      <Text style={styles.infoText} numberOfLines={1}>{label}</Text>
    </View>
  );
}

export function DocRow({ icon = "document-text-outline", title, sub, pill, info, first, opening, onView }: { icon?: IconName; title: string; sub?: string | null; pill?: Pill | null; info?: string | null; first?: boolean; opening?: boolean; onView?: (() => void) | null }) {
  return (
    <View style={[styles.row, !first && styles.rowLine]}>
      <Ionicons name={icon} size={20} color={colors.mutedForeground} />
      <View style={styles.flex}>
        <Text style={type.rowTitle} numberOfLines={2}>{title}</Text>
        {sub ? <Text style={type.small} numberOfLines={2}>{sub}</Text> : null}
        {pill || info ? (
          <View style={styles.chips}>
            {pill ? <ToneChip label={pill.label} tone={pill.tone} /> : null}
            {info ? <InfoChip label={info} /> : null}
          </View>
        ) : null}
      </View>
      {onView ? (
        <PressableScale onPress={onView} disabled={opening} style={styles.view} accessibilityRole="button" accessibilityLabel={`View ${title}`}>
          {opening ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="eye-outline" size={16} color={colors.primary} />}
          <Text style={styles.viewText}>View</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

/** "Documents · 5" with a pill when something is due: the way in from driver, vehicle and load details. */
export function DocumentsEntry({ count, pill, sub, onPress }: { count: number | null; pill?: Pill | null; sub?: string | null; onPress: () => void }) {
  const label = count == null ? "Documents" : `Documents · ${count}`;
  return (
    <PressableScale onPress={onPress} style={styles.entry} accessibilityRole="button" accessibilityLabel={pill ? `${label}, ${pill.label}` : label}>
      <View style={styles.well}>
        <Ionicons name="document-text-outline" size={18} color={colors.primary} />
      </View>
      <View style={styles.flex}>
        <Text style={type.rowTitle} numberOfLines={1}>{label}</Text>
        {sub ? <Text style={type.small} numberOfLines={1}>{sub}</Text> : null}
      </View>
      {pill ? <ToneChip label={pill.label} tone={pill.tone} /> : null}
      <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
    </PressableScale>
  );
}

export const docStyles = themed(() => ({
  card: { paddingVertical: space.xs, paddingHorizontal: space.lg, gap: 0 },
  note: { ...type.small, paddingHorizontal: space.xs },
  summary: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm }
}));

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0, gap: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  view: { minHeight: 44, minWidth: 60, paddingHorizontal: 4, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 },
  viewText: { fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.primary },
  info: { height: 24, paddingHorizontal: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" },
  infoText: { fontSize: 12, lineHeight: 16, fontWeight: "600", color: colors.foreground },
  entry: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48, paddingVertical: 6, paddingLeft: 14, paddingRight: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  well: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" }
}));
