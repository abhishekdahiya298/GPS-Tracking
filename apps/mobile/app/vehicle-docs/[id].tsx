import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { ApiError } from "@/api";
import { Banner, Card, EmptyState, Loading, SectionLabel } from "@/components/kit";
import { Button } from "@/components/ui";
import { useFleet } from "@/fleet/FleetProvider";
import { docsApi } from "@/docs/api";
import { expiryCounts, expiryPill, sortByUrgency, vehicleDocSub } from "@/docs/model";
import { DocRow, docStyles, useOpenDocument } from "@/docs/parts";
import { ToneChip } from "@/loads/parts";
import { usePolled } from "@/loads/useLoads";
import { useRole } from "@/loads/RoleProvider";
import { ServiceRecords } from "@/docs/ServiceRecords";
import { colors, space, themed } from "@/theme";

/** M9B: a vehicle's paperwork (registration, insurance, inspection, permits). View only; adding is on the website. */
export default function VehicleDocuments() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { timeZone } = useFleet();
  const [unavailable, setUnavailable] = useState(false);
  const docs = usePolled(async () => {
    try {
      return await docsApi.vehicle(id);
    } catch (e) {
      // 404: not this company's vehicle, or a plan without vehicle paperwork.
      if (e instanceof ApiError && e.status === 404) setUnavailable(true);
      throw e;
    }
  }, [id]);
  const { opening, open } = useOpenDocument("vehicles", id);
  const [pulling, setPulling] = useState(false);
  const router = useRouter();
  const { can } = useRole();
  // Read the service records again when coming back from the add screen.
  const [seen, setSeen] = useState(0);
  useFocusEffect(useCallback(() => setSeen((n) => n + 1), []));
  const label = name || "Vehicle";
  const list = docs.data ? sortByUrgency(docs.data) : null;
  const counts = list ? expiryCounts(list) : null;

  return (
    <View style={styles.wrap}>
      <Stack.Screen options={{ title: `${label} · Documents` }} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={async () => (setPulling(true), await docs.refresh(), setSeen((n) => n + 1), setPulling(false))} tintColor={colors.primary} colors={[colors.primary]} />}
      >
        {docs.error && list ? <Banner text={`Showing the last update. ${docs.error}`} /> : null}
        {!list ? (
          unavailable ? (
            <EmptyState icon="document-text-outline" title="No vehicle paperwork here" note="Vehicle documents are part of the fleet plans. Check the plan on the website." />
          ) : docs.error ? (
            <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't load documents" note={docs.error}>
              <Button title="Try again" icon="refresh" onPress={() => void docs.refresh()} />
            </EmptyState>
          ) : (
            <Loading text="Loading documents…" />
          )
        ) : list.length === 0 ? (
          <EmptyState icon="document-text-outline" title="No documents yet" note={`Add registration, insurance and permits on the website: Vehicles › ${label} › Vehicle paperwork.`} />
        ) : (
          <>
            <View style={docStyles.summary}>
              <ToneChip label={`${counts!.soon} ${counts!.soon === 1 ? "expires" : "expire"} soon`} tone={counts!.soon ? "warn" : "neutral"} />
              <ToneChip label={`${counts!.expired} expired`} tone={counts!.expired ? "bad" : "neutral"} />
              <Text style={docStyles.note}>{`${list.length} document${list.length === 1 ? "" : "s"}`}</Text>
            </View>
            <SectionLabel text={`${label} paperwork`} />
            <Card style={docStyles.card}>
              {list.map((doc, i) => (
                <DocRow
                  key={doc.id}
                  first={i === 0}
                  icon={doc.contentType.startsWith("image/") ? "image-outline" : "document-text-outline"}
                  title={doc.title}
                  sub={vehicleDocSub(doc, timeZone)}
                  pill={expiryPill(doc.expiresOn)}
                  opening={opening === doc.id}
                  onView={() => void open(doc.id)}
                />
              ))}
            </Card>
          </>
        )}
        {/* With no documents the empty note above already says where they are added. */}
        {list && list.length > 0 ? <Text style={docStyles.note}>{`Registration, insurance and permits are added on the website: Vehicles › ${label} › Vehicle paperwork. Drivers on this vehicle can open them.`}</Text> : null}
        {unavailable ? null : <ServiceRecords side="owner" vehicleId={id} canAdd={can("vehicles.update")} canRemoveAny={can("vehicles.update")} refreshKey={seen} onAdd={() => router.push({ pathname: "/vehicle-service/[id]", params: { id, name: label } })} />}
      </ScrollView>
    </View>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl }
}));
