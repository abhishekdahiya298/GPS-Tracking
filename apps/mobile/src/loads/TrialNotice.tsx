/**
 * A slim reminder in the last days of the free trial: how many days are left, that nothing is
 * lost, and the way to plans (on the website; no prices in the app). Hidden while the trial is new.
 */
import { Ionicons } from "@expo/vector-icons";
import * as Linking from "expo-linking";
import { Pressable, Text, View } from "react-native";
import { API_BASE_URL } from "../config";
import { colors, font, isDark, radius, space, themed } from "../theme";
import { trialNotice } from "./model";
import { useRole } from "./RoleProvider";

export function TrialNotice() {
  const { plan } = useRole();
  const notice = trialNotice(plan);
  if (!notice) return null;
  return (
    <Pressable onPress={() => void Linking.openURL(`${API_BASE_URL}/settings/plan`)} style={styles.wrap} accessibilityRole="button" accessibilityLabel={`${notice.text}. See plans`}>
      <View style={styles.icon}>
        <Ionicons name="sparkles" size={16} color={colors.warning} />
      </View>
      <View style={styles.body}>
        <Text style={styles.title}>{notice.text}</Text>
        <Text style={styles.note}>Nothing stops. Your account moves to the Free plan.</Text>
      </View>
      <Text style={styles.action}>See plans</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.primary} />
    </Pressable>
  );
}

const styles = themed(() => ({
  wrap: { flexDirection: "row", alignItems: "center", gap: space.sm, marginHorizontal: space.lg, marginBottom: space.sm, padding: space.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: isDark ? colors.border : "#f6d7ae", backgroundColor: colors.warningSoft },
  icon: { width: 28, height: 28, borderRadius: 14, backgroundColor: isDark ? colors.muted : "#fde4c4", alignItems: "center", justifyContent: "center" },
  body: { flex: 1 },
  title: { color: colors.foreground, fontSize: font.small, lineHeight: 18, fontWeight: "700" },
  note: { color: colors.mutedForeground, fontSize: 12, lineHeight: 16 },
  action: { color: colors.primary, fontSize: font.small, fontWeight: "700" }
}));
