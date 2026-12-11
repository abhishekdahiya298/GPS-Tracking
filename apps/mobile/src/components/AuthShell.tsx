/**
 * The frame every sign-in and sign-up screen shares (MD01 › Sign in and sign up screens):
 * a blue banner with the logo, a title with one yellow italic word and a picture by role (the
 * driver photo on driver screens, the truck for fleets and brokers), then one white card that
 * overlaps the banner. Fits small phones and the keyboard. Entrances animate on the native driver.
 */
import { latinDigits } from "@rio-gps/core/digits";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { haptic } from "../haptics";
import { useBottomInset } from "../layout";
import { colors, elevation, isDark, radius, space, themed } from "../theme";
import { FadeInUp, PressableScale } from "./motion";

/* eslint-disable @typescript-eslint/no-require-imports -- React Native loads images with require() */
const LOGO = require("../../assets/logo.png");
const WAVES = require("../../assets/waves.png");
export const AUTH_IMAGES = { truck: require("../../assets/auth-truck.jpg"), driver: require("../../assets/auth-driver.jpg"), fleet: require("../../assets/auth-fleet.jpg") };
/* eslint-enable @typescript-eslint/no-require-imports */

export const DRIVER_TONE = { main: "#ea580c", top: "#f97316", soft: "#fff3e6", border: "#f8c99a", ink: "#7c2d12" };
export const FLEET_TONE = { main: "#1d4ed8", top: "#2563eb", soft: "#eef3fb", border: "#9db6ea", ink: "#0a1f5c" };
export type Tone = typeof DRIVER_TONE;
const NAVY = "#0a1f5c";

