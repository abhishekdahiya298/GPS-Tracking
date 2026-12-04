import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { codeFailure, signInMessage, type CodeKind } from "@/auth/service";
import { useSession } from "@/auth/SessionProvider";
import { ArrowButton, AuthShell, OutlineButton, SIGNIN_TONE } from "@/components/AuthShell";
import { useDriverSession } from "@/driver/DriverSession";
import { ApiError } from "@/api";
import { Button, ErrorNote, Field } from "@/components/ui";
import { colors, space, themed } from "@/theme";

/** Sign-in v2: one screen for everyone. A mobile number signs a driver in; an email tries the company account, then a driver account with that email. */
const looksLikePhone = (s: string) => !s.includes("@") && s.replace(/\D/g, "").length >= 10;
export default function LoginScreen() {
  const router = useRouter();
  const { signIn, verifyCode } = useSession();
  const driverSession = useDriverSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  // Set only while the second step is open. Kept in memory, never stored.
  const [pending, setPending] = useState<string | null>(null);
  const [kind, setKind] = useState<CodeKind>("app");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextInput>(null);

  function startAgain(message: string | null = null) {
    setPending(null);
    setCode("");
    setKind("app");
    setPassword("");
    setError(message);
  }

  async function onSignIn() {
    if (busy) return;
    const login = email.trim();
    if (!login || !password) return setError("Enter your mobile number or email, and your password.");
    setError(null);
    setBusy(true);
    try {
      if (looksLikePhone(login)) {
        await driverSession.signInPassword(login, password);
        return;
      }
      try {
        const result = await signIn(login, password);
        if (result.step === "code") {
          setPending(result.pending);
          setCode("");
        }
      } catch (ownerErr) {
        // Not a company account (or a wrong password there): try a driver account with this email.
        try {
          await driverSession.signInPassword(login, password);
        } catch (driverErr) {
          setError(driverErr instanceof ApiError && driverErr.status === 429 ? driverErr.message : signInMessage(ownerErr));
        }
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : signInMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function onVerify() {
    if (busy || !pending) return;
    if (!code.trim()) return setError(kind === "backup" ? "Enter a backup code." : "Enter the 6-digit code.");
    setError(null);
    setBusy(true);
    try {
      await verifyCode(pending, code, kind);
    } catch (e) {
      const failure = codeFailure(e, kind);
      if (failure.restart) startAgain(failure.message);
      else setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <AuthShell
        title="Two-step verification"
        tagline={kind === "backup" ? "Enter one of the backup codes you saved when you turned on two-step verification." : "Enter the 6-digit code from your authenticator app."}
        cardKey="code"
      >
        <Field
          key={kind}
          label={kind === "backup" ? "Backup code" : "Verification code"}
          icon="shield-checkmark-outline"
          value={code}
          onChangeText={setCode}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={kind === "backup" ? "default" : "number-pad"}
          textContentType={kind === "backup" ? "none" : "oneTimeCode"}
          autoComplete={kind === "backup" ? "off" : "one-time-code"}
          maxLength={kind === "backup" ? 32 : 7}
          returnKeyType="done"
          onSubmitEditing={onVerify}
          style={styles.code}
        />
        {error && <ErrorNote text={error} />}
        <Button title="Verify" onPress={onVerify} loading={busy} icon="shield-checkmark-outline" />
        <View style={styles.links}>
          <Button
            variant="ghost"
            title={kind === "backup" ? "Use the authenticator app" : "Use a backup code"}
            onPress={() => {
              setError(null);
              setCode("");
              setKind(kind === "backup" ? "app" : "backup");
            }}
            disabled={busy}
          />
          <Button variant="ghost" title="Start again" onPress={() => startAgain()} disabled={busy} />
        </View>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Welcome" accent="back" tagline="Sign in with your password. No code needed." cardKey="password" back={router.canGoBack()}>
      <Text style={styles.h1}>Sign in</Text>
      <Text style={styles.sub}>Drivers, owners and dispatchers all sign in here.</Text>
      <Field
        label="Mobile number or email"
        icon="person-outline"
        placeholder="(905) 555-0121 or you@company.com"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="username"
        autoComplete="username"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <Field
        ref={passwordRef}
        label="Password"
        icon="lock-closed-outline"
        placeholder="Your password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        textContentType="password"
        autoComplete="current-password"
        returnKeyType="go"
        onSubmitEditing={onSignIn}
      />
      <Pressable onPress={() => router.push({ pathname: "/forgot", params: { login: email.trim() } })} hitSlop={8} style={styles.forgot} accessibilityRole="link">
        <Text style={styles.forgotText}>Forgot password?</Text>
      </Pressable>
      {error && <ErrorNote text={error} />}
      <ArrowButton title="Sign in" tone={SIGNIN_TONE} onPress={onSignIn} loading={busy} />
      <View style={styles.divider}>
        <View style={styles.line} />
        <Text style={styles.dividerText}>or</Text>
        <View style={styles.line} />
      </View>
      <OutlineButton title="Text me a sign-in code instead" icon="chatbubble-outline" onPress={() => router.push("/driver")} />
      <Text style={styles.newHere}>
        New to RIO GPS?{" "}
        <Text style={styles.newHereLink} onPress={() => router.replace("/welcome")} accessibilityRole="link">
          Create account
        </Text>
      </Text>
    </AuthShell>
  );
}

const styles = themed(() => ({
  forgot: { alignSelf: "flex-end", minHeight: 24, justifyContent: "center", marginTop: -space.xs },
  forgotText: { fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.primary },
  code: { letterSpacing: 4, fontSize: 20 },
  h1: { fontSize: 20, fontWeight: "900", color: colors.foreground },
  sub: { fontSize: 13, color: colors.mutedForeground, marginTop: -space.sm },
  newHere: { fontSize: 14, textAlign: "center", color: colors.foreground },
  newHereLink: { fontWeight: "800", color: colors.primary },
  divider: { flexDirection: "row", alignItems: "center", gap: space.sm },
  line: { flex: 1, height: 1, backgroundColor: colors.border },
  dividerText: { fontSize: 13, fontWeight: "600", color: colors.mutedForeground },
  links: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", marginTop: -space.sm }
}));
