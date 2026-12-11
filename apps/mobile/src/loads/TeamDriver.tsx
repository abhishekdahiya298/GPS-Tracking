/**
 * Team driver (N5): a second driver on the same load. Both drivers are equal: each sees the load
 * in the driver app, sends its paperwork and gets its reminders. Carriers pick one of their own
 * drivers; brokers give the second driver's name and mobile number.
 */
import { Ionicons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { OptionSheet, type SheetOption } from "../components/OptionSheet";
import { PhoneField } from "../components/PhoneField";
import { Field } from "../components/ui";
import { haptic } from "../haptics";
import { colors, radius, space, themed, type } from "../theme";
import type { DriverItem } from "./model";
import { NO_TEAM, type TeamValue } from "./team";

export { NO_TEAM, teamPayload, type TeamValue } from "./team";

const NONE = "none";

export function TeamDriverField({ broker, value, onChange, drivers, mainPhone }: { broker: boolean; value: TeamValue; onChange: (v: TeamValue) => void; /** Carriers: the company's drivers. */ drivers?: DriverItem[] | null; /** The first driver's number: can't be picked twice. */ mainPhone?: string | null }) {
  const [open, setOpen] = useState(false);
  const options = useMemo<SheetOption<string>[]>(
    () => [
      { value: NONE, label: "No second driver", icon: "person-outline" },
      ...(drivers ?? [])
        .filter((d) => d.status === "active" && !!d.phone && d.phone !== mainPhone)
        .map((d) => ({ value: d.id, label: d.name, note: d.vehicle?.name ?? "No truck", icon: "people-outline" as const }))
    ],
    [drivers, mainPhone]
  );
  if (broker)
    return (
      <View style={styles.box}>
        <Text style={styles.head}>Team driver (optional)</Text>
        <PhoneField label="Second driver's mobile number" value={value.phone} onChangeText={(phone) => onChange({ ...value, phone })} />
        {value.phone.trim() ? <Field label="Second driver's name" value={value.name ?? ""} onChangeText={(name) => onChange({ ...value, name })} placeholder="Name" icon="person-outline" maxLength={80} /> : null}
        <Text style={type.caption}>Both drivers see the load in the app and can send its paperwork.</Text>
      </View>
    );
  const picked = (drivers ?? []).find((d) => d.phone && d.phone === value.phone);
  return (
    <View>
      <Pressable
        onPress={() => {
          haptic.tap();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`Team driver: ${value.phone ? (value.name ?? "second driver") : "none"}. Change`}
      >
        <Ionicons name="people-outline" size={18} color={colors.mutedForeground} />
        <View style={styles.flex}>
          <Text style={styles.label}>Team driver (optional)</Text>
          <Text style={styles.value} numberOfLines={1}>{value.phone ? (value.name ?? picked?.name ?? "Second driver") : "No second driver"}</Text>
        </View>
        <Text style={styles.change}>{value.phone ? "Change" : "Add"}</Text>
      </Pressable>
      <OptionSheet
        visible={open}
        title="Team driver"
        note="Both drivers see the load in the app and can send its paperwork."
        options={options}
        value={picked?.id ?? NONE}
        onPick={(id) => {
          const d = (drivers ?? []).find((x) => x.id === id);
          onChange(d?.phone ? { name: d.name, phone: d.phone } : NO_TEAM);
        }}
        onClose={() => setOpen(false)}
      />
    </View>
  );
}

const styles = themed(() => ({
  flex: { flex: 1, minWidth: 0 },
  box: { gap: space.sm },
  head: { fontSize: 13, lineHeight: 18, fontWeight: "700", color: colors.foreground },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 56, paddingHorizontal: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  pressed: { opacity: 0.6 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: "600", color: colors.mutedForeground },
  value: { fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.foreground },
  change: { fontSize: 13, lineHeight: 18, fontWeight: "700", color: colors.primary }
}));
