import { API_BASE_URL } from "@/config";
import { Ionicons } from "@expo/vector-icons";
import * as WebBrowser from "expo-web-browser";
import * as Haptics from "expo-haptics";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, Platform, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError } from "@/api";
import { FadeInUp, PopIn, PressableScale } from "@/components/motion";
import { driver, type LoadPaperwork, type PaperworkLine } from "@/driver/api";
import { camera, dismissFailed, failedUploads, files, flushPaperwork, pendingCount, photos, scan, sendPaperwork, type Captured, type FailedUpload } from "@/driver/capture";
import { trashConfirm } from "@/docs/model";
import { failReason } from "@/driver/model";
import { driverStyles as ds } from "@/driver/parts";
import { colors, radius, space, themed } from "@/theme";

/**
 * Load paperwork (driver): what to send at pickup and delivery. Documents open the scanner,
 * photos the camera; "More" offers the other ways. Nothing blocks the load: required items
 * show as missing and the company is told; with no signal, captures wait and send later.
 */
export default function PaperworkScreen() {
  const { id, ref, mode, view } = useLocalSearchParams<{ id: string; ref?: string; mode?: string; view?: string }>();
  const fuel = mode === "fuel";
  // A day after delivery the load is closed: what was sent can be opened, nothing new is added.
  const readOnly = view === "1";
  const insets = useSafeAreaInsets();
  const [pw, setPw] = useState<LoadPaperwork | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  async function viewReceipt(docId: string) {
    if (opening) return;
    setOpening(docId);
    try {
      await WebBrowser.openBrowserAsync(await driver.receiptUrl(id, docId));
    } catch {
      Alert.alert("Couldn’t open receipt", "Refresh the list and try again.");
    } finally {
      setOpening(null);
    }
  }
  /** Opens a document the driver (or their team driver) sent, with a 90-second ticket. */
  async function viewSent(docId: string) {
    if (opening) return;
    setOpening(docId);
    try {
      const ticket = await driver.paperworkTicket(id, docId);
      await WebBrowser.openBrowserAsync(`${API_BASE_URL}/api/v1/driver-app/loads/${encodeURIComponent(id)}/paperwork/${encodeURIComponent(docId)}?ticket=${encodeURIComponent(ticket)}`);
    } catch {
      Alert.alert("Couldn't open it", "Pull down to refresh and try again.");
    } finally {
      setOpening(null);
    }
  }
  /**
   * Takes back a document the driver sent (a wrong or blurry photo); the server refuses after
   * delivery. It goes to the company's 30-day trash, so the office can still restore it.
   */
  function removeSent(label: string, docId: string) {
    const ask = trashConfirm("driver", "photo");
    Alert.alert(`Remove this ${label.toLowerCase()}?`, ask.message, [
      { text: "Back", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          setOpening(docId);
          try {
            await driver.removePaperwork(id, docId);
            await load();
          } catch (e) {
            Alert.alert("Couldn't remove it", e instanceof ApiError ? e.message : "Try again.");
          } finally {
            setOpening(null);
          }
        }
      }
    ]);
  }
  const [waiting, setWaiting] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [justSent, setJustSent] = useState<string | null>(null);
  const [failed, setFailed] = useState<FailedUpload[]>([]);

  const load = useCallback(async () => {
    try {
      await flushPaperwork();
      setWaiting(await pendingCount(id, fuel));
      setFailed(await failedUploads(id));
      setPw(await driver.paperwork(id));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load the paperwork.");
    }
  }, [id, fuel]);
  useFocusEffect(
    useCallback(() => {
      void load();
      // While the screen is open, pending uploads keep trying every minute (not only on reopen).
      const t = setInterval(() => void load(), 60_000);
      return () => clearInterval(t);
    }, [load])
  );

  async function capture(item: PaperworkLine, how: "scan" | "camera" | "photos" | "files") {
    setBusy(item.key);
    try {
      const got: Captured[] = how === "scan" ? await scan() : how === "camera" ? await camera() : how === "photos" ? await photos() : await files(fuel);
      if (!got.length) return;
      let queued = false;
      for (const c of got) {
        const r = await sendPaperwork(id, item.key, c);
        if (r === "queued") queued = true;
        else setPw(r);
      }
      if (!queued) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (!queued) setJustSent(item.key);
      setTimeout(() => setJustSent((k) => (k === item.key ? null : k)), 2500);
      if (queued) {
        setWaiting(await pendingCount(id, fuel));
        Alert.alert("Upload pending", "The upload didn’t finish. We’ll keep trying every minute while this screen is open, and when you reopen the app. You can also retry now.", [
          { text: "Later", style: "cancel" }, { text: "Retry now", onPress: () => void load() }
        ]);
      }
    } catch (e) {
      Alert.alert("Couldn't add it", e instanceof Error ? e.message : "Try again.");
    } finally {
      setBusy(null);
    }
  }

  function more(item: PaperworkLine) {
    const options = [item.kind === "doc" ? "Take a photo instead" : "Scan as a document", "Choose from photos", fuel ? "Choose files or PDFs" : "Choose a file (PDF)", "Cancel"];
    const pick = (i: number) => {
      if (i === 0) void capture(item, item.kind === "doc" ? "camera" : "scan");
      if (i === 1) void capture(item, "photos");
      if (i === 2) void capture(item, "files");
    };
    if (Platform.OS === "ios") ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: 3, title: item.label }, pick);
    else Alert.alert(item.label, undefined, [...options.slice(0, 3).map((text, i) => ({ text, onPress: () => pick(i) })), { text: "Cancel", style: "cancel" as const }]);
  }

  const receipt: PaperworkLine | null = pw?.fuel ? { key: "fuel_receipt", label: "Fuel receipt", kind: "doc", mode: "optional", due: false, missing: false, stop: "fuel", ...pw.fuel } : null;
  const stops = fuel ? (receipt ? [{ s: "fuel", items: [receipt] }] : []) : (["pickup", "delivery"] as const).map((s) => ({ s, items: pw?.items.filter((i) => i.stop === s) ?? [] })).filter((x) => x.items.length);

  return (
    <ScrollView
      style={ds.screen}
      contentContainerStyle={[ds.body, { paddingTop: space.lg, paddingBottom: insets.bottom + space.xl }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => (setRefreshing(true), await load(), setRefreshing(false))} />}
    >
      <Stack.Screen options={{ title: [fuel ? "Fuel receipts" : readOnly ? "Documents" : "Paperwork", ref].filter(Boolean).join(" · ") }} />
      {fuel ? (
        <View style={[styles.banner, { backgroundColor: colors.successSoft }]}>
          <Ionicons name="receipt-outline" size={22} color={colors.success} />
          <Text style={[styles.bannerText, { color: colors.foreground }]}>
            {pw && !receipt ? "Fuel receipts are unavailable for this load." : readOnly ? "This load closed a day after delivery. Your receipts are kept: tap one to open it." : "Only your carrier receives these receipts. They stay out of the shipment packet."}
          </Text>
        </View>
      ) : pw && pw.missing > 0 ? (
        <PopIn>
          <View style={[styles.banner, { backgroundColor: colors.dangerSoft }]}>
            <Ionicons name="alert-circle" size={20} color={colors.danger} />
            <Text style={[styles.bannerText, { color: colors.danger }]}>
              {pw.missing === 1 ? "1 required item is missing." : `${pw.missing} required items are missing.`} Your load keeps going; add it when you can.
            </Text>
          </View>
        </PopIn>
      ) : pw && pw.items.length ? (
        <View style={[styles.banner, { backgroundColor: colors.successSoft }]}>
          <Ionicons name="checkmark-circle" size={20} color={colors.success} />
          <Text style={[styles.bannerText, { color: colors.success }]}>Nothing missing so far.</Text>
        </View>
      ) : null}
      {waiting > 0 ? (
        <View style={[styles.banner, { backgroundColor: colors.muted }]}>
          <Ionicons name="cloud-upload-outline" size={20} color={colors.mutedForeground} />
          <Text style={[styles.bannerText, { color: colors.mutedForeground }]}>{waiting} pending {waiting === 1 ? "upload" : "uploads"}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()} hitSlop={10}>
            <Text style={{ color: colors.primary, fontWeight: "700" }}>Retry now</Text>
          </Pressable>
        </View>
      ) : null}
      {failed.length > 0 ? (
        <View style={[styles.banner, { backgroundColor: colors.dangerSoft }]}>
          <Ionicons name="close-circle" size={20} color={colors.danger} />
          <Text style={[styles.bannerText, { color: colors.danger }]}>
            {failed.length === 1 ? "1 upload didn't go through" : `${failed.length} uploads didn't go through`}{failReason(failed[failed.length - 1]!.reason)} Add it again.
          </Text>
          <Pressable accessibilityRole="button" onPress={() => void dismissFailed(id).then(() => setFailed([]))} hitSlop={10}>
            <Text style={{ color: colors.primary, fontWeight: "700" }}>OK</Text>
          </Pressable>
        </View>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!pw && !error ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} /> : null}
      {!fuel && pw && pw.items.length === 0 ? <Text style={ds.sub}>No paperwork is needed for this load.</Text> : null}
      {stops.map(({ s, items }) => (
        <View key={s} style={{ gap: space.sm }}>
          <Text style={ds.section}>{fuel ? (readOnly ? "FUEL RECEIPTS" : "ADD RECEIPTS") : s === "pickup" ? "AT PICKUP" : "AT DELIVERY"}</Text>
          {items.map((i, n) => {
            const done = i.count > 0;
            const tone = done ? colors.success : i.missing ? colors.danger : colors.mutedForeground;
            return (
              <FadeInUp key={i.key} index={n}>
                <View style={[styles.item, i.missing && { borderColor: colors.danger }, justSent === i.key && { borderColor: colors.success }]}>
                  <View style={[styles.icon, { backgroundColor: done ? colors.successSoft : i.missing ? colors.dangerSoft : colors.primarySoft }]}>
                    <Ionicons name={done ? "checkmark" : i.kind === "doc" ? "document-text-outline" : "camera-outline"} size={20} color={done ? colors.success : i.missing ? colors.danger : colors.primary} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.label}>
                      {i.label}
                      {i.mode === "required" ? <Text style={{ color: colors.danger }}> *</Text> : null}
                    </Text>
                    <Text style={[styles.state, { color: tone }]}>
                      {done ? `${i.count} sent${i.last ? ` · ${new Date(i.last).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}` : i.missing ? "Missing" : i.mode === "required" ? (i.due ? "Missing" : "Needed at this stop") : "Optional"}
                    </Text>
                  </View>
                  {readOnly ? null : busy === i.key ? (
                    <ActivityIndicator color={colors.primary} />
                  ) : (
                    <View style={styles.actions}>
                      <PressableScale onPress={() => void capture(i, i.kind === "doc" ? "scan" : "camera")} hitSlop={{ top: 3, bottom: 3 }} style={styles.primary} accessibilityRole="button" accessibilityLabel={`${i.kind === "doc" ? "Scan" : "Take a photo of"} ${i.label}`}>
                        <Ionicons name={i.kind === "doc" ? "scan-outline" : "camera"} size={16} color="#fff" />
                        <Text style={styles.primaryText}>{done ? "Add" : i.kind === "doc" ? "Scan" : "Photo"}</Text>
                      </PressableScale>
                      <Pressable onPress={() => more(i)} style={styles.more} hitSlop={6} accessibilityRole="button" accessibilityLabel={`More ways to add ${i.label}`}>
                        <Ionicons name="ellipsis-horizontal" size={18} color={colors.foreground} />
                      </Pressable>
                    </View>
                  )}
                </View>
                {/* What was sent for this item: open it, or take back your own before delivery. */}
                {(i.files ?? []).map((f, k) => (
                  <View key={f.id} style={styles.sent}>
                    <Ionicons name={f.contentType === "application/pdf" ? "document-text-outline" : "image-outline"} size={18} color={colors.mutedForeground} />
                    <Text style={[styles.state, { flex: 1, color: colors.foreground }]} numberOfLines={1}>{`${f.contentType === "application/pdf" ? "PDF" : "Photo"} ${k + 1} · ${new Date(f.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${f.mine ? "" : " · team driver"}`}</Text>
                    {opening === f.id ? <ActivityIndicator color={colors.primary} /> : null}
                    <Pressable onPress={() => void viewSent(f.id)} disabled={!!opening} style={styles.sentBtn} accessibilityRole="button" accessibilityLabel={`View ${i.label} ${k + 1}`}>
                      <Text style={styles.sentView}>View</Text>
                    </Pressable>
                    {f.mine ? (
                      <Pressable onPress={() => removeSent(i.label, f.id)} disabled={!!opening} style={styles.sentBtn} accessibilityRole="button" accessibilityLabel={`Remove ${i.label} ${k + 1}`}>
                        <Text style={[styles.sentView, { color: colors.danger }]}>Remove</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </FadeInUp>
            );
          })}
        </View>
      ))}
      {fuel && receipt ? (
        <View style={{ gap: space.sm }}>
          {readOnly ? null : <Text style={ds.sub}>Use ••• to select up to 5 photos or files at once. You can add more anytime.</Text>}
          {pw?.fuel?.receipts?.length ? (
            <>
              <Text style={[ds.section, { marginTop: space.md }]}>YOUR RECEIPTS ({receipt.count})</Text>
              {pw.fuel.receipts.map((doc, index) => (
                <Pressable key={doc.id} style={styles.item} accessibilityRole="button"
                  accessibilityLabel={`View receipt ${receipt.count - index}`} disabled={!!opening}
                  onPress={() => void viewReceipt(doc.id)}>
                  <View style={[styles.icon, { backgroundColor: colors.primarySoft }]}>
                    <Ionicons name={doc.contentType === "application/pdf" ? "document-text-outline" : "image-outline"} size={21} color={colors.primary} />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.label}>Receipt {receipt.count - index} · {doc.contentType === "application/pdf" ? "PDF" : "Photo"}</Text>
                    <Text style={[styles.state, { color: colors.mutedForeground }]}>
                      {new Date(doc.at).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}
                    </Text>
                  </View>
                  {opening === doc.id ? <ActivityIndicator color={colors.primary} /> :
                    <Text style={{ color: colors.primary, fontWeight: "700" }}>View</Text>}
                </Pressable>
              ))}
            </>
          ) : null}
        </View>
      ) : !fuel ? <Text style={styles.fine}>{readOnly ? "This load closed a day after delivery. Ask your company to add anything missing." : "Time and place are saved with each item."}</Text> : null}
    </ScrollView>
  );
}

const styles = themed(() => ({
  banner: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: 12, borderRadius: radius.lg },
  bannerText: { flex: 1, fontSize: 13.5, fontWeight: "600", lineHeight: 19 },
  error: { color: colors.danger, fontSize: 14 },
  item: { flexDirection: "row", alignItems: "center", gap: space.md, padding: 12, borderRadius: 16, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.background },
  icon: { width: 42, height: 42, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 15, fontWeight: "700", color: colors.foreground },
  state: { fontSize: 12.5, fontWeight: "600" },
  actions: { flexDirection: "row", alignItems: "center", gap: 6 },
  primary: { flexDirection: "row", alignItems: "center", gap: 5, height: 38, paddingHorizontal: 13, borderRadius: 12, backgroundColor: colors.primary },
  primaryText: { color: "#fff", fontSize: 14, fontWeight: "700" },
  more: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: colors.muted },
  sent: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44, marginTop: 4, marginLeft: space.lg, paddingLeft: space.md, paddingRight: space.xs, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  sentBtn: { minHeight: 44, paddingHorizontal: space.sm, justifyContent: "center" },
  sentView: { fontSize: 14, fontWeight: "700", color: colors.primary },
  fine: { fontSize: 12, color: colors.mutedForeground, textAlign: "center", marginTop: space.md }
}));
