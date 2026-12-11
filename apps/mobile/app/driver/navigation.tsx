import { Ionicons } from "@expo/vector-icons";
import { ScrollView, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { driverStyles as ds, Group, Row } from "@/driver/parts";
import { NAV_APP_INFO, NAV_APPS } from "@/nav/navApps";
import { setNavApp, useNavApp } from "@/nav/navChoice";
import { colors, space } from "@/theme";

/** Me → Navigate with: the app the Navigate button opens. Trucks should use a truck GPS app. */
export default function NavigationChoice() {
  const insets = useSafeAreaInsets();
  const chosen = useNavApp();
  return (
    <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + space.xl, gap: space.md }}>
      <Text style={ds.section}>THE NAVIGATE BUTTON OPENS</Text>
      <Group>
        {NAV_APPS.map((a) => {
          const info = NAV_APP_INFO[a];
          const on = chosen === a;
          return (
            <Row
              key={a}
              icon={info.truck ? "bus-outline" : "navigate-outline"}
              color={info.truck ? "#b45309" : "#133a8f"}
              soft={info.truck ? "#fde7cf" : "#dbe4f8"}
              title={info.name}
              detail={info.note}
              onPress={() => setNavApp(a)}
              right={on ? <Ionicons name="checkmark-circle" size={22} color={colors.primary} accessibilityLabel="Chosen" /> : null}
            />
          );
        })}
      </Group>
      <Text style={ds.sub}>Driving a truck? Use a truck GPS app: car maps can send you under low bridges or onto roads closed to trucks. If the app isn&apos;t installed, your phone&apos;s maps open instead.</Text>
    </ScrollView>
  );
}
