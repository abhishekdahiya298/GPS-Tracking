/**
 * The truck's paperwork on the driver's home page (Today, inside the Assigned vehicle card):
 * - "Truck documents" with what is on file at a glance (company documents, anything expired or
 *   expiring, receipts and invoices), opening the documents screen;
 * - "Add receipt or invoice", straight to the add form, built like "Add fuel receipt" on the load card.
 * Only for a driver with a truck whose company keeps vehicle paperwork (the server answers with no
 * truck otherwise, and nothing is shown). The words and counts come from docs/model.ts (unit-tested).
 */
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ApiError } from "@/api";
import { myTruckPaperwork, truckPaperworkSummary, type TruckPaperwork } from "@/docs/model";
import { serviceApi } from "@/docs/serviceApi";
import type { ServiceRecord } from "@/docs/serviceModel";
import { ToneChip } from "@/loads/parts";
import { colors, isDark, space, themed } from "@/theme";
import { driverApi } from "./api";

interface Known {
  /** The truck's company documents; null = this truck has no paperwork to show (plan, or not assigned any more). */
  truck: TruckPaperwork | null;
  records: ServiceRecord[] | null;
}
/** The last answer per truck, so coming back to Today shows the counts at once while it reads them again. */
const lastKnown = new Map<string, Known>();

export function TruckPaperworkActions({ vehicle, companyName, refreshKey }: { vehicle: { id: string; name: string }; /** Who the receipts go to. */ companyName: string; /** Changes on pull to refresh. */ refreshKey?: number }) {
  const router = useRouter();
  const [known, setKnown] = useState<Known | null>(() => lastKnown.get(vehicle.id) ?? null);
  const vehicleId = vehicle.id;
  const current = useRef(vehicleId);

  const read = useCallback(async () => {
    current.current = vehicleId;
    const [docs, service] = await Promise.allSettled([driverApi.get<{ assignments: TruckPaperwork[] }>("driver-app/vehicle-documents"), serviceApi.list("driver", vehicleId)]);
    if (current.current !== vehicleId) return;
    // No answer for the documents (no signal): keep what was shown before.
    if (docs.status !== "fulfilled") return;
    const before = lastKnown.get(vehicleId);
    const gone = service.status === "rejected" && service.reason instanceof ApiError && service.reason.status === 404;
    const next: Known = {
      truck: gone ? null : myTruckPaperwork(docs.value.assignments, vehicleId),
      records: service.status === "fulfilled" ? service.value.records : (before?.records ?? null)
    };
    lastKnown.set(vehicleId, next);
    setKnown(next);
  }, [vehicleId]);

  useFocusEffect(
    useCallback(() => {
      setKnown(lastKnown.get(vehicleId) ?? null);
      void read();
    }, [read, vehicleId])
  );
  useEffect(() => {
    if (refreshKey) void read();
  }, [refreshKey, read]);

  const openDocuments = () => router.push("/driver/truck-documents");
  // Two separate places (owner, 2026-12-20): the company's documents (view only) and the driver's receipts and invoices.
  const openReceipts = () => router.push({ pathname: "/driver/truck-invoices", params: { id: vehicle.id, name: vehicle.name } });

  // Known, and this truck has no paperwork to show: nothing here.
  if (known && !known.truck) return null;
  const summary = known?.truck ? truckPaperworkSummary(known.truck.documents, known.records) : null;
  const goesTo = known?.truck?.company || companyName;
  return (
    <View>
      <View style={styles.rule} />
      <Pressable onPress={openDocuments} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={summary ? `Truck documents. ${summary.spoken}` : "Truck documents"} accessibilityHint="Registration, insurance and permits from your company. View only">
        <Ionicons name="document-text-outline" size={22} color={colors.primary} />
        <View style={styles.flex}>
          <Text style={styles.title}>Truck documents</Text>
          {/* Only the company's documents here; receipts have their own line below. */}
          {known?.truck ? <Text style={styles.small} numberOfLines={1}>{`${known.truck.documents.length} company document${known.truck.documents.length === 1 ? "" : "s"} · view only`}</Text> : null}
        </View>
        {summary?.pill ? <ToneChip label={summary.pill.label} tone={summary.pill.tone} /> : null}
        <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
      </Pressable>
      {known?.truck ? (
        <>
          <View style={styles.rule} />
          <Pressable onPress={openReceipts} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Receipts and invoices for ${vehicle.name}`} accessibilityHint={`See what you added and add more. Goes to ${goesTo} only`}>
            <Ionicons name="receipt-outline" size={22} color={colors.primary} />
            <View style={styles.flex}>
              <Text style={styles.title}>Receipts & invoices</Text>
              <Text style={styles.small} numberOfLines={1}>{known.records ? `${known.records.length} added · goes to ${goesTo} only` : `Goes to ${goesTo} only`}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0, gap: 1 },
  pressed: { opacity: 0.6 },
  rule: { height: 1, backgroundColor: isDark ? "#4a3a24" : "#efd9bb" },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  title: { fontSize: 17, lineHeight: 22, fontWeight: "600", color: colors.foreground },
  small: { fontSize: 13, lineHeight: 17, color: colors.mutedForeground }
}));
