/**
 * "Service & repairs" on a vehicle (N6 owner app, N7 driver app): each job with its date, shop,
 * cost and who added it, the total, the invoice or receipt to open, and a way to add one. Admins
 * and fleet managers (documents.delete) move any record to the 30-day trash from its "⋯" menu; a
 * driver only their own, for a day. Always asked first.
 */
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import { VEHICLE_RECEIPTS_TITLE } from "@rio-gps/core/vehicle-service";
import { ApiError } from "../api";
import { Card, SectionLabel } from "../components/kit";
import { OptionSheet } from "../components/OptionSheet";
import { Button } from "../components/ui";
import { colors, radius, space, themed, type } from "../theme";
import { fileMenuOptions, trashConfirm } from "./model";
import { serviceApi, type ServiceSide } from "./serviceApi";
import { costLabel, serviceSub, totalsLabel, type ServiceList, type ServiceRecord } from "./serviceModel";

export function ServiceRecords({ side, vehicleId, canAdd, canRemoveAny, onAdd, refreshKey, bare = false, onCount }: { side: ServiceSide; vehicleId: string; /** Show "Add a repair or service". */ canAdd: boolean; /** The company's team: remove any record. */ canRemoveAny: boolean; onAdd: () => void; /** Changes when the list should be read again (coming back from the add screen). */ refreshKey?: number; /** Inside a tab that already names the list: no heading or intro line. */ bare?: boolean; /** Told how many records there are once they load. */ onCount?: (n: number) => void }) {
  const [data, setData] = useState<ServiceList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState<ServiceRecord | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await serviceApi.list(side, vehicleId));
      setError(null);
    } catch (e) {
      // 404: a plan without vehicle paperwork, or not this driver's truck any more. Nothing to show.
      setError(e instanceof ApiError && e.status === 404 ? "none" : e instanceof ApiError ? e.message : "Couldn't load. Check your connection.");
    }
  }, [side, vehicleId]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);
  useEffect(() => {
    if (data) onCount?.(data.records.length);
  }, [data, onCount]);

  async function open(r: ServiceRecord) {
    setBusy(r.id);
    try {
      await serviceApi.open(side, vehicleId, r.id);
    } catch {
      Alert.alert("Couldn't open the file", "Pull down to refresh and try again.");
    } finally {
      setBusy(null);
    }
  }
  /** Moving to the trash asks first; the office restores it for 30 days (never erased at once). */
  function remove(r: ServiceRecord) {
    const ask = trashConfirm(side === "driver" ? "driver" : "office", "record");
    Alert.alert(ask.title, ask.message, [
      { text: "Cancel", style: "cancel" },
      {
        text: ask.confirm,
        style: "destructive",
        onPress: async () => {
          setBusy(r.id);
          try {
            await serviceApi.remove(side, vehicleId, r.id);
            await load();
          } catch (e) {
            Alert.alert("Couldn't move it to trash", e instanceof ApiError ? e.message : "Try again.");
          } finally {
            setBusy(null);
          }
        }
      }
    ]);
  }

  if (error === "none") return null;
  const total = data ? totalsLabel(data.totals) : null;
  const both = data ? Object.keys(data.totals).length > 1 : false;
  return (
    <View style={styles.wrap}>
      {bare ? null : (
        <>
          <SectionLabel text={VEHICLE_RECEIPTS_TITLE} />
          <Text style={type.caption}>{side === "driver" ? "Added by you or your company. Your company sees everything you add here." : "Added by your team or by the truck's driver from the road. Both see them."}</Text>
        </>
      )}
      {error ? <Text style={type.small}>{error}</Text> : null}
      {!data && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {data && data.records.length === 0 ? <Text style={type.small}>{side === "driver" ? "Nothing here yet. Add a receipt, invoice or repair for this truck and your company sees it." : "Nothing here yet. Add repairs and services with what they cost; drivers can add them from the road too."}</Text> : null}
      {data && data.records.length > 0 ? (
        <Card style={styles.card}>
          {total ? (
            <View style={styles.total}>
              <Text style={styles.totalText}>{total}</Text>
              <Text style={type.small}>{`${data.records.length} record${data.records.length === 1 ? "" : "s"}`}</Text>
            </View>
          ) : null}
          {data.records.map((r, i) => {
            const removable = canRemoveAny || r.canDelete === true;
            return (
              <View key={r.id} style={[styles.row, (i > 0 || !!total) && styles.line]}>
                <View style={styles.flex}>
                  <View style={styles.head}>
                    <Text style={[type.rowTitle, styles.flex]} numberOfLines={2}>{r.title}</Text>
                    <Text style={[styles.cost, r.costCents == null && styles.noCost]}>{costLabel(r, both)}</Text>
                  </View>
                  <Text style={type.small}>{serviceSub(r)}</Text>
                  {r.odometerKm != null ? <Text style={type.small}>{`Odometer ${r.odometerKm.toLocaleString("en-CA")} km`}</Text> : null}
                  {r.note ? <Text style={type.small}>{r.note}</Text> : null}
                  <View style={styles.actions}>
                    {r.hasFile ? (
                      <Pressable onPress={() => void open(r)} disabled={!!busy} style={styles.action} accessibilityRole="button" accessibilityLabel={`View the file for ${r.title}`}>
                        {busy === r.id ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="document-text-outline" size={18} color={colors.primary} />}
                        <Text style={styles.actionText}>View file</Text>
                      </Pressable>
                    ) : (
                      <Text style={type.small}>No file</Text>
                    )}
                    {removable ? (
                      <Pressable onPress={() => setMenu(r)} disabled={!!busy} style={[styles.action, styles.more]} hitSlop={6} accessibilityRole="button" accessibilityLabel={`More for ${r.title}`}>
                        <Ionicons name="ellipsis-horizontal" size={20} color={colors.mutedForeground} />
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </View>
            );
          })}
        </Card>
      ) : null}
      {canAdd ? <Button variant="outline" title="Add a receipt, invoice or repair" icon="add" onPress={onAdd} /> : null}
      {side === "driver" ? <Text style={type.caption}>You can remove a record you added for one day. After that it is part of your company&apos;s history.</Text> : null}
      <OptionSheet
        visible={!!menu}
        title={menu?.title ?? ""}
        options={fileMenuOptions(!!menu?.hasFile, true)}
        onPick={(v) => {
          const r = menu;
          if (!r) return;
          // Let the sheet close before the alert opens (two modals at once fail on iOS).
          setTimeout(() => (v === "view" ? void open(r) : remove(r)), 350);
        }}
        onClose={() => setMenu(null)}
      />
    </View>
  );
}

const styles = themed(() => ({
  wrap: { gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  card: { padding: 0 },
  total: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, backgroundColor: colors.primarySoft, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  totalText: { fontSize: 15, lineHeight: 20, fontWeight: "800", color: colors.foreground },
  row: { flexDirection: "row", gap: space.md, padding: space.md },
  line: { borderTopWidth: 1, borderTopColor: colors.border },
  head: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  cost: { fontSize: 15, lineHeight: 20, fontWeight: "800", color: colors.foreground },
  noCost: { fontWeight: "500", color: colors.mutedForeground, fontSize: 13 },
  actions: { flexDirection: "row", alignItems: "center", gap: space.lg, marginTop: space.xs },
  action: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  more: { marginLeft: "auto", minWidth: 44, justifyContent: "center" },
  actionText: { fontSize: 14, fontWeight: "700", color: colors.primary }
}));
