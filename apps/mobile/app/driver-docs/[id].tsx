import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { Banner, Card, EmptyState, Loading, SectionLabel } from "@/components/kit";
import { Button } from "@/components/ui";
import { useFleet } from "@/fleet/FleetProvider";
import { DRIVER_DOC_LABEL, expiryCounts, expiryPill, sortByUrgency, uploadedText } from "@/docs/model";
import { DocRow, docStyles, useOpenDocument } from "@/docs/parts";
import { loadsApi } from "@/loads/api";
import { ToneChip } from "@/loads/parts";
import { usePolled } from "@/loads/useLoads";
import { colors, space, themed } from "@/theme";

/** O4B: a driver's documents (licence, medical card, contract…). View only; adding is on the website. */
export default function DriverDocuments() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { timeZone } = useFleet();
  const docs = usePolled(() => loadsApi.driverDocs(id), [id]);
  const { opening, open } = useOpenDocument("drivers", id);
  const [pulling, setPulling] = useState(false);
  const title = name ? `${name} · Documents` : "Driver documents";
  const list = docs.data ? sortByUrgency(docs.data) : null;
  const counts = list ? expiryCounts(list) : null;

  return (
    <View style={styles.wrap}>
      <Stack.Screen options={{ title }} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={async () => (setPulling(true), await docs.refresh(), setPulling(false))} tintColor={colors.primary} colors={[colors.primary]} />}
      >
        {docs.error && list ? <Banner text={`Showing the last update. ${docs.error}`} /> : null}
        {!list ? (
          docs.error ? (
            <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't load documents" note={docs.error}>
              <Button title="Try again" icon="refresh" onPress={() => void docs.refresh()} />
            </EmptyState>
          ) : (
            <Loading text="Loading documents…" />
          )
        ) : list.length === 0 ? (
          <EmptyState icon="document-text-outline" title="No documents yet" note="Add the licence, medical card and other papers on the website: Drivers › Driver documents." />
        ) : (
          <>
            <View style={docStyles.summary}>
              <ToneChip label={`${counts!.soon} ${counts!.soon === 1 ? "expires" : "expire"} soon`} tone={counts!.soon ? "warn" : "neutral"} />
              <ToneChip label={`${counts!.expired} expired`} tone={counts!.expired ? "bad" : "neutral"} />
              <Text style={docStyles.note}>{`${list.length} document${list.length === 1 ? "" : "s"}`}</Text>
            </View>
            <SectionLabel text="Driver's documents" />
            <Card style={docStyles.card}>
              {list.map((doc, i) => (
                <DocRow
                  key={doc.id}
                  first={i === 0}
                  title={doc.title || DRIVER_DOC_LABEL[doc.kind] || "Document"}
                  sub={[doc.title && DRIVER_DOC_LABEL[doc.kind] && doc.title !== DRIVER_DOC_LABEL[doc.kind] ? DRIVER_DOC_LABEL[doc.kind] : null, uploadedText(doc.createdAt, timeZone)].filter(Boolean).join(" · ")}
                  pill={expiryPill(doc.expiresOn)}
                  opening={opening === doc.id}
                  onView={() => void open(doc.id)}
                />
              ))}
            </Card>
          </>
        )}
        <Text style={docStyles.note}>View only in the app. To add or replace a document, use the website: Drivers › Driver documents.</Text>
      </ScrollView>
    </View>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl }
}));
