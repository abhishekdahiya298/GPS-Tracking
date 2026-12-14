import { Stack, useFocusEffect, useRouter } from "expo-router";
import { SectionLabel } from "@/components/kit";
import { VEHICLE_COMPANY_DOCS_TITLE } from "@rio-gps/core/vehicle-service";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { API_BASE_URL } from "@/config";
import { driverApi } from "@/driver/api";
import { expiryLabel } from "@/driver/model";
import { driverStyles as ds } from "@/driver/parts";
import { ServiceRecords } from "@/docs/ServiceRecords";
import { colors, radius, space } from "@/theme";

/** Expired red, expiring soon amber, otherwise the normal grey (read at render time: it follows light/dark). */
const expiryInk = (tone: "good" | "warn" | "bad" | "neutral") => (tone === "bad" ? colors.danger : tone === "warn" ? colors.warning : colors.mutedForeground);

type VehiclePaperwork = {
  id: string;
  name: string;
  company: string;
  documents: { id: string; category: string; title: string; expiresOn: string | null }[];
};

export default function TruckDocumentsScreen() {
  const [assignments, setAssignments] = useState<VehiclePaperwork[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState("");
  const router = useRouter();
  // Read the service records again each time the screen comes back (after adding one).
  const [seen, setSeen] = useState(0);

  const refresh = useCallback(async (isCurrent: () => boolean = () => true) => {
    setLoading(true);
    setError("");
    try {
      const { assignments } = await driverApi.get<{ assignments: VehiclePaperwork[] }>("driver-app/vehicle-documents");
      if (isCurrent()) setAssignments(assignments.sort((a, b) => Number(b.documents.length > 0) - Number(a.documents.length > 0) || a.company.localeCompare(b.company)));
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
    setAssignments(null);
    void refresh(() => current);
    return () => { current = false; };
  }, [refresh]));

  async function open(vehicleId: string, docId: string) {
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

  return (
    <ScrollView style={ds.screen} contentContainerStyle={[ds.body, { paddingTop: space.lg }]}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void refresh()} />}>
      <Stack.Screen options={{ title: "Truck documents" }} />
      {error ? <Text accessibilityRole="alert" style={ds.sub}>{error}</Text> : null}
      {!loading && assignments?.length === 0 ? <Text style={ds.sub}>You don’t have a truck assignment with vehicle paperwork yet.</Text> : null}
      {assignments?.map(vehicle => (
        <View key={vehicle.id} style={{ gap: space.sm }}>
          <Text style={{ color: colors.foreground, fontSize: 16, fontWeight: "700" }}>{vehicle.name} · {vehicle.company}</Text>
          <SectionLabel text={VEHICLE_COMPANY_DOCS_TITLE} />
          {vehicle.documents.length === 0 && <Text style={ds.sub}>Your company has not added documents for this truck yet.</Text>}
          {vehicle.documents.map(doc => (
            <Pressable key={doc.id} accessibilityRole="button" accessibilityLabel={`View ${doc.title}`} disabled={!!opening} onPress={() => void open(vehicle.id, doc.id)}
              style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background }}>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ color: colors.foreground, fontWeight: "700", fontSize: 16 }}>{doc.title}</Text>
                <Text style={ds.sub}>
                  {doc.category}
                  {doc.expiresOn ? (
                    // Same words and colours as the driver's own documents: Expired, Expires in N days, Valid until.
                    <Text style={{ color: expiryInk(expiryLabel(doc.expiresOn).tone), fontWeight: expiryLabel(doc.expiresOn).tone === "good" ? "400" : "700" }}> · {expiryLabel(doc.expiresOn).label}</Text>
                  ) : null}
                </Text>
              </View>
              {opening === doc.id ? <ActivityIndicator color={colors.primary} /> : <Text style={{ color: colors.primary, fontWeight: "700" }}>View</Text>}
            </Pressable>
          ))}
          <Text style={ds.sub}>Registration, insurance and permits are added by your company. Your receipts and invoices go in the next section.</Text>
          <ServiceRecords side="driver" vehicleId={vehicle.id} canAdd canRemoveAny={false} refreshKey={seen} onAdd={() => router.push({ pathname: "/driver/truck-service", params: { id: vehicle.id, name: vehicle.name } })} />
        </View>
      ))}
    </ScrollView>
  );
}
