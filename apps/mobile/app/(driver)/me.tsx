import { Ionicons } from "@expo/vector-icons";
import Constants from "expo-constants";
import { displayPhone } from "@rio-gps/core/phone";
import { useCallback, useEffect, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { Alert, AppState, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { Avatar } from "@/components/Avatar";
import { FileSourceSheet } from "@/components/FileSourceSheet";
import { OptionSheet } from "@/components/OptionSheet";
import { StatusPill } from "@/components/chips";
import { driver, type DriverDocument } from "@/driver/api";
import { expiryLabel } from "@/driver/model";
import { useDriverData } from "@/driver/DriverData";
import { useDriverSession } from "@/driver/DriverSession";
import { DriverHeader, driverStyles as ds, Group, Row } from "@/driver/parts";
import { notificationsAllowed, registerDriverPush } from "@/driver/push";
import { NAV_APP_INFO } from "@/nav/navApps";
import { useNavApp } from "@/nav/navChoice";
import { colors, space, themed } from "@/theme";

/** Account (D7): who I am, what's shared and who sees it, notifications, sign out. */
export default function DriverAccount() {
  const router = useRouter();
  const navApp = useNavApp();
  const { state, signOut } = useDriverSession();
  const data = useDriverData();
  const [notify, setNotify] = useState<boolean | null>(null);
  const [docs, setDocs] = useState<DriverDocument[] | null>(null);
  useFocusEffect(useCallback(() => void driver.documents().then(setDocs).catch(() => undefined), []));
  useEffect(() => {
    void notificationsAllowed().then(setNotify);
    // Re-check when the driver comes back from Settings.
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") void notificationsAllowed().then(setNotify);
    });
    return () => sub.remove();
  }, []);
  const { refresh } = useDriverSession();
  const [photoOpen, setPhotoOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  /** The driver's picture: their companies see it next to their name. */
  async function setPhoto(file: { uri: string; name: string } | null) {
    setPhotoBusy(true);
    try {
      if (file) await driver.setPhoto(file);
      else await driver.removePhoto();
      await refresh();
    } catch (e) {
      Alert.alert(file ? "Couldn't save your photo" : "Couldn't remove your photo", e instanceof Error ? e.message : "Try again.");
    } finally {
      setPhotoBusy(false);
    }
  }
  if (state.status !== "signedIn") return null;
  const { me } = state;
  const sharing = data.permission !== "off" && data.locationEnabled;
  return (
    <View style={ds.screen}>
      <DriverHeader company={me.company.name} />
      <ScrollView contentContainerStyle={ds.body}>
        <Text style={ds.h1} accessibilityRole="header">
          Account
        </Text>
        <View style={styles.profile}>
          <Pressable onPress={() => setPhotoOpen(true)} disabled={photoBusy} accessibilityRole="button" accessibilityLabel={me.driver.photoVersion ? "Your photo. Change or remove it" : "Add your photo"} style={styles.avatarBtn}>
            <Avatar name={me.driver.name} size={56} dark photo={me.driver.photoVersion ? { kind: "me", version: me.driver.photoVersion } : null} />
            <View style={styles.camera}>
              <Ionicons name="camera" size={13} color="#ffffff" />
            </View>
          </Pressable>
          <View style={styles.flex}>
            <Text style={styles.name}>{me.driver.name}</Text>
            <Text style={styles.sub}>{data.companies.length > 1 ? `Driver · ${data.companies.length} companies` : me.link === "self" && !data.companies.length ? "Independent driver" : `Driver · ${data.companies[0]?.company.name ?? me.company.name}`}</Text>
            {me.driver.phone ? <Text style={styles.sub}>{displayPhone(me.driver.phone)}</Text> : null}
          </View>
          {/* Only when it's off (owner decision 2026-12-10): no "Sharing" badge while location is on. */}
          {sharing ? null : <StatusPill meaning="location_off" label="Location off" />}
        </View>

        <View style={styles.privacy}>
          <View style={styles.privacyTop}>
            <Ionicons name="shield-checkmark-outline" size={20} color={colors.success} />
            <Text style={styles.privacyTitle}>Your location and privacy</Text>
          </View>
          <View style={styles.facts}>
            <View style={styles.fact}>
              <Text style={styles.factValue}>Always</Text>
              <Text style={styles.factLabel}>While signed in</Text>
            </View>
            <View style={styles.fact}>
              <Text style={styles.factValue} numberOfLines={1}>
                {me.companiesSharing === 0 ? "Only loads you accept" : (me.companiesSharing ?? 1) > 1 ? `${me.companiesSharing} companies` : me.company.name}
              </Text>
              <Text style={styles.factLabel}>Who sees it</Text>
            </View>
          </View>
          <Text style={styles.privacyText}>{me.sharing.note} Signing out stops sharing, and your company is told.</Text>
        </View>

        <Text style={ds.section}>YOUR TRUCK TODAY</Text>
        <Group>
          <Row
            icon="car-outline"
            color="#1d4ed8"
            soft="#dbe4f8"
            title={me.vehicle?.name ?? "No truck assigned"}
            detail={me.vehicle ? [me.vehicle.description, me.vehicle.licensePlate, me.link === "self" ? null : me.company.name].filter(Boolean).join(" · ") || "Assigned by your company" : "Your company assigns your truck"}
          />
        </Group>

        <Text style={ds.section}>MY DOCUMENTS</Text>
        <Group>
          {(docs ?? []).map((d) => {
            const e = expiryLabel(d.expiresOn);
            const tone = e.tone === "bad" ? ["#9c1818", "#fdeeee"] : e.tone === "warn" ? ["#8f3d06", "#fff3e6"] : e.tone === "good" ? ["#0f5c2c", "#e9f7ee"] : ["#4b5563", "#eef1f5"];
            return (
              <Row
                key={d.id}
                icon="document-text-outline"
                color={tone[0]!}
                soft={tone[1]!}
                title={d.title}
                detail={e.label}
                onPress={() =>
                  d.addedByDriver === false
                    ? Alert.alert(d.title, `${e.label}\nAdded by your company. Ask them to change it.`, [{ text: "Close", style: "cancel" }])
                    : Alert.alert(d.title, e.label, [
                        { text: "Close", style: "cancel" },
                        { text: "Replace", onPress: () => router.push({ pathname: "/driver/document", params: { id: d.id, kind: d.kind, expiresOn: d.expiresOn ?? "" } }) },
                        {
                          text: "Remove",
                          style: "destructive",
                          // Asks again before removing: a tap on the menu alone never removes a document.
                          onPress: () =>
                            Alert.alert(`Remove ${d.title}?`, "Every company you work with stops seeing it. You can add it again any time.", [
                              { text: "Back", style: "cancel" },
                              {
                                text: "Remove",
                                style: "destructive",
                                onPress: () =>
                                  void driver
                                    .removeDocument(d.id)
                                    .then(() => setDocs((x) => (x ?? []).filter((y) => y.id !== d.id)))
                                    .catch((err: unknown) => Alert.alert("Not removed", err instanceof Error ? err.message : "Try again."))
                              }
                            ])
                        }
                      ])
                }
              />
            );
          })}
          <Row icon="add-circle-outline" color="#c2410c" soft="#fff3e6" title="Add a document" detail={docs && docs.length ? "Licence, medical card, ID…" : "Every company you work with sees them. Reminders 30 days before expiry."} onPress={() => router.push("/driver/document")} />
        </Group>

        <Text style={ds.section}>MY RECORD</Text>
        <Group>
          <Row icon="person-circle-outline" color="#133a8f" soft="#dbe4f8" title="Edit profile" detail={[me.driver.email, me.driver.licenseNumber ? `Licence ${me.driver.licenseNumber}` : null].filter(Boolean).join(" · ") || "Name, email and licence"} onPress={() => router.push("/driver/profile")} />
          <Row icon="key-outline" color="#136c35" soft="#c8e8d2" title={me.account?.hasPassword ? "Change password" : "Set a password"} detail={me.account?.hasPassword ? "Sign in with your number or email and password" : "Sign in next time without waiting for a text code"} onPress={() => router.push("/driver/password")} />
          <Row icon="navigate-outline" color="#b45309" soft="#fde7cf" title="Navigate with" detail={NAV_APP_INFO[navApp].name + (NAV_APP_INFO[navApp].truck ? " (truck routes)" : ": routes like a car")} onPress={() => router.push("/driver/navigation")} />
          <Row icon="bar-chart-outline" color="#136c35" soft="#c8e8d2" title="My reports" detail="How much you drove today, this week and this month" onPress={() => router.push("/driver/reports")} />
          <Row
            icon="business-outline"
            color="#6d28d9"
            soft="#e6dcfb"
            title="Companies I work for"
            detail={data.requests.length ? `${data.requests.length} waiting for your answer` : data.companies.length ? data.companies.map((c) => c.company.name).join(", ") : me.link === "self" ? "None yet" : me.company.name}
            onPress={() => router.push("/driver/record")}
          />
        </Group>

        <Text style={ds.section}>DRIVING</Text>
        <Group>
          <Row icon="location-outline" color={sharing ? "#136c35" : "#ad1f1f"} soft={sharing ? "#c8e8d2" : "#f6cdcd"} title="Location" detail={data.permission === "always" && data.locationEnabled ? "Always: works with the screen off" : data.permission === "while_using" ? "While using the app: change to Always" : "Off: turn it on in Settings"} onPress={data.openLocationSettings} />
          <Row
            icon="notifications-outline"
            color="#a3470a"
            soft="#fcd9b2"
            title="Notifications"
            detail={notify ? "On: loads and requests from dispatch" : "Off: dispatch can't reach you"}
            onPress={async () => {
              const ok = await registerDriverPush(true);
              setNotify(ok);
              if (!ok) void Linking.openSettings();
            }}
          />
        </Group>

        <Text style={ds.section}>HELP</Text>
        <Group>
          {me.company.phone ? <Row icon="call-outline" color="#136c35" soft="#c8e8d2" title="Call dispatch" detail={displayPhone(me.company.phone)} onPress={() => void Linking.openURL(`tel:${me.company.phone}`)} /> : null}
          <Row
            icon="log-out-outline"
            color="#4b5563"
            soft="#d6dbe3"
            title="Sign out"
            detail="Stops sharing; your company is told"
            onPress={() =>
              Alert.alert("Sign out?", (me.companiesSharing ?? 1) > 1 ? "Location sharing with every company stops." : `Location sharing with ${me.company.name} stops.`, [
                { text: "Cancel", style: "cancel" },
                { text: "Sign out", style: "destructive", onPress: () => void signOut() }
              ])
            }
          />
          <Row icon="shield-checkmark-outline" color="#334155" soft="#e2e8f0" title="Privacy and data" detail="Who sees your location, delete account" onPress={() => router.push("/driver/privacy")} />
        </Group>
        <Text style={styles.version}>Version {Constants.expoConfig?.version ?? ""}</Text>
      </ScrollView>
      <OptionSheet
        visible={photoOpen}
        title="Your photo"
        note="The companies you drive for see it next to your name."
        options={[
          { value: "set", label: me.driver.photoVersion ? "Change photo" : "Add a photo", icon: "camera-outline" as const },
          ...(me.driver.photoVersion ? [{ value: "remove", label: "Remove photo", icon: "trash-outline" as const, danger: true }] : [])
        ]}
        onPick={(v) => {
          if (v === "remove") void setPhoto(null);
          // Let this sheet close before the next opens (two modals at once fail on iOS).
          else setTimeout(() => setSourceOpen(true), 350);
        }}
        onClose={() => setPhotoOpen(false)}
      />
      <FileSourceSheet visible={sourceOpen} title="Your photo" only={["camera", "photos"]} onClose={() => setSourceOpen(false)} onFile={(f) => void setPhoto(f)} />
    </View>
  );
}

const styles = themed(() => ({
  flex: { flex: 1 },
  profile: { flexDirection: "row", alignItems: "center", gap: space.md, padding: 14, borderRadius: 16, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  avatarBtn: { width: 56, height: 56 },
  camera: { position: "absolute", right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: "#133a8f", borderWidth: 2, borderColor: "#ffffff", alignItems: "center", justifyContent: "center" },
  name: { fontSize: 17, fontWeight: "700", color: colors.foreground },
  sub: { fontSize: 13, color: colors.mutedForeground },
  privacy: { gap: space.md, padding: 14, borderRadius: 16, backgroundColor: colors.successSoft },
  privacyTop: { flexDirection: "row", alignItems: "center", gap: space.sm },
  privacyTitle: { fontSize: 15, fontWeight: "700", color: colors.foreground },
  facts: { flexDirection: "row", gap: space.sm },
  fact: { flex: 1, padding: 10, borderRadius: 12, backgroundColor: colors.background, alignItems: "center" },
  factValue: { fontSize: 15, fontWeight: "800", color: colors.success },
  factLabel: { fontSize: 12, color: colors.mutedForeground },
  privacyText: { fontSize: 13, lineHeight: 18, color: colors.foreground },
  version: { fontSize: 12, textAlign: "center", color: colors.mutedForeground }
}));
