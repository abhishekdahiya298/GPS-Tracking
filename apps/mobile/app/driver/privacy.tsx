import { Ionicons } from "@expo/vector-icons";
import { Stack, useRouter } from "expo-router";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { driver } from "@/driver/api";
import { useDriverSession } from "@/driver/DriverSession";
import { colors, radius, space, themed, type } from "@/theme";

/**
 * Account › Privacy and data (U9): who sees the driver's location, and Delete account, which lives
 * here rather than on the main Me page (Apple only asks that it's easy to find in the app).
 */
export default function DriverPrivacy() {
  const router = useRouter();
  const { state, signOut } = useDriverSession();
  const me = state.status === "signedIn" ? state.me : null;

  const del = () =>
    Alert.alert("Delete your driver account?", "Every company stops seeing your location and you're signed out. Your documents and history are removed. Companies keep the loads you delivered for them. This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          void driver
            .deleteAccount()
            .then(() => signOut())
            .catch((e: unknown) => Alert.alert("Not deleted", e instanceof Error ? e.message : "Try again when you have signal."))
      }
    ]);

  return (
    <ScrollView style={styles.wrap} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: "Privacy and data" }} />
      <View style={styles.card}>
        <Text style={type.label}>Your location</Text>
        <Text style={styles.body}>{me?.sharing.note ?? "Companies see your location only while you're signed in and working for them."}</Text>
        <Pressable onPress={() => router.push("/driver/record")} style={styles.link} accessibilityRole="link">
          <Text style={styles.linkText}>Companies I work for</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.primary} />
        </Pressable>
      </View>
      <View style={styles.card}>
        <Text style={type.label}>Account</Text>
        <Text style={styles.body}>Deleting removes your account, documents and history. Companies keep the loads you delivered for them.</Text>
        <Pressable onPress={del} style={styles.danger} accessibilityRole="button">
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
  link: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6 },
  linkText: { fontSize: 15, fontWeight: "700", color: colors.primary },
  danger: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, height: 46, borderRadius: 999, borderWidth: 1.5, borderColor: "#f4bcbc", backgroundColor: colors.background },
  dangerText: { fontSize: 15, fontWeight: "800", color: "#9c1818" }
}));