export function AuthShell({
  title,
  accent,
  tagline,
  children,
  below,
  footer,
  back,
  cardKey,
  photo = "truck",
  size = "compact"
}: {
  title: string;
  /** The second title line, in yellow italics. */
  accent?: string;
  tagline?: string;
  children: ReactNode;
  below?: ReactNode;
  /** null hides the footer line. */
  footer?: string | null;
  back?: boolean;
  cardKey?: string;
  photo?: "truck" | "driver" | "none";
  /** "hero": the tall welcome banner with a two-line title. "compact" (every other screen): a slim banner, one-line title, so the form sits high. */
  size?: "hero" | "compact";
}) {
  const hero = size === "hero";
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const bottom = useBottomInset();
  const [typing, setTyping] = useState(false);
  const [bannerH, setBannerH] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setTyping(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setTyping(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const enter = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let active = true;
    const run = (reduced: boolean) => {
      if (!active) return;
      enter.stopAnimation();
      enter.setValue(reduced ? 1 : 0);
      if (!reduced) {
        Animated.timing(enter, { toValue: 1, duration: 540, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      }
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(run).catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", run);
    return () => {
      active = false;
      sub.remove();
      enter.stopAnimation();
    };
  }, [enter]);
  const truckHero = hero && photo === "truck";
  const photoFrame = truckHero
    ? styles.truckFrame
    : { top: insets.top + 36, height: bannerH - insets.top - 36 };

  return (
    <View style={styles.screen}>
      {typing ? null : <Image source={WAVES} style={[styles.waves, isDark && { opacity: 0.08 }]} resizeMode="stretch" accessibilityElementsHidden importantForAccessibility="no" />}
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: space.xxl + bottom }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
          <View onLayout={(e: LayoutChangeEvent) => setBannerH(e.nativeEvent.layout.height)} style={[styles.banner, !hero && styles.bannerCompact, { paddingTop: insets.top + 8 }]}>
            <LinearGradient colors={["#0a2a86", "#1446c4", "#2f6bea"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheetFill} />
            {photo !== "none" && bannerH > 0 ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.photoWrap,
                  !hero && styles.photoWrapCompact,
                  photoFrame,
                  {
                    opacity: enter,
                    transform: [
                      { translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [truckHero ? 74 : 24, 0] }) },
                      { scale: enter.interpolate({ inputRange: [0, 1], outputRange: [truckHero ? 0.82 : 1, 1] }) }
                    ]
                  }
                ]}
              >
                <Image source={photo === "driver" ? AUTH_IMAGES.driver : AUTH_IMAGES.truck} style={styles.photo} resizeMode="cover" accessibilityElementsHidden importantForAccessibility="no" />
                <LinearGradient colors={["#1446c4", "rgba(20,70,196,0)"]} start={{ x: 0, y: 0.5 }} end={{ x: truckHero ? 0.22 : 0.55, y: 0.5 }} style={StyleSheetFill} />
                <LinearGradient colors={["#0f3aa8", "rgba(15,58,168,0)"]} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 0.3 }} style={StyleSheetFill} />
              </Animated.View>
            ) : null}
            <View style={styles.topRow}>
              {back ? (
                <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
                  <Ionicons name="chevron-back" size={22} color="#ffffff" />
                </Pressable>
              ) : null}
              <View style={[styles.badge, !hero && styles.badgeSmall]}>
                <Image source={LOGO} style={hero ? styles.logo : styles.logoSmall} resizeMode="contain" accessibilityLabel="RIO GPS" />
              </View>
            </View>
            <FadeInUp distance={14} style={[styles.titleBox, !hero && styles.titleBoxCompact, photo === "none" && { maxWidth: "100%" }]}>
              {hero ? (
                <Text style={styles.title} accessibilityRole="header">
                  {title}
                  {accent ? "\n" : ""}
                  {accent ? <Text style={styles.accent}>{accent}</Text> : null}
                </Text>
              ) : (
                <Text style={styles.titleCompact} accessibilityRole="header">
                  {title}
                  {accent ? " " : ""}
                  {accent ? <Text style={styles.accentCompact}>{accent}</Text> : null}
                </Text>
              )}
              {tagline ? (
                <Text style={styles.tagline}>
                  {tagline}
                </Text>
              ) : null}
            </FadeInUp>
          </View>
          <FadeInUp key={cardKey} index={1} distance={18} style={styles.card}>
            {children}
          </FadeInUp>
          {below ? <View style={styles.below}>{below}</View> : null}
          {typing || footer === null ? null : (
            <View style={styles.foot}>
              <Ionicons name="lock-closed-outline" size={13} color={colors.primary} />
              <Text style={styles.footText}>{footer ?? "Your information is secure with us."}</Text>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
const StyleSheetFill = { position: "absolute" as const, left: 0, right: 0, top: 0, bottom: 0 };

/** "Fleet or broker | Driver": the thumb slides to the side that is on. */
export function RoleSwitch({ active, onChange }: { active: "fleet" | "driver"; onChange: (to: "fleet" | "driver") => void }) {
  const [w, setW] = useState(0);
  const x = useRef(new Animated.Value(active === "driver" ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(x, { toValue: active === "driver" ? 1 : 0, useNativeDriver: true, speed: 18, bounciness: 6 }).start();
  }, [active, x]);
  const half = (w - 8) / 2;
  const seg = (key: "fleet" | "driver", label: string, icon: keyof typeof Ionicons.glyphMap, color: string) => {
    const on = active === key;
    return (
      <Pressable
        key={key}
        onPress={() => {
          if (on) return;
          haptic.tap();
          onChange(key);
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        style={styles.seg}
      >
        <Ionicons name={icon} size={16} color={on ? color : colors.mutedForeground} />
        <Text style={[styles.segText, { color: on ? color : colors.mutedForeground }]}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <View style={styles.switch} accessibilityRole="tablist" onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 ? <Animated.View style={[styles.thumb, { width: half, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, half] }) }] }]} /> : null}
      {seg("fleet", "Fleet or broker", "grid-outline", FLEET_TONE.main)}
      {seg("driver", "Driver", "car-outline", DRIVER_TONE.main)}
    </View>
  );
}

type AuthAction = "company" | "signIn" | "driver" | "recovery" | "verify";

/**
 * One primary colour on sign-in, sign-up and forgot-password screens: navy (design system). Only
 * the driver sign-up keeps its orange accent (canvas V3 "Create account", D1). The other actions
 * differ by icon and by their outline tint, not by the filled button's colour.
 */
