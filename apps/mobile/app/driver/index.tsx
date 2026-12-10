import { MIN_PASSWORD_LENGTH } from "@rio-gps/core";
import { PhoneField, phoneE164, phoneProblem } from "@/components/PhoneField";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { ApiError } from "@/api";
import { AuthButton, AuthShell, CodeBoxes, DRIVER_TONE, Note, OutlineButton, RoleSwitch, StepDots } from "@/components/AuthShell";
import { SmsConsent } from "@/components/SmsConsent";
import { PopIn } from "@/components/motion";
import { ErrorNote, Field } from "@/components/ui";
import { runPhoneCheck } from "@/auth/firebasePhone";
import { driver, type InvitePeek, type PhoneStart } from "@/driver/api";
import { useDriverSession } from "@/driver/DriverSession";
import { inviteToken, passwordMeter } from "@/driver/model";
import { PW_RESET_KEY } from "@/driver/SetPassword";
import { displayPhone } from "@rio-gps/core/phone";
import { colors, space, themed } from "@/theme";

/** Sign-up v2: what the driver typed on Create account, sent with the one-time code. */
type NewDriver = { name: string; email: string; password: string };
type Mode =
  | { m: "phone" }
  | { m: "create" }
  | { m: "code"; phone: string; start: PhoneStart; account?: NewDriver; reset?: boolean }
  | { m: "name"; phone: string; code: string }
  | { m: "invite"; token: string }
  | { m: "paste" };

/** "(905) 555-0142" for a number as typed or stored. */
const shownPhone = (p: string) => displayPhone(phoneE164(p) ?? p);
const say = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const T = DRIVER_TONE;

/**
 * Drivers: sign in or sign up with a mobile number (D1 → D1B code → D1F name, for new numbers).
 * No company needed. Also opened by a company's one-tap link (riogps://driver?t=…).
 */
