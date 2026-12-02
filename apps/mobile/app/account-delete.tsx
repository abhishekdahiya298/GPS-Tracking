import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { ApiError, api } from "@/api";
import { useSession } from "@/auth/SessionProvider";
import { Card } from "@/components/kit";
import { Button, ErrorNote, Field } from "@/components/ui";
import { haptic } from "@/haptics";
import { useBottomInset } from "@/layout";
import { colors, space, themed, type } from "@/theme";

/**
 * Delete my account (app store requirement for accounts made in the app). Same rule as the
 * website: password and the word DELETE. A company with nobody else in it is closed; a company
 * with other people needs another admin first (the server says so).
 */
export default function DeleteAccountScreen() {
  const { signOut } = useSession();
  const [password, setPassword] = useState("");
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useBottomInset();

  async function submit() {
    if (!password) return setError("Enter your password.");
    if (word.trim() !== "DELETE") return setError("Type DELETE in capitals to confirm.");
    setBusy(true);
    setError(null);
    try {
      await api.post("account/delete", { password, confirm: "DELETE" });
      haptic.success();
      await signOut();
    } catch (e) {
      haptic.warn();
      if (e instanceof ApiError && (e.kind === "network" || e.kind === "timeout")) setError(e.message);
      else setError(e instanceof ApiError && e.status !== null && e.status < 500 ? e.message : "Could not delete the account. Try again.");
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: space.lg + bottom }]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <Card style={styles.card}>
          <View style={styles.facts}>
            <Text style={styles.title}>This can't be undone</Text>
            <Text style={styles.note}>Your sign-in, name and settings are deleted, here and on the website.</Text>
            <Text style={styles.note}>If you're the only person in your company, the company is closed and its vehicles stop showing. If others work there, make someone else an admin first.</Text>
          </View>
          <Field icon="lock-closed-outline" label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" />
          <Field icon="warning-outline" label="Type DELETE to confirm" value={word} onChangeText={setWord} autoCapitalize="characters" autoCorrect={false} onSubmitEditing={submit} returnKeyType="done" />
          {error ? <ErrorNote text={error} /> : null}
          <Button variant="danger" title="Delete my account" icon="trash-outline" onPress={submit} loading={busy} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingHorizontal: space.lg, paddingTop: space.sm },
  card: { gap: space.lg },
  facts: { gap: space.sm },
  title: { ...type.title, color: colors.danger },
  note: { ...type.body, color: colors.mutedForeground }
}));
