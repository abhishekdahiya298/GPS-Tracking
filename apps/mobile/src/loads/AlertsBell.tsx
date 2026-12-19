import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import { useAlerts } from "../alerts/AlertsProvider";
import { badgeText } from "../alerts/model";
import { PressableScale } from "../components/motion";
import { colors, themed } from "../theme";

/** The bell at the top right (owner's reference): the unread count, and the way into Alerts. */
export function AlertsBell({ onBand = false }: { /** White, for the navy band of the compact list headers. */ onBand?: boolean } = {}) {
  const router = useRouter();
  const { unread } = useAlerts();
  const badge = badgeText(unread);
  return (
    <PressableScale onPress={() => router.navigate("/(tabs)/alerts")} scaleTo={0.9} hitSlop={8} style={styles.bell} accessibilityRole="button" accessibilityLabel={unread > 0 ? `Alerts, ${unread} unread` : "Alerts"}>
      <Ionicons name="notifications-outline" size={24} color={onBand ? "#ffffff" : colors.foreground} />
      {badge ? (
        <View style={[styles.badge, onBand && styles.badgeOnBand]}>
          <Text style={styles.badgeText}>{badge}</Text>
        </View>
      ) : null}
    </PressableScale>
  );
}

const styles = themed(() => ({
  bell: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: 2, right: 0, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: colors.danger, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: colors.background },
  badgeOnBand: { borderColor: "#173d94" },
  badgeText: { color: "#ffffff", fontSize: 10.5, fontWeight: "700" }
}));