export default function DriverSignIn() {
  const params = useLocalSearchParams<{ t?: string; create?: string; phone?: string; reset?: string }>();
  const router = useRouter();
  const session = useDriverSession();
  const [mode, setMode] = useState<Mode>(() => (params.t ? { m: "invite", token: params.t } : params.create === "1" ? { m: "create" } : { m: "phone" }));
  const [phone, setPhone] = useState(params.phone ?? "");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState(true);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [peek, setPeek] = useState<InvitePeek | null>(null);

  useEffect(() => {
    if (params.t) setMode({ m: "invite", token: params.t });
  }, [params.t]);
  useEffect(() => {
    if (mode.m !== "invite") return;
    setPeek(null);
    driver
      .peekInvite(mode.token)
      .then(setPeek)
      .catch(() => setPeek({ state: "unknown" }));
  }, [mode]);

  // Test numbers: the code comes back from the server and is typed in for the driver, one digit at a time.
  const filling = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (mode.m !== "code" || !mode.start.testCode) return;
    const full = mode.start.testCode;
    let i = 0;
    setCode("");
    filling.current = setInterval(() => {
      i += 1;
      setCode(full.slice(0, i));
      if (i >= full.length && filling.current) clearInterval(filling.current);
    }, 140);
    return () => {
      if (filling.current) clearInterval(filling.current);
    };
  }, [mode]);

  // Forgot password (phone, no email on file): the number came from the Forgot screen, so send the code straight away.
  const resetSent = useRef(false);
  useEffect(() => {
    if (params.reset !== "1" || !params.phone || resetSent.current) return;
    resetSent.current = true;
    void run(async () => {
      try {
        const start = await session.startPhone(phoneE164(params.phone!) ?? params.phone!, "reset");
        setCode("");
        setMode({ m: "code", phone: params.phone!, start, reset: true });
      } catch (e) {
        setError(say(e, "Couldn't send a code. Try again."));
      }
    });
  }, [params.reset, params.phone]);

  /** Signing in to reset the password: after the code, the app opens Set a new password. */
  const markReset = async (m: { reset?: boolean }) => {
    if (m.reset) await SecureStore.setItemAsync(PW_RESET_KEY, "1").catch(() => undefined);
  };

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const toFleet = () => router.replace("/login");

  if (mode.m === "invite") {
    const ok = peek?.state === "ok";
    return (
      <AuthShell back photo="driver" title="Join" accent={peek?.companyName ?? "your company"} tagline="Opened from your company's RIO GPS link. No password needed." cardKey="invite">
        {!peek ? (
          <ActivityIndicator color={T.main} />
        ) : ok ? (
          <>
            <View style={styles.who}>
              <Ionicons name="person-circle" size={34} color={T.main} />
              <View style={styles.flexShrink}>
                <Text style={styles.whoName}>{peek.driverName}</Text>
                <Text style={styles.whoCompany}>Driver at {peek.companyName}</Text>
              </View>
            </View>
            {error && <ErrorNote text={error} />}
            <AuthButton action="signIn" title={`Continue as ${(peek.driverName ?? "").split(" ")[0]}`} loading={busy} onPress={() => run(async () => session.signInWithInvite(mode.token).catch((e) => setError(say(e, "Couldn't sign in. Try again."))))} />
            <Note tone={T} text={`${peek.companyName} sees your location while you're signed in. You can leave any time in Account.`} />
          </>
        ) : (
          <>
            <ErrorNote text={peek.state === "used" ? "This link was already used." : peek.state === "expired" ? "This link has expired." : "This link isn't valid."} />
            <AuthButton action="signIn" title="Use my mobile number" onPress={() => setMode({ m: "phone" })} />
          </>
        )}
      </AuthShell>
    );
  }

  if (mode.m === "paste") {
    return (
      <AuthShell back photo="driver" title="Your company's" accent="link" tagline="Paste the RIO GPS link your company sent you." cardKey="paste">
        <Field label="Link" icon="link-outline" value={link} onChangeText={setLink} placeholder="https://app.riogps.com/driver-app?t=…" autoCapitalize="none" autoCorrect={false} />
        {error && <ErrorNote text={error} />}
        <AuthButton action="signIn"
          title="Continue"
          onPress={() => {
            const t = inviteToken(link);
            if (!t) return setError("That doesn't look like a RIO GPS link. Copy the whole link from the message.");
            setError(null);
            setMode({ m: "invite", token: t });
          }}
        />
        <Text style={styles.link} onPress={() => setMode({ m: "phone" })}>
          Use my mobile number instead
        </Text>
      </AuthShell>
    );
  }

  if (mode.m === "code" && mode.start.channel === "firebase") {
    const { start } = mode;
    const check = () =>
      run(async () => {
        const proof = await runPhoneCheck(phoneE164(mode.phone) ?? mode.phone).catch(() => null);
        if (!proof) return setError("We couldn't confirm your number. Try again.");
        if (mode.account) return void (await session.verifyPhone(mode.phone, proof, mode.account.name, mode.account).catch((e) => setError(say(e, "That check didn't work. Try again."))));
        if (start.newDriver && !mode.reset) return setMode({ m: "name", phone: mode.phone, code: proof });
        await markReset(mode);
        await session.verifyPhone(mode.phone, proof).catch((e) => setError(say(e, "That check didn't work. Try again.")));
      });
    return (
      <AuthShell back photo="driver" title={mode.reset ? "Reset your" : "Confirm your"} accent={mode.reset ? "password" : "number"} tagline={`We'll text a 6-digit code to ${start.sentTo ?? shownPhone(mode.phone)}.`} cardKey="code">
        <StepDots step={mode.reset ? 1 : 2} of={mode.account || mode.reset ? 2 : 3} tone={T} />
        <Text style={styles.h1}>Confirm your number</Text>
        <Text style={styles.muted}>A secure page opens, texts you a code and brings you back here.</Text>
        <View style={styles.row}>
          <Text style={styles.muted}>Codes expire after 10 minutes</Text>
          <Pressable onPress={() => (mode.reset ? router.replace("/forgot") : setMode({ m: "phone" }))} hitSlop={8}>
            <Text style={styles.linkSmall}>Change number</Text>
          </Pressable>
        </View>
        {error && <ErrorNote text={error} />}
        <AuthButton action="verify" title="Text me a code" onPress={check} loading={busy} />
        {mode.reset ? null : <Note tone={T} text="Nothing is shared until you accept a request." />}
      </AuthShell>
    );
  }

  if (mode.m === "code") {
    const { start } = mode;
    const where = start.channel === "test" ? "Test number: your code is filled in for you." : start.channel === "email" ? `We emailed a 6-digit code to ${start.sentTo ?? "your email"}.` : `We sent a 6-digit code to ${start.sentTo ?? shownPhone(mode.phone)}.`;
    const next = () =>
      run(async () => {
        if (code.length !== 6) return setError("Enter the 6-digit code.");
        if (mode.account) return void (await session.verifyPhone(mode.phone, code, mode.account.name, mode.account).catch((e) => setError(say(e, "That code didn't work."))));
        if (start.newDriver && !mode.reset) return setMode({ m: "name", phone: mode.phone, code });
        await markReset(mode);
        await session.verifyPhone(mode.phone, code).catch((e) => setError(say(e, "That code didn't work.")));
      });
    return (
      <AuthShell back photo="driver" title={mode.reset ? "Reset your" : "Check your"} accent={mode.reset ? "password" : start.channel === "email" ? "email" : "texts"} tagline={where} cardKey="code">
        <StepDots step={mode.reset ? 1 : 2} of={mode.account || mode.reset ? 2 : 3} tone={T} />
        <Text style={styles.h1}>Enter the code</Text>
        <CodeBoxes value={code} onChange={setCode} tone={T} autoFocus={!start.testCode} />
        <View style={styles.row}>
          <Text style={styles.muted}>Codes expire after 10 minutes</Text>
          <Pressable onPress={() => (mode.reset ? router.replace("/forgot") : setMode({ m: "phone" }))} hitSlop={8}>
            <Text style={styles.linkSmall}>Change number</Text>
          </Pressable>
        </View>
        {error && <ErrorNote text={error} />}
        <AuthButton action="verify" title={mode.reset ? "Verify and set new password" : start.newDriver ? "Continue" : "Verify"} onPress={next} loading={busy} />
        {mode.reset ? null : <Note tone={T} text="Nothing is shared until you accept a request." />}
      </AuthShell>
    );
  }

  if (mode.m === "name") {
    return (
      <AuthShell back photo="driver" title="Welcome to" accent="RIO GPS" tagline="One last thing: your name." cardKey="name">
        <StepDots step={3} tone={T} />
        <PopIn>
          <View style={styles.confirmed}>
            <Ionicons name="checkmark-circle" size={20} color="#0f5c2c" />
            <Text style={styles.confirmedText}>
              <Text style={{ fontWeight: "800" }}>{shownPhone(mode.phone)}</Text> confirmed
            </Text>
          </View>
        </PopIn>
        <Field label="Your name" icon="person-outline" value={name} onChangeText={setName} autoComplete="name" textContentType="name" autoFocus placeholder="First and last name" />
        <Pressable onPress={() => setAgree((a) => !a)} style={styles.agree} accessibilityRole="checkbox" accessibilityState={{ checked: agree }}>
          <View style={[styles.box, agree && { backgroundColor: T.main, borderColor: T.main }]}>{agree ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}</View>
          <Text style={styles.agreeText}>I agree to the Terms and Privacy policy.</Text>
        </Pressable>
        {error && <ErrorNote text={error} />}
        <AuthButton action="driver"
          title="Create my free account"
          loading={busy}
          disabled={!agree}
          onPress={() =>
            run(async () => {
              if (name.trim().length < 2) return setError("Enter your name.");
              await session.verifyPhone(mode.phone, mode.code, name.trim()).catch((e) => setError(say(e, "Couldn't create your account.")));
            })
          }
        />
        <Text style={styles.mutedCenter}>No company needed. Nothing is shared until you accept.</Text>
      </AuthShell>
    );
  }

  if (mode.m === "create") {
    // The bar follows what is in the field now (empty field: no bar).
    const strength = passwordMeter(password);
    // A server answer ("This number already has a RIO GPS account") is about what was sent: any edit clears it.
    const edit = (set: (v: string) => void) => (v: string) => {
      set(v);
      setError(null);
    };
    const submit = () =>
      run(async () => {
        if (name.trim().length < 2) return setError("Enter your name.");
        const bad = phoneProblem(phone);
        if (bad) return setError(bad);
        if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter your email, like you@example.com. It lets you reset your password for free.");
        if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`);
        if (!agree) return setError("Tick the box to agree to the Terms and Privacy policy.");
        try {
          const start = await session.startPhone(phoneE164(phone)!, "signup");
          setCode("");
          setMode({ m: "code", phone: phone.trim(), start, account: { name: name.trim(), email: email.trim(), password } });
        } catch (e) {
          setError(say(e, "Couldn't send a code. Try again."));
        }
      });
    return (
      <AuthShell back photo="driver" title="Drive with" accent="RIO GPS" tagline="Free forever. No company needed." cardKey="create">
        <StepDots step={1} of={2} tone={T} />
        <Text style={styles.h1}>Create your driver account</Text>
        <Field label="Full name" icon="person-outline" value={name} onChangeText={edit(setName)} autoComplete="name" textContentType="name" placeholder="First and last name" />
        <PhoneField value={phone} onChangeText={edit(setPhone)} />
        <Text style={styles.muted}>We text a code once to confirm it. After that you sign in with your password.</Text>
        <Field label="Email" icon="mail-outline" value={email} onChangeText={edit(setEmail)} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" placeholder="you@example.com" />
        <Field
          label="Password"
          icon="lock-closed-outline"
          value={password}
          onChangeText={edit(setPassword)}
          // iOS can empty the field when its strong-password sheet closes without telling onChangeText.
          onEndEditing={(e) => setPassword(e.nativeEvent.text ?? "")}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
        />
        {strength ? (
          <View style={styles.meter} accessibilityLabel={`Password strength: ${strength.label}`}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={[styles.meterBar, i < strength.score && { backgroundColor: strength.color }]} />
            ))}
            <Text style={[styles.meterText, { color: strength.color }]}>{strength.label}</Text>
          </View>
        ) : null}
        <Pressable onPress={() => (setAgree((a) => !a), setError(null))} style={styles.agree} accessibilityRole="checkbox" accessibilityState={{ checked: agree }}>
          <View style={[styles.box, agree && { backgroundColor: T.main, borderColor: T.main }]}>{agree ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}</View>
          <Text style={styles.agreeText}>I agree to the Terms and Privacy policy.</Text>
        </Pressable>
        <SmsConsent action="Create account" />
        {error && <ErrorNote text={error} />}
        <AuthButton action="driver" title="Create account" loading={busy} onPress={submit} />
        <Text style={styles.link} onPress={() => router.replace("/login")}>
          Already have an account? Sign in
        </Text>
      </AuthShell>
    );
  }

  if (params.reset === "1" && params.phone) {
    return (
      <AuthShell back photo="driver" title="Reset your" accent="password" tagline={`We're texting a code to ${shownPhone(params.phone)}.`} cardKey="reset">
        {error ? (
          <>
            <ErrorNote text={error} />
            <OutlineButton action="recovery" title="Back to password reset" onPress={() => router.replace({ pathname: "/forgot", params: { login: params.phone } })} />
          </>
        ) : (
          <View style={styles.sending}>
            <ActivityIndicator color={T.ink} />
            <Text style={styles.muted}>Sending your code…</Text>
          </View>
        )}
      </AuthShell>
    );
  }

  return (
    <AuthShell back={router.canGoBack()} photo="driver" title="Drive with" accent="RIO GPS" tagline="One free account for every carrier and broker you drive for." cardKey="phone">
      <RoleSwitch active="driver" onChange={toFleet} />
      <Text style={styles.h1}>Your mobile number</Text>
      <PhoneField value={phone} onChangeText={setPhone} />
      <Text style={styles.muted}>Carriers and brokers find you by this number.</Text>
      {error && <ErrorNote text={error} />}
      <SmsConsent />
      <AuthButton action="driver"
        title="Continue"
        loading={busy}
        onPress={() =>
          run(async () => {
            const bad = phoneProblem(phone);
            if (bad) return setError(bad);
            try {
              const start = await session.startPhone(phoneE164(phone)!);
              setCode("");
              setMode({ m: "code", phone: phone.trim(), start });
            } catch (e) {
              setError(say(e, "Couldn't send a code. Try again."));
            }
          })
        }
      />
      <Note tone={T} icon="sparkles-outline" bold="New here?" text="Same screen. We make your free account after the code. No company needed." />
      <Text style={styles.link} onPress={() => setMode({ m: "paste" })}>
        Got a link from your company?
      </Text>
    </AuthShell>
  );
}

