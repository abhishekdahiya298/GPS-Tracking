/**
 * A feature the company's plan doesn't include (F8): what it is, that nothing was lost, and the way
 * to plans. No prices in the app; plans open on the website.
 */
import { Ionicons } from "@expo/vector-icons";
import * as Linking from "expo-linking";
import { Text, View } from "react-native";
import { Button } from "../components/ui";
import { API_BASE_URL } from "../config";
import { colors, space, themed, type } from "../theme";
import { useRole } from "./RoleProvider";

export function Locked({ what }: { what: string }) {
  const { plan } = useRole();
  const trialOver = plan?.trialEndsAt ? new Date(plan.trialEndsAt).getTime() < Date.now() : false;
  return (
    <View style={styles.wrap}>
      <View style={styles.icon}>
        <Ionicons name="lock-closed" size={32} color="#6b4a00" />
      </View>
      <Text style={styles.title}>{`${what} ${what.endsWith("s") ? "are" : "is"} not in your plan yet`}</Text>
      <Text style={styles.note}>{trialOver ? "Your free trial has ended. Everything you had is still here. Upgrade to turn this back on." : `${plan?.planName ?? "Your plan"} doesn't include this. Everything else keeps working.`}</Text>
      <Button title="See plans" icon="arrow-forward" onPress={() => void Linking.openURL(`${API_BASE_URL}/settings/plan`)} />
      <Button variant="ghost" title="Talk to us first" onPress={() => void Linking.openURL(`${API_BASE_URL}/settings/plan?talk=1`)} />
    </View>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl, gap: space.md },
  icon: { width: 72, height: 72, borderRadius: 22, backgroundColor: "#fdf0c4", alignItems: "center", justifyContent: "center" },
  title: { ...type.title, fontSize: 21, lineHeight: 27, textAlign: "center" },
  note: { ...type.small, fontSize: 14, lineHeight: 20, textAlign: "center" }
}));
