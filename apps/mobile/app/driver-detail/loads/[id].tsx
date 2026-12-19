import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, RefreshControl, SectionList, Text, View } from "react-native";
import { EmptyState, ListSkeleton } from "@/components/kit";
import { SearchFilterRow } from "@/components/listHeader";
import { useNow } from "@/fleet/FleetProvider";
import { loadsApi } from "@/loads/api";
import { LoadListRow } from "@/loads/LoadListRow";
import { loadsByMonth } from "@/loads/carrierModel";
import { usePolled } from "@/loads/useLoads";
import { colors, space, themed } from "@/theme";

/**
 * Every load of one driver (owner, 2026-12-19: "पूरी हिस्ट्री आनी चाहिए"), newest first, by month,
 * with a search. Tap a load for its stops, timeline and paperwork.
 */
export default function DriverAllLoadsScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const router = useRouter();
  const now = useNow();
  // 30 at a time; scrolling near the end asks for 30 more (owner, 2026-12-20).
  const [limit, setLimit] = useState(30);
  const page = usePolled(() => loadsApi.driverLoadPage(id, limit), [id, limit]);
  const hasMore = !!page.data && page.data.loads.length < page.data.total && limit < 500;
  const [search, setSearch] = useState("");
  const [pulling, setPulling] = useState(false);
  const sections = useMemo(() => loadsByMonth(page.data?.loads ?? [], search), [page.data, search]);
  const first = name ? name.split(" ")[0] : null;
  const total = page.data?.total;

  return (
    <View style={styles.wrap}>
      <Stack.Screen options={{ title: first ? `${first}’s loads${total ? ` · ${total}` : ""}` : "Loads" }} />
      <SearchFilterRow value={search} onChangeText={setSearch} placeholder="Load #, city or customer" label="Search this driver's loads" />
      {page.loading && !page.data && limit === 30 ? (
        <ListSkeleton />
      ) : page.error && !page.data ? (
        <EmptyState icon="cloud-offline-outline" tone="danger" title="Can't load" note={page.error} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(l) => l.id}
          renderItem={({ item }) => <LoadListRow load={item} now={now} showDriver={false} onOpen={(lid) => router.push({ pathname: "/load/[id]", params: { id: lid } })} />}
          renderSectionHeader={({ section }) => (
            <View style={styles.head}>
              <Text style={styles.headText}>{section.title}</Text>
              <Text style={styles.headCount}>{`${section.data.length} ${section.data.length === 1 ? "load" : "loads"}`}</Text>
            </View>
          )}
          stickySectionHeadersEnabled
          contentContainerStyle={sections.length ? styles.list : styles.empty}
          ListEmptyComponent={<EmptyState icon={search ? "search" : "cube-outline"} title={search ? "Nothing matches" : "No loads yet"} note={search ? "Try another load number or city." : undefined} />}
          keyboardDismissMode="on-drag"
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (hasMore && !page.loading) setLimit((n) => Math.min(500, n + 30));
          }}
          ListFooterComponent={hasMore ? <ActivityIndicator style={styles.footer} color={colors.primary} /> : null}
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              onRefresh={async () => {
                setPulling(true);
                await page.refresh();
                setPulling(false);
              }}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
        />
      )}
    </View>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  list: { paddingBottom: space.xl, paddingTop: space.sm },
  empty: { flexGrow: 1, justifyContent: "center" },
  head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, backgroundColor: colors.canvas },
  headText: { fontSize: 13, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase", color: colors.mutedForeground },
  headCount: { fontSize: 13, color: colors.mutedForeground },
  footer: { paddingVertical: space.lg }
}));
