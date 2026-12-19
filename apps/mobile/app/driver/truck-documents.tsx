import { Ionicons } from "@expo/vector-icons";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { CountSegmented } from "@/components/chips";
import { Card } from "@/components/kit";
import { Button } from "@/components/ui";
import { API_BASE_URL } from "@/config";
import { attentionPill, expiryPill, sortByUrgency, sortTruckPaperwork, VEHICLE_DOC_LABEL, vehicleDocIcon, type TruckPaperwork } from "@/docs/model";
import { ServiceRecords } from "@/docs/ServiceRecords";
import { driverApi } from "@/driver/api";
import { driverStyles as ds } from "@/driver/parts";
import { ToneChip } from "@/loads/parts";
import { colors, space, themed, type } from "@/theme";

/**
 * Driver app: the paperwork of the truck the driver drives, in two tabs so the two kinds never mix
 * (owner, 2026-12-19):
 * - Documents: registration, insurance, permits… added by the company. The driver only views them.
 * - Invoices & receipts: what the driver (or the company) added for the truck. One Add button.
 */
type Tab = "docs" | "invoices";
export default function TruckDocumentsScreen() {
  const [assignments, setAssignments] = useState<TruckPaperwork[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState("");
  const router = useRouter();
  // Read the service records again each time the screen comes back (after adding one).
  const [seen, setSeen] = useState(0);
  const [tab, setTab] = useState<Tab>("docs");
  const [records, setRecords] = useState<number | undefined>(undefined);

  const refresh = useCallback(async (isCurrent: () => boolean = () => true) => {
    setLoading(true);
    setError("");
    try {
      const { assignments } = await driverApi.get<{ assignments: TruckPaperwork[] }>("driver-app/vehicle-documents");
      if (isCurrent()) setAssignments(sortTruckPaperwork(assignments));
    } catch {
      if (isCurrent()) {
        setAssignments(null);
        setError("Couldn’t load documents. Check your connection and truck assignment, then try again.");
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    let current = true;
    setSeen((n) => n + 1);
    void refresh(() => current);
    return () => { current = false; };
  }, [refresh]));

  async function open(vehicleId: string, docId: string) {
    if (opening) return;
    setOpening(docId);
    try {
      const filePath = `driver-app/vehicles/${encodeURIComponent(vehicleId)}/documents/${encodeURIComponent(docId)}`;
      const { ticket } = await driverApi.post<{ ticket: string }>(filePath);
      await WebBrowser.openBrowserAsync(`${API_BASE_URL}/api/v1/${filePath}?ticket=${encodeURIComponent(ticket)}`);
    } catch {
      Alert.alert("Couldn’t open document", "Refresh the list and try again.");
    } finally {
      setOpening(null);
    }
  }
  const add = (vehicle: TruckPaperwork) => router.push({ pathname: "/driver/truck-service", params: { id: vehicle.id, name: vehicle.name } });

  return (
    <ScrollView style={ds.screen} contentContainerStyle={[ds.body, styles.body]}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => (setSeen((n) => n + 1), void refresh())} tintColor={colors.primary} colors={[colors.primary]} />}>
      <Stack.Screen options={{ title: "Truck documents" }} />
      {error ? <Text accessibilityRole="alert" style={ds.sub}>{error}</Text> : null}
      {!loading && assignments?.length === 0 ? <Text style={ds.sub}>You don’t have a truck assignment with vehicle paperwork yet.</Text> : null}
      {assignments?.map((vehicle) => {
        const docs = sortByUrgency(vehicle.documents);
        const due = attentionPill(docs);
        return (
          <View key={vehicle.id} style={styles.truck}>
            <View>
              <Text style={styles.name} accessibilityRole="header">{vehicle.name}</Text>
              <Text style={ds.sub}>{vehicle.company}</Text>
            </View>
            <CountSegmented
              label="Truck paperwork"
              value={tab}
              onChange={setTab}
              options={[
                { value: "docs", label: "Documents", count: docs.length, tone: "brand" },
                { value: "invoices", label: "Invoices & receipts", count: assignments.length === 1 ? records : undefined, tone: "brand" }
              ]}
            />
            {tab === "docs" ? (
              <>
                <View style={styles.heading}>
                  <View style={styles.viewOnly}>
                    <Ionicons name="eye-outline" size={14} color={colors.mutedForeground} />
                    <Text style={type.caption}>Added by your company · view only</Text>
                  </View>
                  {due ? <ToneChip label={due.label} tone={due.tone} /> : null}
                </View>
                {docs.length === 0 ? (
                  <Text style={ds.sub}>Your company has not added documents for this truck yet.</Text>
                ) : (
                  <Card style={styles.card}>
                    {docs.map((doc, i) => {
                      const pill = expiryPill(doc.expiresOn);
                      const kind = VEHICLE_DOC_LABEL[doc.category] ?? doc.category;
                      return (
                        <Pressable key={doc.id} disabled={!!opening} onPress={() => void open(vehicle.id, doc.id)}
                          style={({ pressed }) => [styles.row, i > 0 && styles.line, pressed && styles.pressed]}
                          accessibilityRole="button" accessibilityLabel={`${doc.title}, ${kind}, ${pill.label}`} accessibilityHint="Opens the document">
                          <View style={styles.well}>
                            <Ionicons name={vehicleDocIcon(doc.category)} size={20} color={colors.primary} />
                          </View>
                          <View style={styles.flex}>
                            <Text style={type.rowTitle} numberOfLines={2}>{doc.title}</Text>
                            <View style={styles.meta}>
                              {kind.toLowerCase() === doc.title.trim().toLowerCase() ? null : <Text style={type.small}>{kind}</Text>}
                              <ToneChip label={pill.label} tone={pill.tone} />
                            </View>
                          </View>
                          {opening === doc.id ? <ActivityIndicator color={colors.primary} /> : (
                            <View style={styles.view}>
                              <Text style={styles.viewText}>View</Text>
                              <Ionicons name="chevron-forward" size={16} color={colors.primary} />
                            </View>
                          )}
                        </Pressable>
                      );
                    })}
                  </Card>
                )}
                <Text style={type.caption}>To change one of these, ask your company. They update registration, insurance and permits.</Text>
              </>
            ) : (
              <>
                <Button title="Add receipt or invoice" icon="add" onPress={() => add(vehicle)} />
                <Text style={type.caption}>Fuel, repairs, tolls… Your company sees everything you add here.</Text>
                <ServiceRecords side="driver" vehicleId={vehicle.id} canAdd={false} canRemoveAny={false} refreshKey={seen} onAdd={() => add(vehicle)} bare onCount={setRecords} />
              </>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = themed(() => ({
  body: { paddingTop: space.lg, gap: space.xl },
  truck: { gap: space.md },
  name: { fontSize: 18, lineHeight: 24, fontWeight: "700", color: colors.foreground },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, marginTop: space.xs },
  card: { padding: 0, gap: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 64, paddingVertical: space.sm + 2, paddingHorizontal: space.md },
  line: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  well: { width: 38, height: 38, borderRadius: 10, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  flex: { flex: 1, minWidth: 0, gap: 4 },
  meta: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm },
  view: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44 },
  viewText: { fontSize: 14, fontWeight: "700", color: colors.primary },
  viewOnly: { flexDirection: "row", alignItems: "center", gap: 4 }
}));
