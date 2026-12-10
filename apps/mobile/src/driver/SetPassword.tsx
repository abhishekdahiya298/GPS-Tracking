import { MIN_PASSWORD_LENGTH } from "@rio-gps/core";
import { Ionicons } from "@expo/vector-icons";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { Text, View } from "react-native";
import { ApiError } from "@/api";
import { AuthButton, AuthShell } from "@/components/AuthShell";
import { ErrorNote, Field } from "@/components/ui";
import { useDriverSession } from "@/driver/DriverSession";
import { colors, space, themed } from "@/theme";

/** "Not now" on the set-password prompt: ask again after this long. */
export const PW_LATER_KEY = "rio.driver-pw-later";
export const PW_LATER_MS = 7 * 24 * 3600_000;
/** Set by Forgot password (text-code path): after the code sign-in, open this screen to pick a new password. */
export const PW_RESET_KEY = "rio.driver-pw-reset";

/**
 * Sign-in v2 (V6): after a text-code sign-in, a driver with no password adds one (and an email),
 * so next time they sign in without waiting for a code. Also opened from Me › Password, and right
 * after the code on Forgot password ("Choose a new password", before location and notifications).
 * `onDone` runs after saving (and after "Not now").
 */
export function SetPassword({ reset, onDone }: { reset: boolean; onDone: () => void }) {
  const session = useDriverSession();
  const me = session.state.status === "signedIn" ? session.state.me : null;
  const has = Boolean(me?.account?.hasPassword);
  const [email, setEmail] = useState(me?.account?.email ?? me?.driver.email ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email, like you@example.com.");
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    setBusy(true);
    setError(null);
    try {
      await session.setPassword(password, email.trim() || null);
      await SecureStore.deleteItemAsync(PW_LATER_KEY).catch(() => undefined);
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function later() {
    await SecureStore.setItemAsync(PW_LATER_KEY, String(Date.now())).catch(() => undefined);
    onDone();
  }

  return (
    <AuthShell back={has && !reset} title={reset ? "Choose a new" : has ? "Change your" : "You're"} accent={reset ? "password" : has ? "password" : "in!"} tagline={reset ? "Number confirmed. Pick a password you'll remember." : has ? "Sign in with it next time." : "One quick step for faster sign-in."} photo="driver" cardKey="pw">
      <View style={styles.icon}>
        <Ionicons name="key-outline" size={26} color="#15803d" />
      </View>
      <Text style={styles.h1}>{has ? "New password" : "Set a password"}</Text>
      {has || reset ? null : <Text style={styles.sub}>You signed in with a text code. Add a password and email so next time you just sign in, no code to wait for.</Text>}
      <Field label="Email" icon="mail-outline" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" placeholder="you@example.com" />
      <Field label={has ? "New password" : "Password"} icon="lock-closed-outline" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`} returnKeyType="done" onSubmitEditing={save} />
      {error && <ErrorNote text={error} />}
      <AuthButton action="recovery" title="Save and continue" loading={busy} onPress={save} />
      {has || reset ? null : (
        <Text style={styles.later} onPress={later} accessibilityRole="button">
          Not now
        </Text>
      )}
    </AuthShell>
  );
}

const styles = themed(() => ({
  icon: { width: 52, height: 52, borderRadius: 16, backgroundColor: "#e9f7ee", alignItems: "center", justifyContent: "center" },
  h1: { fontSize: 20, fontWeight: "900", color: colors.foreground },
  sub: { fontSize: 13, lineHeight: 18, color: colors.mutedForeground, marginTop: -space.sm },
  later: { fontSize: 14, fontWeight: "700", color: colors.mutedForeground, textAlign: "center", paddingVertical: 8 }
}));
