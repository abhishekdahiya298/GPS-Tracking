import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui";
import { ServiceRecords } from "@/docs/ServiceRecords";
import { driverStyles as ds } from "@/driver/parts";
import { colors, space, themed, type } from "@/theme";

/**
 * Driver app: the receipts and invoices for the truck (owner, 2026-12-20: its own screen, apart
 * from the company's documents). The list first; "Add receipt or invoice" stays at the bottom and
 * what is added shows in the list when the driver comes back.
 */
export default function TruckInvoicesScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // Read the list again each time the screen comes back (after adding one).
  const [seen, setSeen] = useState(0);
  const [pulling, setPulling] = useState(false);
  useFocusEffect(useCallback(() => setSeen((n) => n + 1), []));
  const add = () => router.push({ pathname: "/driver/truck-service", params: { id, name } });

  return (
    <View style={ds.screen}>
      <Stack.Screen options={{ title: "Receipts & invoices" }} />
      <ScrollView
        contentContainerStyle={[ds.body, styles.body]}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            onRefresh={() => {
              setPulling(true);
              setSeen((n) => n + 1);
              setTimeout(() => setPulling(false), 600);
            }}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        <View>
          <Text style={styles.name} accessibilityRole="header">{name ?? "Your truck"}</Text>
          <Text style={type.caption}>Fuel, repairs, tolls… Your company sees everything you add here.</Text>
        </View>
        <ServiceRecords side="driver" vehicleId={id} canAdd={false} canRemoveAny={false} refreshKey={seen} onAdd={add} bare />
      </ScrollView>
      <View style={[styles.bar, { paddingBottom: insets.bottom + space.sm }]}>
        <Button title="Add receipt or invoice" icon="add" onPress={add} />
      </View>
    </View>
  );
}

const styles = themed(() => ({
  body: { paddingTop: space.lg, gap: space.md, paddingBottom: 120 },
  name: { fontSize: 18, lineHeight: 24, fontWeight: "700", color: colors.foreground },
  bar: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: space.lg, paddingTop: space.sm, backgroundColor: colors.canvas, borderTopWidth: 1, borderTopColor: colors.border }
}));
