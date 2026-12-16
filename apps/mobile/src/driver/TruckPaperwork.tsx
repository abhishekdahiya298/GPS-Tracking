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
import { colors, isDark, radius, space, themed } from "@/theme";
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
  const add = () => router.push({ pathname: "/driver/truck-service", params: { id: vehicle.id, name: vehicle.name } });

  // Known, and this truck has no paperwork to show: nothing here.
  if (known && !known.truck) return null;
  const summary = known?.truck ? truckPaperworkSummary(known.truck.documents, known.records) : null;
  const goesTo = known?.truck?.company || companyName;
  return (
    <View style={styles.wrap}>
      <Pressable onPress={openDocuments} style={({ pressed }) => [styles.entry, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={summary ? `Truck documents. ${summary.spoken}` : "Truck documents"} accessibilityHint="Opens the truck's documents and receipts">
        <View style={styles.well}>
          <Ionicons name="document-text-outline" size={18} color={colors.primary} />
        </View>
        <View style={styles.flex}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>Truck documents</Text>
            {summary?.pill ? <ToneChip label={summary.pill.label} tone={summary.pill.tone} /> : null}
          </View>
          <Text style={styles.small}>{summary ? summary.line : "Registration, insurance and your receipts"}</Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
      </Pressable>
      {known?.truck ? (
        <View style={styles.gap4}>
          <Pressable onPress={add} style={({ pressed }) => [styles.action, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Add a receipt or invoice for ${vehicle.name}`} accessibilityHint={`Goes to ${goesTo} only`}>
            <Ionicons name="receipt-outline" size={18} color={colors.foreground} />
            <Text style={styles.actionText}>Add receipt or invoice</Text>
          </Pressable>
          <Text style={styles.caption}>{`Repairs, tires, tolls and more · goes to ${goesTo} only`}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  wrap: { gap: space.sm },
  flex: { flex: 1, minWidth: 0, gap: 1 },
  gap4: { gap: space.xs },
  pressed: { opacity: 0.8 },
  entry: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: 9, borderWidth: 1, borderColor: isDark ? "#465e84" : "#bcd0ec", borderRadius: 11, backgroundColor: isDark ? "#192c46" : "#f7faff", paddingVertical: 6, paddingHorizontal: 8 },
  well: { width: 30, height: 30, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: colors.primarySoft },
  titleRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: space.sm, rowGap: 2 },
  title: { fontSize: 14, fontWeight: "700", color: colors.foreground },
  small: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground },
  // The same button as "Add fuel receipt" on the load card (driver/cards.tsx).
  action: { minHeight: 44, borderRadius: radius.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm - 2, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background, paddingHorizontal: space.sm },
  actionText: { fontSize: 14, fontWeight: "700", color: colors.foreground },
  caption: { fontSize: 12, lineHeight: 16, color: colors.mutedForeground, textAlign: "center" }
}));
