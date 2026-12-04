import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";
import { ApiError } from "@/api";
import { signInMessage } from "@/auth/service";
import { useSession } from "@/auth/SessionProvider";
import { ArrowButton, AuthShell, Note, OutlineButton } from "@/components/AuthShell";
import { PopIn } from "@/components/motion";
import { ErrorNote, Field } from "@/components/ui";
import { driver } from "@/driver/api";
import { colors, space, themed } from "@/theme";

const looksLikePhone = (s: string) => !s.includes("@") && s.replace(/\D/g, "").length >= 10;

/**
 * Forgot password (sign-in v2), one screen for everyone. A driver account with an email gets a
 * reset link (free); a driver with no email signs in with a text code and then sets a new password.
 * A company account gets the website's reset link. Company answers are the same whether or not
 * the address has an account.
 */
export default function ForgotScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ login?: string }>();
  const { requestPasswordReset } = useSession();
  const [login, setLogin] = useState(params.login ?? "");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (busy) return;
    const v = login.trim();
    if (!looksLikePhone(v) && !/^\S+@\S+\.\S+$/.test(v)) return setError("Enter your mobile number or the email you sign in with.");
    setError(null);
    setBusy(true);
    try {
      const r = await driver.forgotPassword(v);
      if (r.via === "email") return setSent(`We emailed a reset link to ${r.sentTo}. It works for 1 hour.`);
      if (looksLikePhone(v)) {
        // No email on the driver account: text the code straight away (no second number screen), then set a new password.
        router.replace({ pathname: "/driver", params: { phone: r.via === "code" && r.phone ? r.phone : v, reset: "1" } });
        return;
      }
      await requestPasswordReset(v);
      setSent(`If ${v} has an account, a reset link is on its way. It works for 30 minutes.`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : signInMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell back title="Forgot" accent="password?" tagline="We'll help you back in." cardKey={sent ? "sent" : "form"}>
      {sent ? (
        <>
          <PopIn>
            <Note icon="mail-open-outline" bold="Check your inbox." text={sent} />
          </PopIn>
          <OutlineButton title="Back to sign in" icon="log-in-outline" onPress={() => router.replace("/login")} />
        </>
      ) : (
        <>
          <Text style={styles.h1}>Reset your password</Text>
          <Text style={styles.sub}>Enter the mobile number or email on your account.</Text>
          <Field label="Mobile number or email" icon="person-outline" placeholder="(905) 555-0121 or you@company.com" value={login} onChangeText={setLogin} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="username" returnKeyType="send" onSubmitEditing={send} />
          {error && <ErrorNote text={error} />}
          <ArrowButton title="Send" onPress={send} loading={busy} />
          <Note icon="time-outline" text="We email a reset link when your account has an email (free). Drivers with no email get a text code instead." />
          <OutlineButton title="Back to sign in" icon="log-in-outline" onPress={() => router.replace("/login")} />
        </>
      )}
    </AuthShell>
  );
}

const styles = themed(() => ({
  h1: { fontSize: 20, fontWeight: "900", color: colors.foreground },
  sub: { fontSize: 13, color: colors.mutedForeground, marginTop: -space.sm }
}));