const styles = themed(() => ({
  flexShrink: { flexShrink: 1 },
  sending: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, paddingVertical: 18 },
  h1: { fontSize: 18, fontWeight: "800", textAlign: "center", color: colors.foreground },
  who: { flexDirection: "row", alignItems: "center", gap: space.md, padding: 10, borderRadius: 16, backgroundColor: T.soft },
  whoName: { fontSize: 16, fontWeight: "700", color: colors.foreground },
  whoCompany: { fontSize: 13, fontWeight: "600", color: T.ink },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  muted: { fontSize: 12.5, color: colors.mutedForeground },
  mutedCenter: { fontSize: 12.5, color: colors.mutedForeground, textAlign: "center" },
  link: { fontSize: 14, fontWeight: "600", color: colors.primary, textAlign: "center" },
  linkSmall: { fontSize: 13, fontWeight: "700", color: colors.primary },
  confirmed: { flexDirection: "row", alignItems: "center", gap: 8, padding: 11, borderRadius: 14, backgroundColor: "#dcf3e4" },
  confirmedText: { fontSize: 14, color: "#0f5c2c" },
  agree: { flexDirection: "row", alignItems: "center", gap: 10 },
  box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: "center", justifyContent: "center" },
  agreeText: { flex: 1, fontSize: 13, color: colors.foreground },
  meter: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: -space.xs },
  meterBar: { flex: 1, height: 5, borderRadius: 9, backgroundColor: colors.border },
  meterText: { fontSize: 12, fontWeight: "700", marginLeft: 4, minWidth: 44 }
}));