const PRIMARY_FILL = "#122b5b";
const actionStyles = {
  company: { fill: PRIMARY_FILL, accent: "#1d4ed8", tint: "#eff4ff", border: "#a9bdef", darkTint: "#17284c", darkText: "#b4c8ff", icon: "mail-outline" },
  signIn: { fill: PRIMARY_FILL, accent: PRIMARY_FILL, tint: "#eef2fa", border: "#aab9d5", darkTint: "#202d48", darkText: "#d6e3ff", icon: "log-in-outline" },
  driver: { fill: "#a43f11", accent: "#a43f11", tint: "#fff4eb", border: "#e6ad89", darkTint: "#3a281e", darkText: "#ffd0ad", icon: "car-outline" },
  recovery: { fill: PRIMARY_FILL, accent: "#6035a4", tint: "#f5efff", border: "#c9b3e9", darkTint: "#302446", darkText: "#dfc9ff", icon: "key-outline" },
  verify: { fill: PRIMARY_FILL, accent: "#11685e", tint: "#eaf8f5", border: "#9bcfc5", darkTint: "#173533", darkText: "#a2e3d8", icon: "shield-checkmark-outline" }
} satisfies Record<AuthAction, { fill: string; accent: string; tint: string; border: string; darkTint: string; darkText: string; icon: keyof typeof Ionicons.glyphMap }>;

/** A filled action with a label and a recognizable icon. */
export function AuthButton({ title, onPress, loading, disabled, action = "company" }: { title: string; onPress: () => void; loading?: boolean; disabled?: boolean; action?: AuthAction }) {
  const off = disabled || loading;
  const palette = actionStyles[action];
  return (
    <PressableScale
      onPress={onPress}
      disabled={off}
      feedback="press"
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      style={[styles.authButton, { backgroundColor: palette.fill, shadowColor: palette.fill }, off && { opacity: 0.6 }]}
    >
      {loading
        ? <ActivityIndicator color="#ffffff" size="small" />
        : <Ionicons name={palette.icon} size={17} color="#ffffff" importantForAccessibility="no" />}
      <Text style={styles.buttonLabel}>{title}</Text>
    </PressableScale>
  );
}

/** An outlined action for the secondary path on a screen. */
export function OutlineButton({ title, icon, onPress, badge, action }: { title: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void; badge?: string; action?: AuthAction }) {
  const palette = action ? actionStyles[action] : undefined;
  const tint = palette && {
    backgroundColor: isDark ? palette.darkTint : palette.tint,
    borderColor: isDark ? colors.borderStrong : palette.border
  };
  const labelColor = palette ? (isDark ? palette.darkText : palette.accent) : colors.primary;
  return (
    <PressableScale onPress={onPress} accessibilityRole="button" accessibilityLabel={title} style={[styles.outline, tint]}>
      {icon ? <Ionicons name={icon} size={17} color={labelColor} importantForAccessibility="no" /> : null}
      <Text style={[styles.outlineText, { color: labelColor }]}>{title}</Text>
      {badge ? (
        <View style={styles.badgeGreen}>
          <Text style={styles.badgeGreenText}>{badge}</Text>
        </View>
      ) : null}
    </PressableScale>
  );
}

/** Steps of a short flow (3 dots); the current one grows. */
export function StepDots({ step, of = 3, tone = FLEET_TONE }: { step: number; of?: number; tone?: Tone }) {
  return (
    <View style={styles.dots} accessibilityLabel={`Step ${step} of ${of}`}>
      {Array.from({ length: of }, (_, i) => (
        <View key={i} style={[styles.dot, i < step && { width: 30, backgroundColor: tone.main }]} />
      ))}
    </View>
  );
}

/** A tinted tip box. */
export function Note({ icon = "shield-checkmark-outline", text, tone = FLEET_TONE, bold }: { icon?: keyof typeof Ionicons.glyphMap; text: string; tone?: Tone; bold?: string }) {
  return (
    <View style={[styles.note, { backgroundColor: tone.soft }]}>
      <Ionicons name={icon} size={17} color={tone.ink} />
      <Text style={[styles.noteText, { color: tone.ink }]}>
        {bold ? <Text style={{ fontWeight: "700" }}>{bold} </Text> : null}
        {text}
      </Text>
    </View>
  );
}

