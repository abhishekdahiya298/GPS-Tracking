import Constants, { ExecutionEnvironment } from "expo-constants";
import { Suspense, lazy } from "react";
import { View } from "react-native";
import { Loading } from "@/components/kit";
import { Placeholder } from "@/components/Placeholder";
import BrokerMap from "@/loads/BrokerMap";
import { useRole } from "@/loads/RoleProvider";
import { colors, themed } from "@/theme";

// The map engine is native code that Expo Go does not contain. Loading it there would crash the
// whole app, so it is only loaded in the installed app.
const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const LiveMap = inExpoGo ? null : lazy(() => import("@/map/LiveMap"));

/** The Map tab. The map runs edge to edge, under the status bar; its controls float on top. */
export default function MapScreen() {
  const { role } = useRole();
  // Brokers have no trucks of their own: their map shows the loads (B2).
  if (role === "broker") return <BrokerMap />;
  if (!LiveMap) return <Placeholder icon="map-outline" title="Live map" note="The map needs the installed RIO GPS app. It can't run inside Expo Go." />;
  return (
    <View style={styles.wrap}>
      <Suspense fallback={<Loading text="Opening the map" />}>
        <LiveMap />
      </Suspense>
    </View>
  );
}

const styles = themed(() => ({ wrap: { flex: 1, backgroundColor: colors.canvas } }));
