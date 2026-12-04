import { Ionicons } from "@expo/vector-icons";
import { Stack, useRouter } from "expo-router";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { colors, radius, space, themed, type } from "@/theme";

/** Account › Privacy and data (U9): the privacy policy, and Delete account tucked here rather than on Account. */
export default function PrivacyScreen() {
  const router = useRouter();
  return (
    <ScrollView style={styles.wrap} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: "Privacy and data" }} />
      <View style={styles.card}>
        <Text style={type.label}>Privacy</Text>
        <Pressable onPress={() => void Linking.openURL("https://www.riogps.com/privacy")} style={styles.link} accessibilityRole="link">
          <Text style={styles.linkText}>Privacy policy</Text>
          <Ionicons name="open-outline" size={18} color={colors.primary} />
        </Pressable>
        <Pressable onPress={() => void Linking.openURL("https://www.riogps.com/terms")} style={styles.link} accessibilityRole="link">
          <Text style={styles.linkText}>Terms</Text>
          <Ionicons name="open-outline" size={18} color={colors.primary} />
        </Pressable>
      </View>
      <View style={styles.card}>
        <Text style={type.label}>Account</Text>
        <Text style={styles.body}>Deleting your account signs you out everywhere. A company with nobody else in it is closed; otherwise another admin keeps it running.</Text>
        <Pressable onPress={() => router.push("/account-delete")} style={styles.danger} accessibilityRole="button">
          <Ionicons name="trash-outline" size={17} color="#9c1818" />
          <Text style={styles.dangerText}>Delete my account…</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md },
  card: { gap: space.sm, padding: 14, borderRadius: radius.lg, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  body: { fontSize: 13.5, lineHeight: 19, color: colors.mutedForeground },
  link: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 8 },
  linkText: { fontSize: 15, fontWeight: "700", color: colors.primary },
  danger: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, height: 46, borderRadius: 999, borderWidth: 1.5, borderColor: "#f4bcbc", backgroundColor: colors.background },
  dangerText: { fontSize: 15, fontWeight: "800", color: "#9c1818" }
}));