/**
 * Six code boxes over one hidden input (paste and the phone's one-time-code fill work). Each digit
 * pops in. `filling` types a code in digit by digit (test numbers).
 */
export function CodeBoxes({ value, onChange, tone = FLEET_TONE, autoFocus }: { value: string; onChange: (v: string) => void; tone?: Tone; autoFocus?: boolean }) {
  const input = useRef<TextInput>(null);
  return (
    <Pressable onPress={() => input.current?.focus()} accessibilityRole="none">
      <View style={styles.codeRow}>
        {Array.from({ length: 6 }, (_, i) => (
          <CodeBox key={i} digit={value[i] ?? ""} current={i === Math.min(value.length, 5)} tone={tone} />
        ))}
      </View>
      <TextInput
        ref={input}
        value={value}
        onChangeText={(v) => onChange(latinDigits(v).replace(/\D/g, "").slice(0, 6))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        autoFocus={autoFocus}
        maxLength={6}
        accessibilityLabel="6-digit code"
        style={styles.hiddenInput}
        caretHidden
      />
    </Pressable>
  );
}
function CodeBox({ digit, current, tone }: { digit: string; current: boolean; tone: Tone }) {
  const pop = useRef(new Animated.Value(digit ? 1 : 0)).current;
  useEffect(() => {
    if (!digit) return void pop.setValue(0);
    pop.setValue(0.6);
    Animated.spring(pop, { toValue: 1, useNativeDriver: true, speed: 22, bounciness: 12 }).start();
  }, [digit, pop]);
  return (
    <View style={[styles.codeBox, current && { borderColor: tone.main, borderWidth: 2 }]}>
      <Animated.Text style={[styles.codeDigit, { transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }]}>{digit}</Animated.Text>
    </View>
  );
}

/** Kept for screens that still use them (create account steps). */
export function AuthTabs({ active }: { active: "signin" | "signup" }) {
  const router = useRouter();
  return (
    <RoleLikeTabs
      items={[
        { key: "signin", label: "Sign in", icon: "log-in-outline" },
        { key: "signup", label: "Create account", icon: "sparkles-outline" }
      ]}
      active={active}
      onChange={(k) => router.replace(k === "signin" ? "/login" : "/signup")}
    />
  );
}
function RoleLikeTabs({ items, active, onChange }: { items: { key: string; label: string; icon: keyof typeof Ionicons.glyphMap }[]; active: string; onChange: (k: string) => void }) {
  return (
    <View style={styles.switch} accessibilityRole="tablist">
      {items.map((it) => {
        const on = it.key === active;
        return (
          <Pressable key={it.key} onPress={() => !on && onChange(it.key)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.seg, on && styles.segOn]}>
            <Ionicons name={it.icon} size={16} color={on ? FLEET_TONE.main : colors.mutedForeground} />
            <Text style={[styles.segText, { color: on ? FLEET_TONE.main : colors.mutedForeground }]}>{it.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A tappable row card under the main card. */
export function LinkCard({ icon, color, soft, title, detail, onPress }: { icon: keyof typeof Ionicons.glyphMap; color: string; soft: string; title: string; detail?: string; onPress: () => void }) {
  return (
    <PressableScale onPress={onPress} accessibilityRole="button" accessibilityLabel={detail ? `${title}. ${detail}` : title} style={styles.linkCard}>
      <View style={[styles.linkIcon, { backgroundColor: soft }]}>
        <Ionicons name={icon} size={19} color={color} />
      </View>
      <View style={styles.flex}>
        <Text style={styles.linkTitle}>{title}</Text>
        {detail ? <Text style={styles.linkDetail}>{detail}</Text> : null}
      </View>
    </PressableScale>
  );
}

const styles = themed(() => ({
  screen: { flex: 1, backgroundColor: isDark ? colors.canvas : "#eef3fb" },
  flex: { flex: 1 },
  waves: { position: "absolute", left: 0, right: 0, bottom: 0, width: "100%", height: 130 },
  scroll: { flexGrow: 1 },
  banner: { minHeight: 236, paddingHorizontal: 20, paddingBottom: 44, overflow: "hidden" },
  photoWrap: { position: "absolute", right: -6, width: "44%", overflow: "hidden" },
  photo: { width: "100%", height: "100%" },
  bannerCompact: { minHeight: 0, paddingBottom: 38 },
  truckFrame: { bottom: 22, right: 0, width: "40%", maxWidth: 190, aspectRatio: 331 / 308 },
  photoWrapCompact: { width: "34%" },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  back: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.16)" },
  badge: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, backgroundColor: "#ffffff", ...elevation.md },
  logo: { width: 80, height: 36 },
  badgeSmall: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
  logoSmall: { width: 62, height: 28 },
  titleBoxCompact: { marginTop: 12, maxWidth: "66%", gap: 3 },
  titleCompact: { fontSize: 22, lineHeight: 27, fontWeight: "900", color: "#ffffff", letterSpacing: -0.4 },
  accentCompact: { fontStyle: "italic", color: "#fbbf24" },
  titleBox: { marginTop: 18, maxWidth: "60%", gap: 6 },
  title: { fontSize: 25, lineHeight: 30, fontWeight: "800", color: "#ffffff", letterSpacing: -0.4 },
  accent: { fontSize: 30, lineHeight: 36, fontWeight: "900", fontStyle: "italic", color: "#fbbf24" },
  tagline: { fontSize: 13, lineHeight: 18, color: "rgba(255,255,255,0.92)" },
  card: { marginTop: -22, marginHorizontal: 12, gap: 12, padding: 14, borderRadius: 20, backgroundColor: colors.background, ...elevation.lg },
  below: { marginTop: space.md, marginHorizontal: 12, gap: space.sm },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: space.md, paddingHorizontal: space.lg },
  footText: { fontSize: 12, color: isDark ? colors.mutedForeground : "#1e3a8a", textAlign: "center" },
  switch: { flexDirection: "row", padding: 4, borderRadius: 999, backgroundColor: isDark ? colors.muted : "#e8eef8" },
  thumb: { position: "absolute", left: 4, top: 4, bottom: 4, borderRadius: 999, backgroundColor: colors.background, ...elevation.md },
  seg: { flex: 1, height: 40, borderRadius: 999, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 },
  segOn: { backgroundColor: colors.background, ...elevation.md },
  segText: { fontSize: 13.5, fontWeight: "700" },
  authButton: { minHeight: 46, paddingVertical: 9, paddingHorizontal: 14, borderRadius: radius.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, overflow: "hidden", shadowOpacity: 0.16, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  buttonLabel: { flexShrink: 1, textAlign: "center", fontSize: 15.5, fontWeight: "700", color: "#ffffff" },
  outline: { minHeight: 44, paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.lg, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, backgroundColor: colors.background, borderColor: colors.borderStrong },
  outlineText: { flexShrink: 1, textAlign: "center", fontSize: 15, fontWeight: "700" },
  badgeGreen: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: "#dcf3e4" },
  badgeGreenText: { fontSize: 11, fontWeight: "700", color: "#0f5c2c" },
  dots: { flexDirection: "row", justifyContent: "center", gap: 4 },
  dot: { width: 22, height: 4, borderRadius: 4, backgroundColor: isDark ? colors.border : "#dbe4f8" },
  note: { flexDirection: "row", alignItems: "flex-start", gap: 9, padding: 11, borderRadius: 14 },
  noteText: { flex: 1, fontSize: 13, lineHeight: 18 },
  codeRow: { flexDirection: "row", gap: 7 },
  codeBox: { flex: 1, height: 56, borderRadius: 14, borderWidth: 1.5, borderColor: isDark ? colors.border : "#cfdaee", backgroundColor: isDark ? colors.muted : "#f8fbff", alignItems: "center", justifyContent: "center" },
  codeDigit: { fontSize: 24, fontWeight: "800", color: isDark ? colors.foreground : NAVY },
  hiddenInput: { position: "absolute", opacity: 0.02, width: "100%", height: 56, color: "transparent" },
  linkCard: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 60, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  linkIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  linkTitle: { fontSize: 15, fontWeight: "700", color: colors.foreground },
  linkDetail: { fontSize: 13, color: colors.mutedForeground }
}));
