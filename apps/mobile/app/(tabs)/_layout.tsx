import { Tabs, useRouter } from "expo-router";
import { useAlerts } from "@/alerts/AlertsProvider";
import { badgeText } from "@/alerts/model";
import { TabBar } from "@/components/TabBar";
import { useRole } from "@/loads/RoleProvider";
import { colors } from "@/theme";

/**
 * The owner app's tabs, by company type (WF4, owner's reference 3 Dec).
 * Carriers: Overview, Map, Vehicles, Driver + Load, Account (Alerts from the bell at the top).
 * Brokers: Loads, Map, New load, Alerts, Account.
 * Every screen exists for both; the other role's tabs are hidden. Each screen draws its own title.
 */
export default function TabsLayout() {
  const { unread } = useAlerts();
  const { role } = useRole();
  const router = useRouter();
  const broker = role === "broker";
  const hidden = { href: null } as const;
  return (
    <Tabs key={role} initialRouteName={broker ? "jobs" : "index"} tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.canvas } }}>
      {broker ? <Tabs.Screen name="jobs" options={{ title: "Loads" }} /> : <Tabs.Screen name="index" options={{ title: "Overview" }} />}
      <Tabs.Screen name="map" options={{ title: "Map" }} />
      {broker ? (
        <Tabs.Screen
          name="new"
          options={{ title: "New load" }}
          listeners={{
            tabPress: (e) => {
              // A button, not a page: it opens the new-load form on top.
              e.preventDefault();
              router.push("/load/new");
            }
          }}
        />
      ) : (
        <Tabs.Screen name="vehicles" options={{ title: "Vehicles" }} />
      )}
      {broker ? <Tabs.Screen name="alerts" options={{ title: "Alerts", tabBarBadge: badgeText(unread) }} /> : <Tabs.Screen name="jobs" options={{ title: "Driver + Load" }} />}
      <Tabs.Screen name="account" options={{ title: "Account" }} />
      {broker ? <Tabs.Screen name="index" options={{ ...hidden, title: "Overview" }} /> : <Tabs.Screen name="alerts" options={{ ...hidden, title: "Alerts" }} />}
      {broker ? <Tabs.Screen name="vehicles" options={{ ...hidden, title: "Vehicles" }} /> : <Tabs.Screen name="new" options={{ ...hidden, title: "New load" }} />}
    </Tabs>
  );
}
