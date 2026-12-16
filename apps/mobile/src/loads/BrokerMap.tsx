/**
 * The broker's Map tab (B2): every open load where it is, counts on top, and the chosen load's
 * compact card below (the same card as the Loads list: progress, "Stop x of y · ETA · On time",
 * where it is now) with Call driver.
 */
import Constants, { ExecutionEnvironment } from "expo-constants";
import { useRouter } from "expo-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { Linking, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Loading } from "../components/kit";
import { Placeholder } from "../components/Placeholder";
import { ActionButton } from "../components/ActionButton";
import { useNow } from "../fleet/FleetProvider";
import { colors, elevation, radius, space, themed } from "../theme";
import { loadsApi } from "./api";
import { isEnded } from "./model";
import { countLooks } from "./brokerModel";
import { StatusPill } from "../components/chips";
import { BrokerLoadCard } from "./BrokerLoadCard";
import { Locked } from "./Locked";
import { useRole } from "./RoleProvider";
import { usePolled } from "./useLoads";

const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const Maps = inExpoGo ? null : lazy(() => import("./LoadMap").then((m) => ({ default: m.LoadsMap })));

export default function BrokerMap() {
  const { locked } = useRole();
  return locked("loads_map") ? (
    <View style={styles.wrap}>
      <Locked what="The live loads map" />
    </View>
  ) : (
    <BrokerMapInner />
  );
}

function BrokerMapInner() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const now = useNow();
  const loads = usePolled(() => loadsApi.list("active"));
  const open = useMemo(() => (loads.data ?? []).filter((l) => !isEnded(l.status)), [loads.data]);
  // One count per load, by the look its dot has: the four pills add up to the open loads.
  const counts = useMemo(() => countLooks(open, now), [open, now]);
  const [sel, setSel] = useState<string | null>(null);
  const chosen = open.find((l) => l.id === sel) ?? null;

  if (!Maps) return <Placeholder icon="map-outline" title="Loads map" note="The map needs the installed RIO GPS app." />;
  return (
    <View style={styles.wrap}>
      <Suspense fallback={<Loading text="Opening the map" />}>
        <Maps loads={open} selectedId={sel} onSelect={setSel} />
      </Suspense>
      <View style={[styles.top, { top: insets.top + space.sm }]} pointerEvents="box-none">
        {loads.data ? (
          <View style={styles.counts}>
            <StatusPill label={`On time ${counts.on_time}`} meaning="on_time" />
            <StatusPill label={`Late ${counts.late}`} meaning="late" />
            <StatusPill label={`Location off ${counts.off}`} meaning="location_off" />
            <StatusPill label={`Not started ${counts.waiting}`} meaning="starts_later" />
          </View>
        ) : (
          <Text style={styles.none}>{loads.error ? "Couldn't reach RIO GPS. Trying again shortly." : "Finding your loads…"}</Text>
        )}
        {loads.data && open.length === 0 ? <Text style={styles.none}>No open loads to show.</Text> : null}
      </View>
      {chosen ? (
        <View style={styles.bottom}>
          <BrokerLoadCard load={chosen} now={now} floating onPress={(id) => router.push({ pathname: "/load/[id]", params: { id } })} />
          {chosen.driverPhone ? <ActionButton action="call" grow={false} label={`Call ${chosen.driverName ?? "the driver"}`} onPress={() => void Linking.openURL(`tel:${chosen.driverPhone}`)} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.canvas },
  top: { position: "absolute", left: space.md, right: space.md, gap: space.sm },
  counts: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignSelf: "flex-start", backgroundColor: colors.background, padding: 8, borderRadius: radius.xl, ...elevation.md },
  none: { alignSelf: "flex-start", backgroundColor: colors.background, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.lg, color: colors.mutedForeground, overflow: "hidden" },
  bottom: { position: "absolute", left: space.md, right: space.md, bottom: space.md, gap: space.sm }
}));
